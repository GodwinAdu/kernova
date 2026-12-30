/**
 * The model API: the app's models (free ones included) in the request formats other tools speak,
 * under /models on the app's gateway. Off unless the gateway's `models` option turns it on.
 *
 *   OpenAI     POST /models/v1/chat/completions, POST /models/v1/responses, GET /models/v1/models
 *   Anthropic  POST /models/v1/messages, POST /models/v1/messages/count_tokens
 *   Gemini     POST /models/v1beta/models/{model}:generateContent | :streamGenerateContent
 *              GET /models/v1beta/models
 *   Ollama     POST /models/api/chat, GET /models/api/tags
 *   Media      POST /models/v1/audio/transcriptions, /models/v1/audio/speech, /models/v1/images/generations
 *              (OpenAI's format, with the providers that can: media.ts)
 *
 * The model name picks the app's model: `free`, `free:fast`, `groq:openai/gpt-oss-120b`; any
 * other name (a client's own) means the app's default model.
 */

import type { ServerResponse } from 'node:http';
import type { StreamChunk } from '@kernova/types';
import type { ModelRouter } from '../../models/model-router.js';
import { NoFreeModelError } from '../../models/free-catalog.js';
import { ModelApiError, modelNames, sse, targetFor, type FormatWriter, type ModelApiFormat, type ParsedCall } from './common.js';
import { openAIModels, openAIWriter, readOpenAI } from './openai.js';
import { readResponses, responsesWriter } from './responses.js';
import { anthropicModels, anthropicWriter, countAnthropicTokens, readAnthropic } from './anthropic.js';
import { geminiModels, geminiWriter, readGemini } from './gemini.js';
import { ollamaTags, ollamaWriter, readOllama } from './ollama.js';
import { images, speech, transcription, type MediaReply } from './media.js';

export type { ModelApiFormat } from './common.js';
export { targetFor } from './common.js';

export const MODEL_API_FORMATS: readonly ModelApiFormat[] = ['openai', 'anthropic', 'gemini', 'ollama'];

export interface ModelApiOptions {
  /** The formats to offer (default: all four) */
  formats?: ModelApiFormat[];
  /** Request body limit: tools like Claude Code send long conversations (default: 20 MB) */
  maxBodyBytes?: number;
}

export interface ModelApiRequest {
  method: string;
  /** Path after /models, e.g. /v1/messages */
  path: string;
  query: URLSearchParams;
  /** The parsed JSON body (null when there is none, or it isn't JSON) */
  body: Record<string, unknown> | null;
  /** The body as it came: audio uploads are multipart, not JSON */
  raw?: Uint8Array;
  headers: Record<string, string | string[] | undefined>;
  /** Told once how the request went: the model that answered and its tokens, or the error */
  onAnswer?: (answer: ModelApiAnswer) => void;
}

export interface ModelApiAnswer {
  provider?: string;
  model?: string;
  tokens?: number;
  error?: string;
}

export const MODEL_API_PREFIX = '/models';

/** Whether a gateway path belongs to the model API */
export function isModelApiPath(pathname: string): boolean {
  return pathname === MODEL_API_PREFIX || pathname.startsWith(`${MODEL_API_PREFIX}/`);
}

export class ModelApi {
  private readonly formats: Set<ModelApiFormat>;
  readonly maxBodyBytes: number;

  constructor(private readonly router: ModelRouter, options: ModelApiOptions = {}) {
    this.formats = new Set(options.formats?.length ? options.formats : MODEL_API_FORMATS);
    this.maxBodyBytes = options.maxBodyBytes ?? 20 * 1024 * 1024;
  }

  /** Answers a model API request; false when no route matches (the gateway sends its 404) */
  async handle(req: ModelApiRequest, res: ServerResponse): Promise<boolean> {
    const { method, path, query, body, headers } = req;
    const names = () => this.names();

    if (this.formats.has('openai') || this.formats.has('anthropic')) {
      if (path === '/v1/models' && method === 'GET') {
        // Anthropic clients send anthropic-version
        const anthropic = this.formats.has('anthropic') && (headers['anthropic-version'] || !this.formats.has('openai'));
        this.json(res, 200, anthropic ? anthropicModels(names()) : openAIModels(names()));
        return true;
      }
    }
    if (this.formats.has('openai') && path === '/v1/chat/completions' && method === 'POST') {
      const writer = openAIWriter(Boolean((body?.stream_options as { include_usage?: unknown } | undefined)?.include_usage));
      await this.run(req, res, writer, () => readOpenAI(this.body(body), this.target(body?.model)), 'openai');
      return true;
    }
    if (this.formats.has('openai') && method === 'POST') {
      const media = MEDIA_ROUTES[path];
      if (media) {
        await this.media(req, res, () => media(this.router, req));
        return true;
      }
    }
    if (this.formats.has('openai') && path === '/v1/responses' && method === 'POST') {
      await this.run(req, res, responsesWriter(body), () => readResponses(this.body(body), this.target(body?.model)), 'openai');
      return true;
    }
    if (this.formats.has('anthropic')) {
      if (path === '/v1/messages' && method === 'POST') {
        await this.run(req, res, anthropicWriter(), () => readAnthropic(this.body(body), this.target(body?.model)), 'anthropic');
        return true;
      }
      if (path === '/v1/messages/count_tokens' && method === 'POST') {
        this.json(res, 200, countAnthropicTokens(body ?? {}));
        return true;
      }
    }
    if (this.formats.has('gemini')) {
      if (path === '/v1beta/models' && method === 'GET') {
        this.json(res, 200, geminiModels(names()));
        return true;
      }
      const call = /^\/v1beta\/models\/(.+):(generateContent|streamGenerateContent)$/.exec(path);
      if (call && method === 'POST') {
        const streaming = call[2] === 'streamGenerateContent';
        const writer = geminiWriter(query.get('alt') === 'sse');
        await this.run(req, res, writer, () => readGemini(this.body(body), this.target(decodeURIComponent(call[1])), streaming), 'gemini');
        return true;
      }
    }
    if (this.formats.has('ollama')) {
      if (path === '/api/tags' && method === 'GET') {
        this.json(res, 200, ollamaTags(names()));
        return true;
      }
      if (path === '/api/chat' && method === 'POST') {
        await this.run(req, res, ollamaWriter(), () => readOllama(this.body(body), this.target(body?.model)), 'ollama');
        return true;
      }
    }
    return false;
  }

  private names(): string[] {
    const available = this.router.getAvailableProviders();
    const freeUsable = this.router.freeList.models().some(m => available.includes(m.provider));
    return modelNames(available, freeUsable);
  }

  private target(model: unknown) {
    const available = new Set(this.router.getAvailableProviders());
    return targetFor(model, id => available.has(id));
  }

  private body(body: Record<string, unknown> | null): Record<string, any> {
    if (!body) throw new ModelApiError(400, 'The request body must be JSON');
    return body;
  }

  private async run(req: ModelApiRequest, res: ServerResponse, writer: FormatWriter, read: () => ParsedCall, format: ModelApiFormat): Promise<void> {
    let call: ParsedCall;
    const failed = (error: unknown) => req.onAnswer?.({ error: this.describe(error).message });
    try {
      call = read();
    } catch (error) {
      failed(error);
      this.fail(res, writer, error);
      return;
    }

    if (!call.stream) {
      try {
        const answer = await this.router.complete(call.request);
        this.json(res, 200, writer.json(answer));
        req.onAnswer?.({ provider: answer.provider, model: answer.model, tokens: answer.usage?.totalTokens });
      } catch (error) {
        failed(error);
        this.fail(res, writer, error);
      }
      return;
    }

    // The first line is awaited before the headers go out, so a failure before any answer still
    // gets its own status
    const lines = writer.stream(req.onAnswer ? told(this.router.stream(call.request), req.onAnswer) : this.router.stream(call.request));
    let first: IteratorResult<string>;
    try {
      first = await lines.next();
    } catch (error) {
      failed(error);
      this.fail(res, writer, error);
      return;
    }
    res.writeHead(200, { 'Content-Type': writer.streamType, 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    try {
      if (!first.done) res.write(first.value);
      for (let next = await lines.next(); !next.done; next = await lines.next()) {
        // The client went away: stop the model too
        if (res.destroyed) {
          await lines.return(undefined);
          return;
        }
        res.write(next.value);
      }
    } catch (error) {
      failed(error);
      const { status, message } = this.describe(error);
      if (writer.streamError) res.write(writer.streamError(status, message));
      else if (writer.streamType === 'text/event-stream') res.write(sse(writer.error(status, message), format === 'anthropic' ? 'error' : undefined));
      else if (writer.streamType === 'application/x-ndjson') res.write(`${JSON.stringify(writer.error(status, message))}\n`);
    }
    res.end();
  }

  private async media(req: ModelApiRequest, res: ServerResponse, make: () => Promise<MediaReply>): Promise<void> {
    try {
      const reply = await make();
      res.writeHead(reply.status, { 'Content-Type': reply.type, 'Cache-Control': 'no-store', 'X-Kernova-Provider': reply.provider });
      res.end(reply.body);
      req.onAnswer?.({ provider: reply.provider, model: reply.model });
    } catch (error) {
      req.onAnswer?.({ error: this.describe(error).message });
      this.fail(res, openAIWriter(false), error);
    }
  }

  private describe(error: unknown): { status: number; message: string } {
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof ModelApiError) return { status: error.status, message };
    // The app has no provider for it (ModelRouter's media calls)
    if (/^No provider here can |can't .+ here: it isn't set up/.test(message)) return { status: 501, message };
    if (error instanceof NoFreeModelError) return { status: 503, message };
    const status = (error as { status?: unknown })?.status;
    return { status: typeof status === 'number' && status >= 400 && status < 600 ? status : 502, message };
  }

  private fail(res: ServerResponse, writer: FormatWriter, error: unknown): void {
    const { status, message } = this.describe(error);
    this.json(res, status, writer.error(status, message));
  }

  private json(res: ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  }
}

const MEDIA_ROUTES: Record<string, (router: ModelRouter, req: ModelApiRequest) => Promise<MediaReply>> = {
  '/v1/audio/transcriptions': (router, req) => {
    const type = req.headers['content-type'];
    return transcription(router, req.raw, (Array.isArray(type) ? type[0] : type) ?? '');
  },
  '/v1/audio/speech': (router, req) => speech(router, req.body),
  '/v1/images/generations': (router, req) => images(router, req.body),
};

/** The same chunks, telling `onAnswer` who answered once the last one has gone by */
async function* told(chunks: AsyncIterable<StreamChunk>, onAnswer: (answer: ModelApiAnswer) => void): AsyncGenerator<StreamChunk> {
  const answer: ModelApiAnswer = {};
  for await (const chunk of chunks) {
    if (chunk.provider) answer.provider = chunk.provider;
    if (chunk.model) answer.model = chunk.model;
    if (chunk.usage) answer.tokens = chunk.usage.totalTokens;
    yield chunk;
  }
  onAnswer(answer);
}
