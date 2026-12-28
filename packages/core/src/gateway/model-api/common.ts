/**
 * Shared parts of the model API: the app's models behind the request formats other tools speak
 * (OpenAI, Anthropic, Gemini, Ollama), so those tools can use the app's models, free ones included
 */

import type { CompletionRequest, CompletionResponse, StreamChunk, ToolCall } from '@kernova/types';
import { resolveProviderAlias } from '../../models/adapter-registry.js';
import { FREE_PROVIDER } from '../../models/free-catalog.js';

export type ModelApiFormat = 'openai' | 'anthropic' | 'gemini' | 'ollama';

/** A request in one of the formats, read */
export interface ParsedCall {
  request: CompletionRequest;
  stream: boolean;
}

/** What a format turns a model's answer into */
export interface FormatWriter {
  /** The whole answer, for a request that didn't stream */
  json(response: CompletionResponse): unknown;
  /** Streamed: lines to write (each already framed: SSE events or NDJSON lines) */
  stream(chunks: AsyncIterable<StreamChunk>): AsyncGenerator<string>;
  /** An error, in this format's shape */
  error(status: number, message: string): unknown;
  /** An error after the stream began, framed, for formats whose clients expect an event of their own */
  streamError?(status: number, message: string): string;
  /** Content-Type for a stream */
  streamType: string;
}

/** A request the format can't take: answered with this status */
export class ModelApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/**
 * The app's model for a requested name. `free`, `free:fast`, `groq:openai/gpt-oss-120b` and
 * `default` name the app's models; any other name (a client's own, such as a Claude or GPT model)
 * means the app's default model
 */
export function targetFor(name: unknown, isProvider: (id: string) => boolean): Pick<CompletionRequest, 'provider' | 'model'> {
  const ref = typeof name === 'string' ? name.trim() : '';
  if (!ref || ref === 'default') return { model: '' };
  const [head, ...rest] = ref.split(':');
  let model = rest.join(':').trim();
  // Ollama clients add :latest to names without a tag
  if (model === 'latest') model = '';
  const id = resolveProviderAlias(head.trim().toLowerCase());
  if (id === FREE_PROVIDER) return { provider: FREE_PROVIDER, model };
  if (isProvider(id)) return { provider: id, model };
  return { model: '' };
}

/** The names the app's models go by, for model lists */
export function modelNames(available: string[], freeUsable: boolean): string[] {
  const names = ['default'];
  if (freeUsable) names.push('free', 'free:fast', 'free:tools', 'free:vision');
  for (const id of available) if (id !== FREE_PROVIDER) names.push(id);
  return names;
}

/** "provider/model", the name an answer reports */
export function answeredBy(response: { provider?: string; model?: string }): string {
  return [response.provider, response.model].filter(Boolean).join('/') || 'kernova';
}

/** Tool arguments as an object (clients send them as JSON text or as objects) */
export function argumentsOf(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      // not JSON: kept as one field, so nothing is lost
    }
    return { input: value };
  }
  return {};
}

export function dataUri(mimeType: string, base64: string): string {
  return `data:${mimeType};base64,${base64}`;
}

/** Text of mixed content: a string, or an array of parts with `text` */
export function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map(part => (typeof part === 'string' ? part : (part as { text?: unknown })?.text))
      .filter((t): t is string => typeof t === 'string')
      .join('');
  }
  return '';
}

/** Ids for tool calls that came without one (Gemini, Ollama), matched to their results by name and order */
export class ToolCallIds {
  private count = 0;
  private readonly waiting = new Map<string, string[]>();

  /** An id for a call the client sent back in the conversation */
  call(name: string, id?: string): string {
    const callId = id || `call_${++this.count}`;
    this.waiting.set(name, [...(this.waiting.get(name) ?? []), callId]);
    return callId;
  }

  /** The id of the earliest unanswered call to `name` */
  result(name: string | undefined, id?: string): string {
    if (id) return id;
    const queue = name ? this.waiting.get(name) : [...this.waiting.values()].find(q => q.length);
    return queue?.shift() ?? `call_${++this.count}`;
  }
}

/** Finished answer's tool calls, with ids */
export function callsOf(response: { toolCalls?: ToolCall[] }): ToolCall[] {
  return response.toolCalls ?? [];
}

/** Server-sent event text */
export function sse(data: unknown, event?: string): string {
  return `${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(data)}\n\n`;
}
