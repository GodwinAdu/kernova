/**
 * OpenAI Model Provider
 *
 * Implements the ModelProvider interface for OpenAI's API, including tool calling,
 * images, audio and PDF input, structured output, reasoning effort, streaming
 * (with token usage), embeddings, and model listing.
 *
 * Configuration:
 *   Set OPENAI_API_KEY environment variable or pass apiKey in config.
 *   OPENAI_BASE_URL and OPENAI_MODEL override the endpoint and default model;
 *   OPENAI_ORG_ID and OPENAI_PROJECT_ID select an organization and project.
 *
 * Requests go to Chat Completions, except where only the Responses API works: tools together
 * with reasoning on gpt-5.4 and later (see openai-responses.ts). A model that turns out to need
 * it ("use /v1/responses") is retried there and remembered. `api` forces one or the other.
 */

import type { CompletionRequest, CompletionResponse, StreamChunk } from '@kernova/types';
import { OpenAICompatibleProvider } from './openai-compatible-provider.js';
import { apiError, fetchWithRetry, OPENAI_EFFORTS, REASONING_MAX_TOKENS, wantsReasoning } from './http.js';
import { fromResponsesReply, responsesBody, streamResponses, type ResponsesReply } from './openai-responses.js';

export interface OpenAIConfig {
  /** API key (defaults to OPENAI_API_KEY env var) */
  apiKey?: string;

  /** Base URL (defaults to https://api.openai.com/v1) */
  baseUrl?: string;

  /** Default model */
  defaultModel?: string;

  /** Embedding model (default: text-embedding-3-small) */
  embeddingModel?: string;
  /** Model for transcribe() (default: gpt-4o-mini-transcribe) */
  transcriptionModel?: string;
  /** Model for speak() (default: gpt-4o-mini-tts) */
  speechModel?: string;
  /** Voice for speak() (default: alloy) */
  speechVoice?: string;

  /** Organization ID (defaults to OPENAI_ORG_ID env var) */
  organization?: string;

  /** Project ID (defaults to OPENAI_PROJECT_ID env var) */
  project?: string;

  /** Request timeout in ms */
  timeoutMs?: number;

  /** Retries for rate limits, transient server errors, and network failures (default: 2) */
  maxRetries?: number;

  /**
   * Which API to call: 'auto' (default) uses Chat Completions and the Responses API where only
   * it works; 'chat' or 'responses' forces one
   */
  api?: 'auto' | 'chat' | 'responses';
}

/** Reasoning models reject temperature and stop sequences */
const REASONING_MODEL = /^(o\d|gpt-5)/i;

/** Models whose Chat Completions API rejects tools together with reasoning (checked 2026-11-28) */
const TOOLS_WITH_REASONING_NEED_RESPONSES = /^gpt-5\.([4-9]|\d{2,})(\b|-)/i;

export class OpenAIProvider extends OpenAICompatibleProvider {
  private readonly api: 'auto' | 'chat' | 'responses';

  /** Models found to need the Responses API for the requests they've been sent */
  private readonly responsesModels = new Set<string>();

  constructor(config: OpenAIConfig = {}) {
    const organization = config.organization ?? process.env.OPENAI_ORG_ID;
    const project = config.project ?? process.env.OPENAI_PROJECT_ID;
    super({
      id: 'openai',
      name: 'OpenAI',
      apiKey: config.apiKey || process.env.OPENAI_API_KEY || '',
      baseUrl: config.baseUrl || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
      defaultModel: config.defaultModel || process.env.OPENAI_MODEL || 'gpt-4o',
      timeoutMs: config.timeoutMs || 60000,
      maxRetries: config.maxRetries,
      supportsEmbeddings: true,
      embeddingModel: config.embeddingModel || 'text-embedding-3-small',
      transcriptionModel: config.transcriptionModel || 'gpt-4o-mini-transcribe',
      speechModel: config.speechModel || 'gpt-4o-mini-tts',
      speechVoice: config.speechVoice || 'alloy',
      reasoningFormat: 'reasoning_effort',
      reasoningEfforts: [...OPENAI_EFFORTS],
      streamUsage: true,
      headers: {
        ...(organization && { 'OpenAI-Organization': organization }),
        ...(project && { 'OpenAI-Project': project }),
      },
    });
    // max_tokens is deprecated and rejected by reasoning models
    this.maxTokensField = 'max_completion_tokens';
    this.embeddingBatchSize = 2048;
    this.api = config.api ?? 'auto';
  }

  override async complete(request: CompletionRequest): Promise<CompletionResponse> {
    const model = request.model || this.defaultModel;
    if (this.usesResponses(model, request)) return this.completeViaResponses(request, model);
    try {
      return await super.complete(request);
    } catch (error) {
      if (!this.needsResponses(error)) throw error;
      this.responsesModels.add(model);
      return this.completeViaResponses(request, model);
    }
  }

  override async *stream(request: CompletionRequest): AsyncGenerator<StreamChunk> {
    const model = request.model || this.defaultModel;
    if (this.usesResponses(model, request)) {
      yield* this.streamViaResponses(request, model);
      return;
    }
    let started = false;
    try {
      for await (const chunk of super.stream(request)) {
        started = true;
        yield chunk;
      }
    } catch (error) {
      if (started || !this.needsResponses(error)) throw error;
      this.responsesModels.add(model);
      yield* this.streamViaResponses(request, model);
    }
  }

  /** Whether this request goes to the Responses API */
  private usesResponses(model: string, request: CompletionRequest): boolean {
    if (this.api !== 'auto') return this.api === 'responses';
    // A tool loop the Responses API started continues there, so its reasoning carries over
    if (request.messages.some(m => (m.providerData?.[this.id] as Record<string, unknown> | undefined)?.responseItems)) return true;
    if (!request.tools?.length || !wantsReasoning(request)) return false;
    return TOOLS_WITH_REASONING_NEED_RESPONSES.test(model) || this.responsesModels.has(model);
  }

  /** Chat Completions said this request needs the Responses API */
  private needsResponses(error: unknown): boolean {
    if (this.api !== 'auto') return false;
    const err = error as { status?: number; message?: string };
    return err?.status === 400 && /\/v1\/responses/i.test(err.message ?? '');
  }

  private async responsesRequest(request: CompletionRequest, model: string, stream: boolean): Promise<Response> {
    if (!this.isAvailable()) throw new Error(this.unavailableMessage());
    const effort = request.reasoning?.effort;
    const body = responsesBody(request, model, stream, {
      providerId: this.id,
      providerName: this.name,
      maxOutputTokens: this.maxTokensFor(model, request),
      temperature: this.temperatureFor(model, request.temperature),
      ...(effort && { effort: this.effortFor(effort) }),
    });

    // The timeout covers getting a response; a stream may run longer
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await fetchWithRetry(`${this.baseUrl}/responses`, {
        method: 'POST',
        headers: await this.requestHeaders(),
        body: JSON.stringify(body),
        signal: controller.signal,
      }, this.maxRetries);
      if (!response.ok) throw await apiError(`${this.name} API error`, response);
      return response;
    } finally {
      clearTimeout(timeout);
    }
  }

  private async completeViaResponses(request: CompletionRequest, model: string): Promise<CompletionResponse> {
    const start = Date.now();
    const response = await this.responsesRequest(request, model, false);
    const reply = await response.json() as ResponsesReply;
    return fromResponsesReply(reply, request, this.id, Date.now() - start);
  }

  private async *streamViaResponses(request: CompletionRequest, model: string): AsyncGenerator<StreamChunk> {
    const response = await this.responsesRequest(request, model, true);
    if (!response.body) throw new Error('No response body for streaming');
    yield* streamResponses(response.body, this.id, this.name, model);
  }

  protected override unavailableMessage(): string {
    return 'OpenAI provider not available. Set OPENAI_API_KEY environment variable.';
  }

  /** Reasoning models think within the output limit, so they get more room by default */
  protected override maxTokensFor(model: string, request: Parameters<OpenAICompatibleProvider['maxTokensFor']>[1]): number {
    if (request.maxTokens !== undefined || !REASONING_MODEL.test(model)) return super.maxTokensFor(model, request);
    return REASONING_MAX_TOKENS;
  }

  protected override temperatureFor(model: string, requested: number | undefined): number | undefined {
    return REASONING_MODEL.test(model) ? undefined : requested ?? 0.7;
  }

  protected override buildBody(
    ...args: Parameters<OpenAICompatibleProvider['buildBody']>
  ): Record<string, unknown> {
    const body = super.buildBody(...args);
    if (REASONING_MODEL.test(String(body.model))) delete body.stop;
    return body;
  }
}
