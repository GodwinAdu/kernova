/**
 * Choosing among free models: scores from reliability, speed and strength with the headroom and
 * rate-limit guards, sticky threads, early recovery checks, and degraded mode.
 */

import { afterEach, describe, it, expect, vi } from 'vitest';
import type { CompletionRequest, CompletionResponse, StreamChunk } from '@kernova/types';
import type { ModelProvider } from './provider.js';
import { ModelRouter } from './model-router.js';
import { CooldownTracker } from './failover.js';
import { FREE_MODELS, type FreeModel } from './free-catalog.js';
import { FreeScorer, headroomFactor, sampleBeta } from './free-scoring.js';
import { FreeUsageTracker } from './free-usage.js';
import { EventBus } from '../events/event-bus.js';

const model = (provider: string, id: string): FreeModel => FREE_MODELS.find(m => m.provider === provider && m.model === id)!;
const strong = model('groq', 'openai/gpt-oss-120b');      // quality 2
const weak = model('groq', 'openai/gpt-oss-20b');         // quality 5
const cloudflare = model('cloudflare', '@cf/openai/gpt-oss-120b');
const trial = model('cerebras', 'qwen-3.8-27b');

describe('the score', () => {
  it('a model at 95% of its daily limit drops below a weaker one with room', () => {
    const scorer = new FreeScorer();
    const used = (m: FreeModel) => (m === strong ? 0.95 : 0.1);
    expect(scorer.order([strong, weak], { profile: 'tools', sample: false }).map(m => m.model)).toEqual([strong.model, weak.model]);
    expect(scorer.order([strong, weak], { profile: 'tools', usedFraction: used, sample: false }).map(m => m.model)).toEqual([weak.model, strong.model]);
    // smart weighs strength most, so it holds on longer, but not to the end
    expect(scorer.order([strong, weak], { profile: 'smart', usedFraction: m => (m === strong ? 0.995 : 0.1), sample: false })[0]).toBe(weak);
  });

  it('headroom is 1 until 20% is left, then falls to 0.1', () => {
    expect(headroomFactor(null)).toBe(1);
    expect(headroomFactor(0.75)).toBe(1);
    expect(headroomFactor(0.9)).toBeCloseTo(0.55);
    expect(headroomFactor(1)).toBeCloseTo(0.1);
  });

  it('failures lower a model, and wear off with time', () => {
    const clock = { t: 0 };
    const scorer = new FreeScorer({ now: () => clock.t });
    for (let i = 0; i < 12; i++) scorer.failed(strong, 'server');
    expect(scorer.order([strong, weak], { profile: 'tools', sample: false })[0]).toBe(weak);
    clock.t += 4 * 60 * 60_000;
    expect(scorer.order([strong, weak], { profile: 'tools', sample: false })[0]).toBe(strong);
  });

  it('rate limits cut the score for a while', () => {
    const clock = { t: 0 };
    const scorer = new FreeScorer({ now: () => clock.t });
    const before = scorer.parts([strong], { sample: false })[0];
    scorer.failed(strong, 'rate_limit');
    scorer.failed(strong, 'rate_limit');
    const during = scorer.parts([strong], { sample: false })[0];
    expect(during.rateLimit).toBeCloseTo(1 - 0.4 * 0.6);
    clock.t += 10 * 60_000;
    expect(scorer.parts([strong], { sample: false })[0].rateLimit).toBe(1);
    expect(during.score).toBeLessThan(before.score);
  });

  it('rejected requests say nothing about the model', () => {
    const scorer = new FreeScorer();
    scorer.failed(strong, 'request');
    expect(scorer.parts([strong], { sample: false })[0].reliability).toBeCloseTo(0.8);
  });

  it('measured speed replaces the speed rank', () => {
    const scorer = new FreeScorer();
    scorer.succeeded(weak, { latencyMs: 1000, completionTokens: 600 });
    expect(scorer.parts([weak], { sample: false })[0].speed).toBeGreaterThan(0.99);
  });

  it('lasting free tiers come before trials', () => {
    const scorer = new FreeScorer();
    for (let i = 0; i < 20; i++) scorer.failed(strong, 'server');
    expect(scorer.order([trial, strong], { sample: false })[0]).toBe(strong);
  });

  it('exploring lets a weaker model win sometimes, but the strong one mostly', () => {
    let seed = 7;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const scorer = new FreeScorer();
    let strongFirst = 0;
    for (let i = 0; i < 200; i++) if (scorer.order([strong, weak], { profile: 'smart', random })[0] === strong) strongFirst++;
    expect(strongFirst).toBeGreaterThan(150);
  });

  it('samples Beta values in [0, 1] around their mean', () => {
    let total = 0;
    for (let i = 0; i < 2000; i++) {
      const x = sampleBeta(4, 1);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1);
      total += x;
    }
    expect(total / 2000).toBeCloseTo(0.8, 1);
  });
});

describe('degraded mode', () => {
  it('starts when most calls fail across providers, and puts providers still answering first', () => {
    const clock = { t: 0 };
    const scorer = new FreeScorer({ now: () => clock.t });
    scorer.succeeded(cloudflare);
    for (let i = 0; i < 4; i++) scorer.failed(strong, 'server');
    expect(scorer.degraded()).toBe(false);
    scorer.failed(model('gemini', 'gemini-3.5-flash-lite'), 'timeout');
    scorer.failed(weak, 'network');
    expect(scorer.degraded()).toBe(true);
    // No exploring: the same order whatever the random numbers
    const orders = [0.1, 0.5, 0.9].map(r => scorer.order([strong, weak, cloudflare], { random: () => r }).map(m => m.provider));
    expect(orders.every(o => o[0] === 'cloudflare')).toBe(true);
    expect(new Set(orders.map(o => o.join())).size).toBe(1);
    clock.t += 3 * 60_000;
    expect(scorer.degraded()).toBe(false);
  });
});

// ─── In the router ───────────────────────────────────────────────────────────

function fakeProvider(id: string, fail?: (request: CompletionRequest) => Error | undefined) {
  const calls: CompletionRequest[] = [];
  const provider: ModelProvider & { calls: CompletionRequest[] } = {
    id, name: id, calls,
    isAvailable: () => true,
    async complete(request) {
      calls.push(request);
      const error = fail?.(request);
      if (error) throw error;
      return reply(id, request.model);
    },
    async *stream(request): AsyncGenerator<StreamChunk> {
      calls.push(request);
      const error = fail?.(request);
      if (error) throw error;
      yield { content: 'ok', done: false, provider: id, model: request.model };
      yield { content: '', done: true, provider: id, model: request.model, usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } };
    },
  };
  return provider;
}

function reply(provider: string, model: string): CompletionResponse {
  return { content: `from ${provider}/${model}`, provider, model, usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }, metadata: { latencyMs: 5, finishReason: 'stop' } };
}

const hi: CompletionRequest = { model: '', messages: [{ role: 'user', content: 'hi' }] };

describe('sticky threads', () => {
  it('a thread keeps its model across five turns, while exploring moves other requests around', async () => {
    const providers = [fakeProvider('groq'), fakeProvider('cloudflare'), fakeProvider('gemini')];
    const r = new ModelRouter({ routing: { default: { provider: 'free', model: '' } }, providers, freeUsage: new FreeUsageTracker(), recoveryChecks: false });
    const first = await r.inThread('thread-1', () => r.complete(hi));
    for (let turn = 0; turn < 4; turn++) {
      const next = await r.inThread('thread-1', () => r.complete(hi));
      expect(`${next.provider}/${next.model}`).toBe(`${first.provider}/${first.model}`);
    }
    // The thread can also come in the request's metadata
    const viaMetadata = await r.complete({ ...hi, metadata: { threadId: 'thread-1' } });
    expect(`${viaMetadata.provider}/${viaMetadata.model}`).toBe(`${first.provider}/${first.model}`);
  });

  it('a thread moves on when its model is paused', async () => {
    let groqDown = false;
    const groq = fakeProvider('groq', () => (groqDown ? Object.assign(new Error('API error (500)'), { status: 500 }) : undefined));
    const r = new ModelRouter({ routing: { default: { provider: 'free', model: 'fast' } }, providers: [groq, fakeProvider('cloudflare')], explore: false, recoveryChecks: false });
    expect((await r.inThread('t', () => r.complete(hi))).provider).toBe('groq');
    groqDown = true;
    expect((await r.inThread('t', () => r.complete(hi))).provider).toBe('cloudflare');
    groqDown = false;
    // Groq is paused (a server error pauses the provider), so the thread stays where it went
    expect((await r.inThread('t', () => r.complete(hi))).provider).toBe('cloudflare');
  });

  it('streams keep the thread on its model too', async () => {
    const r = new ModelRouter({ routing: { default: { provider: 'free', model: '' } }, providers: [fakeProvider('groq'), fakeProvider('cloudflare')], recoveryChecks: false });
    const seen = new Set<string>();
    for (let turn = 0; turn < 5; turn++) {
      // The stream is read inside the thread's scope, as the kernel does for an intent
      await r.inThread('s', async () => {
        for await (const chunk of r.stream(hi)) if (chunk.done) seen.add(`${chunk.provider}/${chunk.model}`);
      });
    }
    expect(seen.size).toBe(1);
  });
});

describe('early recovery checks', () => {
  afterEach(() => vi.useRealTimers());

  it('a model paused by rate limits is checked with a one-token call and comes back when it answers', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 25, 12) });
    let limited = true;
    const groq = fakeProvider('groq', () => (limited ? Object.assign(new Error('API error (429)'), { status: 429, retryAfterMs: 10 * 60_000 }) : undefined));
    const eventBus = new EventBus({ persistent: false });
    const recovered: unknown[] = [];
    eventBus.subscribe('model.recovered', event => { recovered.push(event.data); });
    const cooldowns = new CooldownTracker();
    const r = new ModelRouter({ routing: { default: { provider: 'free', model: 'fast' } }, providers: [groq, fakeProvider('cloudflare')], cooldowns, eventBus, explore: false });

    expect((await r.complete(hi)).provider).toBe('cloudflare');
    const pausedModels = groq.calls.map(c => c.model);
    expect(pausedModels.length).toBeGreaterThan(0);
    expect(cooldowns.pauseFor({ provider: 'groq', model: pausedModels[0] })).toBeDefined();

    limited = false;
    await vi.advanceTimersByTimeAsync(30_000);
    const probe = groq.calls.find(c => c.maxTokens === 1);
    expect(probe).toBeDefined();
    expect(cooldowns.pauseFor({ provider: 'groq', model: probe!.model })).toBeUndefined();
    expect(recovered.length).toBeGreaterThan(0);
    r.close();
  });

  it('no checks for short pauses, or when turned off', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 25, 12) });
    const groq = fakeProvider('groq', () => Object.assign(new Error('API error (429)'), { status: 429, retryAfterMs: 10 * 60_000 }));
    const r = new ModelRouter({ routing: { default: { provider: 'free', model: 'fast' } }, providers: [groq, fakeProvider('cloudflare')], explore: false, recoveryChecks: false });
    await r.complete(hi);
    const before = groq.calls.length;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(groq.calls.length).toBe(before);
  });
});
