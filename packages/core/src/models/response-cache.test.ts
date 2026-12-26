import { describe, expect, it } from 'vitest';
import type { CompletionRequest, CompletionResponse, StreamChunk } from '@kernova/types';
import type { ModelProvider } from './provider.js';
import { ModelRouter } from './model-router.js';
import { cacheKey, ResponseCache } from './response-cache.js';
import { OpenAICompatibleProvider } from './openai-compatible-provider.js';
import { fakeServer } from '../__tests__/fake-server.js';

/** A provider that answers "answer N" for its Nth call, and streams it in two pieces */
function counting(id = 'groq') {
  const p = {
    id,
    name: id,
    calls: 0,
    isAvailable: () => true,
    complete: async (request: CompletionRequest): Promise<CompletionResponse> => {
      p.calls++;
      return {
        content: `answer ${p.calls}`,
        provider: id,
        model: request.model || 'm',
        usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, estimatedCostUsd: 0.001 },
        metadata: { latencyMs: 40, finishReason: 'stop' },
      };
    },
    async *stream(request: CompletionRequest): AsyncGenerator<StreamChunk> {
      p.calls++;
      yield { content: 'answer ', done: false, provider: id, model: request.model || 'm' };
      yield { content: `${p.calls}`, done: false };
      yield { content: '', done: true, finishReason: 'stop', usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } };
    },
  };
  return p;
}

function router(provider: ModelProvider, cache: boolean | { maxEntries?: number; ttlMs?: number } = true) {
  return new ModelRouter({ routing: { default: { provider: provider.id, model: 'm' }, cache }, providers: [provider], recoveryChecks: false });
}

const ask = (text: string, temperature: number | null = 0): CompletionRequest =>
  ({ model: '', messages: [{ role: 'user', content: text }], ...(temperature !== null && { temperature }) }) as CompletionRequest;

async function collect(stream: AsyncGenerator<StreamChunk>): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return chunks;
}

describe('response cache', () => {
  it('answers an identical low-temperature request from memory, spending nothing', async () => {
    const p = counting();
    const r = router(p);
    const first = await r.complete(ask('hi'));
    const second = await r.complete(ask('hi'));
    expect(p.calls).toBe(1);
    expect(second.content).toBe(first.content);
    expect(second.metadata.cached).toBe(true);
    expect(second.usage).toEqual({ promptTokens: 0, completionTokens: 0, totalTokens: 0, estimatedCostUsd: 0 });
    expect(first.metadata.cached).toBeUndefined();
    expect(r.responseCacheStats()).toEqual({ hits: 1, misses: 1, entries: 1 });
  });

  it('leaves out requests above temperature 0.2, or with none set', async () => {
    const p = counting();
    const r = router(p);
    await r.complete(ask('hi', 0.7));
    await r.complete(ask('hi', 0.7));
    await r.complete(ask('hi', null));
    await r.complete(ask('hi', null));
    expect(p.calls).toBe(4);
    expect(r.responseCacheStats()?.entries).toBe(0);
  });

  it('is off unless turned on', async () => {
    const p = counting();
    const r = router(p, false);
    await r.complete(ask('hi'));
    await r.complete(ask('hi'));
    expect(p.calls).toBe(2);
    expect(r.responseCacheStats()).toBeUndefined();
  });

  it('tells different requests apart, but not their metadata', async () => {
    const p = counting();
    const r = router(p);
    await r.complete(ask('hi'));
    await r.complete(ask('hello'));
    await r.complete({ ...ask('hi'), maxTokens: 50 });
    await r.complete({ ...ask('hi'), metadata: { agentId: 'a', threadId: 't' } } as CompletionRequest);
    expect(p.calls).toBe(3);
  });

  it('shares answers between streamed and plain requests', async () => {
    const p = counting();
    const r = router(p);
    const streamed = await collect(r.stream(ask('hi')));
    expect(streamed.map(c => c.content).join('')).toBe('answer 1');
    await expect(r.complete(ask('hi'))).resolves.toMatchObject({ content: 'answer 1', metadata: { cached: true } });
    const replayed = await collect(r.stream(ask('hi')));
    expect(replayed.map(c => c.content).join('')).toBe('answer 1');
    expect(replayed.at(-1)).toMatchObject({ done: true, finishReason: 'stop', provider: 'groq', model: 'm' });
    expect(p.calls).toBe(1);
  });

  it("doesn't keep a stream that stopped early", async () => {
    const p = counting();
    const r = router(p);
    for await (const _chunk of r.stream(ask('hi'))) break;
    await r.complete(ask('hi'));
    expect(p.calls).toBe(2);
  });

  it("doesn't keep unfinished answers", () => {
    const cache = new ResponseCache();
    const base = { content: 'x', provider: 'p', model: 'm', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } };
    cache.set('length', { ...base, metadata: { latencyMs: 1, finishReason: 'length' } });
    cache.set('error', { ...base, metadata: { latencyMs: 1, finishReason: 'error' } });
    cache.set('empty', { ...base, content: '', metadata: { latencyMs: 1, finishReason: 'stop' } });
    expect(cache.stats().entries).toBe(0);
  });

  it('forgets after its time, and the least recently used first', () => {
    let now = 0;
    const cache = new ResponseCache({ maxEntries: 2, ttlMs: 1000 }, () => now);
    const answer = (content: string): CompletionResponse =>
      ({ content, provider: 'p', model: 'm', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }, metadata: { latencyMs: 1, finishReason: 'stop' } });
    cache.set('a', answer('a'));
    cache.set('b', answer('b'));
    cache.get('a');
    cache.set('c', answer('c'));
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')?.content).toBe('a');
    now = 1001;
    expect(cache.get('a')).toBeUndefined();
  });

  it("hands out copies, so a caller can't change what's kept", async () => {
    const p = counting();
    const r = router(p);
    (await r.complete(ask('hi'))).content = 'changed';
    (await r.complete(ask('hi'))).content = 'changed again';
    await expect(r.complete(ask('hi'))).resolves.toMatchObject({ content: 'answer 1' });
  });

  it('gives the same key whatever the order of object keys', () => {
    const a = { model: 'm', temperature: 0, messages: [{ role: 'user', content: 'x' }] } as CompletionRequest;
    const b = { messages: [{ content: 'x', role: 'user' }], temperature: 0, model: 'm' } as CompletionRequest;
    expect(cacheKey(a, { s: 1 })).toBe(cacheKey(b, { s: 1 }));
    expect(cacheKey(a, { s: 1 })).not.toBe(cacheKey(a, { s: 2 }));
  });

  it("doesn't keep a stream that ended without the provider saying why", async () => {
    const p = counting();
    p.stream = async function* (request: CompletionRequest): AsyncGenerator<StreamChunk> {
      p.calls++;
      yield { content: 'cut', done: false, provider: 'groq', model: request.model || 'm' };
      yield { content: '', done: true, finishReason: 'stop', unfinished: true };
    };
    const r = router(p);
    await collect(r.stream(ask('hi')));
    await collect(r.stream(ask('hi')));
    expect(p.calls).toBe(2);
  });

  it('keeps parsed JSON for streamed JSON answers, as complete() gives it', async () => {
    const p = counting();
    p.stream = async function* (request: CompletionRequest): AsyncGenerator<StreamChunk> {
      p.calls++;
      yield { content: '{"ok":', done: false, provider: 'groq', model: request.model || 'm' };
      yield { content: 'true}', done: false };
      yield { content: '', done: true, finishReason: 'stop' };
    };
    const r = router(p);
    const json = { ...ask('hi'), jsonMode: true };
    await collect(r.stream(json));
    await expect(r.complete(json)).resolves.toMatchObject({ content: '{"ok":true}', parsed: { ok: true }, metadata: { cached: true } });
  });

  it('keeps what the model sent, even if the caller changes the chunks it gets', async () => {
    const p = counting();
    const r = router(p);
    for await (const chunk of r.stream(ask('hi'))) chunk.content = 'changed';
    await expect(r.complete(ask('hi'))).resolves.toMatchObject({ content: 'answer 1' });
  });

  it("doesn't reuse answers once the failover chains change", async () => {
    const p = counting();
    const r = router(p);
    await r.complete(ask('hi'));
    r.setFallbacks({ provider: 'groq', model: 'm' }, [{ provider: 'groq', model: 'other' }]);
    await r.complete(ask('hi'));
    expect(p.calls).toBe(2);
  });
});

describe('streams that end without a finish reason', () => {
  it('are marked unfinished by the OpenAI-compatible adapter', async () => {
    const sse = (data: unknown) => new TextEncoder().encode(`data: ${JSON.stringify(data)}\n\n`);
    const api = await fakeServer(() => ({
      headers: { 'content-type': 'text/event-stream' },
      body: [sse({ choices: [{ delta: { content: 'part' }, finish_reason: null }] })],
    }));
    try {
      const provider = new OpenAICompatibleProvider({ id: 'x', name: 'X', baseUrl: api.url, apiKey: 'k' });
      const chunks = await collect(provider.stream!({ model: 'm', messages: [{ role: 'user', content: 'hi' }] }));
      expect(chunks.at(-1)).toMatchObject({ done: true, finishReason: 'stop', unfinished: true });
    } finally {
      await api.close();
    }
  });
});
