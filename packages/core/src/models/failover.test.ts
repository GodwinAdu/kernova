/**
 * Failover between models: the chain answers when a model fails, failures pause models or
 * providers according to why they failed, streams switch only before their first chunk, and an
 * exhausted chain explains every attempt.
 */

import { describe, it, expect } from 'vitest';
import type { CompletionRequest, CompletionResponse, StreamChunk } from '@kernova/types';
import type { ModelProvider } from './provider.js';
import { ModelRouter } from './model-router.js';
import { CooldownTracker, ModelFailoverError, classifyModelError } from './failover.js';
import { ModelFallbackManager } from '../fallback/model-fallback-manager.js';
import { EventBus } from '../events/event-bus.js';

type Behaviour = 'ok' | Error | ((request: CompletionRequest) => 'ok' | Error);

/** A provider whose replies the test chooses, recording each request it gets */
function fakeProvider(id: string, behaviour: Behaviour, options: { available?: boolean; streamFailsAfterFirstChunk?: boolean } = {}) {
  const requests: CompletionRequest[] = [];
  const outcome = (request: CompletionRequest) => (typeof behaviour === 'function' ? behaviour(request) : behaviour);
  const provider: ModelProvider & { requests: CompletionRequest[] } = {
    id,
    name: id.toUpperCase(),
    defaultModel: `${id}-default`,
    requests,
    isAvailable: () => options.available ?? true,
    async complete(request) {
      requests.push(request);
      const result = outcome(request);
      if (result instanceof Error) throw result;
      return reply(id, request.model, `answer from ${id}/${request.model}`);
    },
    async *stream(request): AsyncGenerator<StreamChunk> {
      requests.push(request);
      const result = outcome(request);
      if (result instanceof Error) throw result;
      yield { content: `streamed from ${id}`, done: false, provider: id, model: request.model };
      if (options.streamFailsAfterFirstChunk) throw httpError(500, `${id} broke mid-stream`);
      yield { content: '', done: true, provider: id, model: request.model, usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } };
    },
  };
  return provider;
}

function reply(provider: string, model: string, content: string): CompletionResponse {
  return {
    content, provider, model,
    usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    metadata: { latencyMs: 1, finishReason: 'stop' },
  };
}

function httpError(status: number, message: string, extra: Record<string, unknown> = {}) {
  return Object.assign(new Error(`API error (${status}): ${message}`), { status, ...extra });
}

const ask: CompletionRequest = { model: '', messages: [{ role: 'user', content: 'hi' }] };

function router(providers: ModelProvider[], now = { t: 1_000_000 }) {
  const r = new ModelRouter({
    routing: { default: { provider: providers[0].id, model: 'main' } },
    providers,
    cooldowns: new CooldownTracker(() => now.t),
  });
  return r;
}

async function collect(stream: AsyncGenerator<StreamChunk>): Promise<string> {
  let text = '';
  for await (const chunk of stream) text += chunk.content;
  return text;
}

describe('classifyModelError', () => {
  it('tells failures apart by status and message', () => {
    expect(classifyModelError(httpError(401, 'bad key')).kind).toBe('auth');
    expect(classifyModelError(httpError(429, 'slow down', { retryAfterMs: 5000 }))).toMatchObject({ kind: 'rate_limit', retryAfterMs: 5000 });
    expect(classifyModelError(httpError(429, 'You exceeded your current quota', { code: 'insufficient_quota' })).kind).toBe('quota');
    expect(classifyModelError(httpError(400, 'Function tools with reasoning_effort are not supported')).kind).toBe('request');
    expect(classifyModelError(httpError(503, 'overloaded')).kind).toBe('server');
    expect(classifyModelError(new Error('OpenAI API error (502): bad gateway')).kind).toBe('server');
    expect(classifyModelError(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })).kind).toBe('network');
    expect(classifyModelError(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })).kind).toBe('timeout');
  });
});

describe('ModelRouter failover', () => {
  it('answers from the next model in the chain and says which ones failed', async () => {
    const openai = fakeProvider('openai', httpError(503, 'overloaded'));
    const free = fakeProvider('freellmapi', 'ok');
    const r = router([openai, free]);
    r.setFallbacks({ provider: 'openai', model: 'main' }, [{ provider: 'freellmapi', model: 'auto' }]);

    const response = await r.complete(ask);

    expect(response.content).toBe('answer from freellmapi/auto');
    expect(response.metadata.fallbacks).toEqual([{ provider: 'openai', model: 'main', reason: 'API error (503): overloaded' }]);
    expect(free.requests[0]).toMatchObject({ provider: 'freellmapi', model: 'auto' });
    expect(free.requests[0].fallbacks).toBeUndefined();
  });

  it('keeps a model with no chain failing exactly as before', async () => {
    const error = httpError(429, 'slow down');
    const r = router([fakeProvider('openai', error)]);
    await expect(r.complete(ask)).rejects.toBe(error);
  });

  it('pauses a rate-limited model, skips it next time, and tries it again once the pause ends', async () => {
    const now = { t: 1_000_000 };
    let limited = true;
    const openai = fakeProvider('openai', () => (limited ? httpError(429, 'slow down', { retryAfterMs: 20_000 }) : 'ok'));
    const free = fakeProvider('freellmapi', 'ok');
    const r = router([openai, free], now);
    r.setFallbacks('*', [{ provider: 'freellmapi', model: 'auto' }]);

    await r.complete(ask);
    expect(openai.requests).toHaveLength(1);

    // Paused: the fallback answers first, without asking openai again
    await r.complete(ask);
    expect(openai.requests).toHaveLength(1);
    expect(free.requests).toHaveLength(2);

    now.t += 21_000;
    limited = false;
    expect((await r.complete(ask)).provider).toBe('openai');
  });

  it('skips a provider whose key was rejected for every model, and reports it', async () => {
    const openai = fakeProvider('openai', httpError(401, 'Incorrect API key'));
    const free = fakeProvider('freellmapi', httpError(503, 'all free models busy'));
    const r = router([openai, free]);
    r.setFallbacks('*', [{ provider: 'freellmapi', model: 'auto' }]);

    await expect(r.complete(ask)).rejects.toBeInstanceOf(ModelFailoverError);
    const again = await r.complete({ ...ask, model: 'other-model' }).catch(e => e as ModelFailoverError);

    expect(openai.requests).toHaveLength(1); // the bad key isn't tried again for any model
    expect(again.attempts[0]).toMatchObject({ provider: 'openai', kind: 'auth', skipped: true });
    expect(again.message).toMatch(/^All 2 models failed\. openai\/other-model: skipped, API key rejected/);
    expect(again.message).toContain("freellmapi/auto: provider error");
  });

  it("moves on from a request the model rejected without pausing it (it may suit the next request)", async () => {
    let calls = 0;
    const openai = fakeProvider('openai', () => (++calls === 1 ? httpError(400, 'tools with reasoning not supported') : 'ok'));
    const free = fakeProvider('freellmapi', 'ok');
    const r = router([openai, free]);
    r.setFallbacks('*', [{ provider: 'freellmapi', model: 'auto' }]);

    expect((await r.complete(ask)).provider).toBe('freellmapi');
    expect((await r.complete(ask)).provider).toBe('openai');
  });

  it('skips providers that are not set up and models listed twice', async () => {
    const openai = fakeProvider('openai', httpError(500, 'down'));
    const groq = fakeProvider('groq', 'ok', { available: false });
    const free = fakeProvider('freellmapi', 'ok');
    const r = router([openai, groq, free]);
    r.setFallbacks('*', [{ provider: 'openai', model: 'main' }, { provider: 'groq', model: 'x' }, { provider: 'missing', model: 'y' }, { provider: 'freellmapi', model: '' }]);

    const response = await r.complete(ask);
    expect(response.model).toBe('freellmapi-default');
    expect(openai.requests).toHaveLength(1);
    expect(groq.requests).toHaveLength(0);
  });

  it('uses the fallbacks a request brings, and none when it brings an empty list', async () => {
    const openai = fakeProvider('openai', httpError(500, 'down'));
    const free = fakeProvider('freellmapi', 'ok');
    const r = router([openai, free]);
    r.setFallbacks('*', [{ provider: 'freellmapi', model: 'auto' }]);

    await expect(r.complete({ ...ask, fallbacks: [] })).rejects.toThrow('down');
    expect((await r.complete({ ...ask, model: 'm2', fallbacks: [{ provider: 'freellmapi', model: 'pinned' }] })).model).toBe('pinned');
  });

  it('streams from the next model when the first fails before sending anything', async () => {
    const r = router([fakeProvider('openai', httpError(503, 'overloaded')), fakeProvider('freellmapi', 'ok')]);
    r.setFallbacks('*', [{ provider: 'freellmapi', model: 'auto' }]);
    expect(await collect(r.stream(ask))).toBe('streamed from freellmapi');
  });

  it("doesn't switch models once a stream has sent text", async () => {
    const openai = fakeProvider('openai', 'ok', { streamFailsAfterFirstChunk: true });
    const free = fakeProvider('freellmapi', 'ok');
    const r = router([openai, free]);
    r.setFallbacks('*', [{ provider: 'freellmapi', model: 'auto' }]);

    const seen: string[] = [];
    await expect((async () => { for await (const c of r.stream(ask)) seen.push(c.content); })()).rejects.toThrow('broke mid-stream');
    expect(seen).toEqual(['streamed from openai']);
    expect(free.requests).toHaveLength(0);
  });

  it('reads the default chain from routing config and announces the switch', async () => {
    const bus = new EventBus();
    const events: Array<{ eventType: string; data: Record<string, unknown> }> = [];
    bus.subscribe('model.fallback', e => { events.push(e as never); });
    const r = new ModelRouter({
      routing: { default: { provider: 'openai', model: 'main' }, fallbacks: [{ provider: 'freellmapi', model: 'auto' }] },
      providers: [fakeProvider('openai', httpError(500, 'down')), fakeProvider('freellmapi', 'ok')],
      eventBus: bus,
    });

    expect((await r.complete(ask)).provider).toBe('freellmapi');
    expect(events[0]?.data).toMatchObject({ primaryProvider: 'openai', fallbackProvider: 'freellmapi', answeredBy: 'freellmapi/auto' });
  });
});

describe('free models behind a paid one', () => {
  it("don't get the paid model's reasoning settings; asking for free keeps them", async () => {
    const paid = fakeProvider('openai', httpError(429, 'no credit left'));
    const groq = fakeProvider('groq', 'ok');
    const r = router([paid, groq]);
    const withReasoning: CompletionRequest = { ...ask, reasoning: { effort: 'medium' } };

    await r.complete({ ...withReasoning, fallbacks: [{ provider: 'free', model: '' }] });
    expect(paid.requests[0].reasoning).toEqual({ effort: 'medium' });
    expect(groq.requests[0].reasoning).toBeUndefined();

    await r.complete({ ...withReasoning, provider: 'free', model: '' });
    expect(groq.requests[1].reasoning).toEqual({ effort: 'medium' });
  });
});

describe('ModelFallbackManager', () => {
  it('sends each candidate to its own provider', async () => {
    const openai = fakeProvider('openai', httpError(500, 'down'));
    const anthropic = fakeProvider('anthropic', 'ok');
    const r = router([openai, anthropic]);
    const manager = new ModelFallbackManager(new EventBus(), r);

    const result = await manager.complete(ask, { candidates: [{ provider: 'openai', model: 'gpt' }, { provider: 'anthropic', model: 'claude' }] });

    expect(anthropic.requests[0]).toMatchObject({ provider: 'anthropic', model: 'claude' });
    expect(JSON.stringify(result)).toContain('answer from anthropic/claude');
  });
});

describe('ModelFailoverError', () => {
  it('says how to get steady answers when only the keyless free models were tried', () => {
    const keyless = new ModelFailoverError([
      { provider: 'llm7', model: 'gemma4:31b', kind: 'quota', message: 'allowance reached' },
      { provider: 'aihorde', model: 'koboldcpp/gemma-4-E4B-it', kind: 'timeout', message: 'timed out' },
    ]);
    expect(keyless.message).toContain('add a free key to .env.local (GROQ_API_KEY or GEMINI_API_KEY)');
    const mixed = new ModelFailoverError([
      { provider: 'groq', model: 'llama', kind: 'rate_limit', message: 'slow down' },
      { provider: 'llm7', model: 'gemma4:31b', kind: 'quota', message: 'allowance reached' },
    ]);
    expect(mixed.message).not.toContain('add a free key');
  });
});
