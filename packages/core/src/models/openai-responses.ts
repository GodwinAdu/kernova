/**
 * OpenAI's Responses API (/v1/responses), for what Chat Completions can't do: newer reasoning
 * models (gpt-5.4, gpt-5.5) only reason while using tools there.
 *
 * Requests are stateless (`store: false`): the model's reasoning comes back encrypted and is sent
 * again with the next turn of a tool loop (in the assistant turn's providerData), so the model
 * keeps its train of thought across tool calls without OpenAI storing the conversation.
 */

import type {
  CompletionRequest,
  CompletionResponse,
  ContentPart,
  ModelMessage,
  StreamChunk,
  TokenUsage,
  ToolCall,
} from '@kernova/types';
import {
  effortForBudget,
  extensionOf,
  jsonFormatOf,
  parseJsonContent,
  parseToolArguments,
  readSSE,
  requireDataUri,
  withoutSchemaKeyword,
} from './http.js';

/** Output items of a Responses API reply (the ones Kernova reads) */
interface OutputItem {
  type: string;
  id?: string;
  call_id?: string;
  name?: string;
  arguments?: string;
  role?: string;
  status?: string;
  content?: Array<{ type: string; text?: string; refusal?: string }>;
  summary?: Array<{ type: string; text?: string }>;
  encrypted_content?: string;
}

interface ResponsesReply {
  id: string;
  model: string;
  status?: string;
  output?: OutputItem[];
  incomplete_details?: { reason?: string } | null;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    total_tokens?: number;
    input_tokens_details?: { cached_tokens?: number };
    output_tokens_details?: { reasoning_tokens?: number };
  };
  error?: { message?: string } | null;
}

/** Where a tool-calling turn keeps its output items, to send them back next turn */
const REPLAY_KEY = 'responseItems';

export interface ResponsesBodyOptions {
  providerId: string;
  providerName: string;
  maxOutputTokens: number;
  temperature?: number;
  /** The effort level to send (already mapped to what the API accepts) */
  effort?: string;
}

/** The /v1/responses request body for a completion request */
export function responsesBody(request: CompletionRequest, model: string, stream: boolean, options: ResponsesBodyOptions): Record<string, unknown> {
  const instructions = request.messages.filter(m => m.role === 'system').map(m => m.content).filter(Boolean).join('\n\n');
  const body: Record<string, unknown> = {
    model,
    input: toResponsesInput(request.messages, options),
    max_output_tokens: options.maxOutputTokens,
    store: false,
    include: ['reasoning.encrypted_content'],
    ...(instructions && { instructions }),
  };
  if (options.temperature !== undefined) body.temperature = options.temperature;

  const reasoning: Record<string, unknown> = {};
  if (options.effort) reasoning.effort = options.effort;
  else if (request.reasoning?.budgetTokens !== undefined) reasoning.effort = effortForBudget(request.reasoning.budgetTokens);
  if (request.reasoning?.includeThoughts) reasoning.summary = 'auto';
  if (Object.keys(reasoning).length) body.reasoning = reasoning;

  if (request.tools?.length) {
    body.tools = request.tools.map(t => ({ type: 'function', name: t.name, description: t.description, parameters: t.parameters }));
  }
  if (request.stopSequences?.length) body.stop = request.stopSequences;

  const format = jsonFormatOf(request);
  if (format?.type === 'json') {
    body.text = { format: { type: 'json_object' } };
  } else if (format?.type === 'json_schema') {
    body.text = {
      format: {
        type: 'json_schema',
        name: format.name ?? 'response',
        schema: withoutSchemaKeyword(format.schema),
        ...(format.strict !== undefined && { strict: format.strict }),
      },
    };
  }
  if (stream) body.stream = true;
  return body;
}

/** Chat messages as Responses API input items */
export function toResponsesInput(messages: ModelMessage[], options: Pick<ResponsesBodyOptions, 'providerId' | 'providerName'>): unknown[] {
  const items: unknown[] = [];
  for (const m of messages) {
    if (m.role === 'system') continue; // sent as `instructions`
    if (m.role === 'tool') {
      items.push({ type: 'function_call_output', call_id: m.toolCallId, output: m.content });
      continue;
    }
    if (m.role === 'assistant') {
      // A tool-calling turn this API produced: send its items back as they were (with reasoning)
      const saved = (m.providerData?.[options.providerId] as Record<string, unknown> | undefined)?.[REPLAY_KEY];
      if (Array.isArray(saved) && saved.length) {
        items.push(...saved);
        continue;
      }
      if (m.content) items.push({ role: 'assistant', content: m.content });
      for (const tc of m.toolCalls ?? []) {
        items.push({ type: 'function_call', call_id: tc.id, name: tc.name, arguments: JSON.stringify(tc.arguments ?? {}) });
      }
      continue;
    }
    items.push({
      role: 'user',
      content: m.parts?.length ? m.parts.map(p => toInputPart(p, options.providerName)) : m.content,
    });
  }
  return items;
}

function toInputPart(part: ContentPart, providerName: string): Record<string, unknown> {
  switch (part.type) {
    case 'text':
      return { type: 'input_text', text: part.text };
    case 'image':
      return { type: 'input_image', image_url: part.url };
    case 'file': {
      const file = requireDataUri(part, providerName);
      return { type: 'input_file', filename: part.filename ?? `file.${extensionOf(file.mimeType) ?? 'pdf'}`, file_data: part.url };
    }
    case 'audio':
      throw new Error(`${providerName}: audio input isn't supported with tools and reasoning on this model; send it without tools, or transcribe it first.`);
  }
}

/** A Responses API reply as a CompletionResponse */
export function fromResponsesReply(
  reply: ResponsesReply,
  request: CompletionRequest,
  providerId: string,
  latencyMs: number,
): CompletionResponse {
  const output = reply.output ?? [];
  const content = textOf(output);
  const reasoning = output
    .filter(i => i.type === 'reasoning')
    .flatMap(i => i.summary ?? [])
    .map(s => s.text ?? '')
    .filter(Boolean)
    .join('\n\n');
  const toolCalls = toolCallsOf(output);
  return {
    content,
    model: reply.model,
    provider: providerId,
    usage: usageOf(reply.usage),
    ...(toolCalls.length && { toolCalls }),
    ...(reasoning && { reasoning }),
    ...(jsonFormatOf(request) && { parsed: parseJsonContent(content) }),
    ...(toolCalls.length && { providerData: { [providerId]: { [REPLAY_KEY]: replayItems(output) } } }),
    metadata: {
      latencyMs,
      responseId: reply.id,
      finishReason: toolCalls.length ? 'tool_call' : reply.incomplete_details?.reason === 'max_output_tokens' ? 'length' : 'stop',
    },
  };
}

/** Streams a Responses API reply as StreamChunks */
export async function* streamResponses(
  body: ReadableStream<Uint8Array>,
  providerId: string,
  providerName: string,
  model: string,
): AsyncGenerator<StreamChunk> {
  const items: OutputItem[] = [];
  let final: ResponsesReply | undefined;

  for await (const data of readSSE(body)) {
    if (data === '[DONE]') break;
    let event: { type?: string; delta?: string; item?: OutputItem; response?: ResponsesReply; error?: { message?: string }; message?: string };
    try {
      event = JSON.parse(data);
    } catch {
      continue;
    }
    switch (event.type) {
      case 'response.output_text.delta':
        if (event.delta) yield { content: event.delta, done: false, provider: providerId, model };
        break;
      case 'response.reasoning_summary_text.delta':
        if (event.delta) yield { content: '', reasoning: event.delta, done: false, provider: providerId, model };
        break;
      case 'response.output_item.done':
        if (event.item) items.push(event.item);
        break;
      case 'response.completed':
      case 'response.incomplete':
        final = event.response;
        break;
      case 'response.failed':
        throw new Error(`${providerName} streaming error: ${event.response?.error?.message ?? 'the response failed'}`);
      case 'error':
        throw new Error(`${providerName} streaming error: ${event.error?.message ?? event.message ?? data}`);
    }
  }

  const output = final?.output?.length ? final.output : items;
  const toolCalls = toolCallsOf(output);
  yield {
    content: '',
    done: true,
    provider: providerId,
    model: final?.model ?? model,
    finishReason: toolCalls.length ? 'tool_call' : final?.incomplete_details?.reason === 'max_output_tokens' ? 'length' : 'stop',
    usage: usageOf(final?.usage),
    ...(toolCalls.length && {
      toolCalls,
      providerData: { [providerId]: { [REPLAY_KEY]: replayItems(output) } },
    }),
  };
}

function textOf(output: OutputItem[]): string {
  return output
    .filter(i => i.type === 'message')
    .flatMap(i => i.content ?? [])
    .map(c => (c.type === 'output_text' ? c.text ?? '' : c.type === 'refusal' ? c.refusal ?? '' : ''))
    .join('');
}

function toolCallsOf(output: OutputItem[]): ToolCall[] {
  return output
    .filter(i => i.type === 'function_call' && i.name)
    .map(i => ({ id: i.call_id ?? i.id ?? '', name: i.name!, arguments: parseToolArguments(i.arguments ?? '{}') }));
}

/** The items to send back with the next turn: reasoning (encrypted), the tool calls, any text */
function replayItems(output: OutputItem[]): unknown[] {
  return output
    .filter(i => i.type === 'reasoning' || i.type === 'function_call' || i.type === 'message')
    .map(({ status: _status, ...item }) => item);
}

function usageOf(usage: ResponsesReply['usage']): TokenUsage {
  const promptTokens = usage?.input_tokens ?? 0;
  const completionTokens = usage?.output_tokens ?? 0;
  const cachedTokens = usage?.input_tokens_details?.cached_tokens;
  const reasoningTokens = usage?.output_tokens_details?.reasoning_tokens;
  return {
    promptTokens,
    completionTokens,
    totalTokens: usage?.total_tokens ?? promptTokens + completionTokens,
    ...(cachedTokens ? { cachedTokens } : {}),
    ...(reasoningTokens ? { reasoningTokens } : {}),
  };
}

export type { ResponsesReply };
