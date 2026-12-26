/**
 * Exact-match response cache (opt-in: `models.cache: true`, or KERNOVA_MODEL_CACHE=on).
 *
 * An identical request with a low temperature (0.2 or less, set on the request) is answered from
 * memory, without a model call: no quota, tokens or cost spent. Only finished answers are kept
 * (finish reason stop or tool_call). Streamed answers are kept too, assembled, so a streamed
 * request and a plain one share entries.
 */

import { createHash } from 'node:crypto';
import type { CompletionRequest, CompletionResponse, StreamChunk } from '@kernova/types';
import { jsonFormatOf, parseJsonContent } from './http.js';

/** Requests above this temperature vary from call to call, so their answers aren't kept */
export const CACHE_MAX_TEMPERATURE = 0.2;

export interface ResponseCacheOptions {
  /** Most answers kept; the least recently used go first (default: 500) */
  maxEntries?: number;
  /** How long an answer is kept (default: 1 hour) */
  ttlMs?: number;
}

export interface ResponseCacheStats {
  hits: number;
  misses: number;
  entries: number;
}

/** Whether a request's answer may come from, and go to, the cache */
export function isCacheable(request: CompletionRequest): boolean {
  return typeof request.temperature === 'number' && request.temperature <= CACHE_MAX_TEMPERATURE;
}

/** JSON with object keys sorted, so equal requests give equal text */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * The cache key: everything that shapes the answer. Metadata (agent, thread) is left out, and so
 * is `cache` (prompt caching changes the price, not the answer). `scope` is what the router adds:
 * the purpose and its routing
 */
export function cacheKey(request: CompletionRequest, scope: unknown): string {
  const { metadata: _metadata, cache: _cache, ...shape } = request;
  return createHash('sha256').update(stableJson({ shape, scope })).digest('hex');
}

export class ResponseCache {
  private readonly entries = new Map<string, { response: CompletionResponse; expiresAt: number }>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private hits = 0;
  private misses = 0;

  constructor(options: ResponseCacheOptions = {}, private readonly now: () => number = Date.now) {
    this.maxEntries = Math.max(1, options.maxEntries ?? 500);
    this.ttlMs = Math.max(1, options.ttlMs ?? 60 * 60_000);
  }

  /** A copy of the kept answer, marked as cached, with no usage (nothing was spent) */
  get(key: string): CompletionResponse | undefined {
    const entry = this.entries.get(key);
    if (!entry || entry.expiresAt <= this.now()) {
      if (entry) this.entries.delete(key);
      this.misses++;
      return undefined;
    }
    // Most recently used goes last
    this.entries.delete(key);
    this.entries.set(key, entry);
    this.hits++;
    const response = structuredClone(entry.response);
    response.usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0, estimatedCostUsd: 0 };
    response.metadata = { latencyMs: 0, finishReason: response.metadata.finishReason, cached: true };
    return response;
  }

  /** Keeps a finished answer */
  set(key: string, response: CompletionResponse): void {
    const finished = response.metadata.finishReason === 'stop' || response.metadata.finishReason === 'tool_call';
    if (!finished || (!response.content && !response.toolCalls?.length)) return;
    this.entries.delete(key);
    this.entries.set(key, { response: structuredClone(response), expiresAt: this.now() + this.ttlMs });
    while (this.entries.size > this.maxEntries) this.entries.delete(this.entries.keys().next().value!);
  }

  stats(): ResponseCacheStats {
    return { hits: this.hits, misses: this.misses, entries: this.entries.size };
  }

  clear(): void {
    this.entries.clear();
  }
}

/**
 * A streamed answer as one response (for the cache), as complete() would have given it: with
 * `parsed` for JSON requests. None for a stream that stopped early, or ended without the provider
 * saying why (it may have been cut off)
 */
export function assembleStream(chunks: StreamChunk[], request: CompletionRequest): CompletionResponse | undefined {
  const last = chunks.at(-1);
  if (!last?.done || last.unfinished) return undefined;
  const reasoning = chunks.map(c => c.reasoning ?? '').join('');
  const withModel = [...chunks].reverse().find(c => c.provider || c.model);
  const content = chunks.map(c => c.content).join('');
  return {
    content,
    ...(jsonFormatOf(request) && { parsed: parseJsonContent(content) }),
    provider: withModel?.provider ?? '',
    model: withModel?.model ?? '',
    usage: last.usage ?? { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    ...(last.toolCalls?.length && { toolCalls: last.toolCalls }),
    ...(reasoning && { reasoning }),
    ...(last.providerData && { providerData: last.providerData }),
    metadata: { latencyMs: 0, finishReason: last.finishReason ?? 'stop' },
  };
}

/** A kept answer replayed as a stream: its text in one chunk, then the final chunk */
export function* replayAsStream(response: CompletionResponse): Generator<StreamChunk> {
  const { provider, model } = response;
  if (response.content || response.reasoning) {
    yield { content: response.content, ...(response.reasoning && { reasoning: response.reasoning }), done: false, provider, model };
  }
  yield {
    content: '',
    done: true,
    provider,
    model,
    usage: response.usage,
    finishReason: response.metadata.finishReason,
    ...(response.toolCalls?.length && { toolCalls: response.toolCalls }),
    ...(response.providerData && { providerData: response.providerData }),
  };
}
