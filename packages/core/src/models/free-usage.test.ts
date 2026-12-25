/**
 * Counting free-tier use: a free model whose allowance is used up is skipped until it starts
 * again, what providers' headers say is learned, and counts survive a restart.
 */

import { afterEach, describe, it, expect, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CompletionRequest, CompletionResponse, StreamChunk } from '@kernova/types';
import type { ModelProvider } from './provider.js';
import { ModelRouter } from './model-router.js';
import { CooldownTracker, ModelFailoverError } from './failover.js';
import { FREE_MODELS, type FreeModel } from './free-catalog.js';
import { FreeUsageTracker, SqliteFreeUsageStore, parseRateLimitHeaders, toResetAt } from './free-usage.js';
import { KeyPoolProvider } from './key-pool.js';
import { fetchWithRetry } from './http.js';

const T0 = Date.UTC(2026, 11, 25, 12, 0, 0);

function fakeProvider(id: string, options: { headers?: Record<string, string>; tokens?: number } = {}) {
  const requests: CompletionRequest[] = [];
  const provider: ModelProvider & { requests: CompletionRequest[] } = {
    id,
    name: id,
    requests,
    isAvailable: () => true,
    async complete(request) {
      requests.push(request);
      if (options.headers) {
        // Like a real provider: its HTTP response goes through fetchWithRetry
        await fetchWithRetry('https://provider.test/v1/chat/completions', { method: 'POST' });
      }
      return reply(id, request.model, options.tokens ?? 10);
    },
    async *stream(request): AsyncGenerator<StreamChunk> {
      requests.push(request);
      yield { content: `from ${id}`, done: false, provider: id, model: request.model };
      yield { content: '', done: true, provider: id, model: request.model, usage: { promptTokens: 5, completionTokens: 5, totalTokens: options.tokens ?? 10 } };
    },
  };
  return provider;
}

function reply(provider: string, model: string, tokens: number): CompletionResponse {
  return {
    content: `answer from ${provider}/${model}`, provider, model,
    usage: { promptTokens: tokens / 2, completionTokens: tokens / 2, totalTokens: tokens },
    metadata: { latencyMs: 1, finishReason: 'stop' },
  };
}

function freeRouter(providers: ModelProvider[], clock: { t: number }, tracker = new FreeUsageTracker({ now: () => clock.t })) {
  return new ModelRouter({
    routing: { default: { provider: 'free', model: '' } },
    providers,
    cooldowns: new CooldownTracker(() => clock.t),
    freeUsage: tracker,
  });
}

const hi: CompletionRequest = { model: '', messages: [{ role: 'user', content: 'hi' }] };
const model = (provider: string, id: string): FreeModel => FREE_MODELS.find(m => m.provider === provider && m.model === id)!;
const groq120 = model('groq', 'openai/gpt-oss-120b');
/** Three hours before T0, the same UTC day: counts there use up a day, not this minute */
const EARLIER = T0 - 3 * 3_600_000;

/** A tracker whose clock the test moves; `earlier` records at EARLIER, then comes back to T0 */
function trackerAt(clock: { t: number }) {
  const tracker = new FreeUsageTracker({ now: () => clock.t });
  const earlier = (fn: () => void) => {
    const now = clock.t;
    clock.t = EARLIER;
    fn();
    clock.t = now;
  };
  return { tracker, earlier };
}

describe('counting free use', () => {
  it('skips a model whose daily requests are used up, and the next one answers', async () => {
    const clock = { t: T0 };
    const { tracker, earlier } = trackerAt(clock);
    earlier(() => { for (let i = 0; i < 100; i++) tracker.recordRequest(groq120); });
    const groq = fakeProvider('groq');
    const response = await freeRouter([groq], clock, tracker).complete(hi);
    expect(response.model).not.toBe('openai/gpt-oss-120b');
    expect(groq.requests.every(r => r.model !== 'openai/gpt-oss-120b')).toBe(true);
    expect(response.metadata.fallbacks?.[0]).toMatchObject({ model: 'openai/gpt-oss-120b', reason: expect.stringContaining('100 requests a day') });
  });

  it('starts again the next day (UTC)', async () => {
    const clock = { t: T0 };
    const { tracker, earlier } = trackerAt(clock);
    earlier(() => { for (let i = 0; i < 100; i++) tracker.recordRequest(groq120); });
    expect(tracker.check(groq120)?.untilMs).toBe(Date.UTC(2026, 11, 26));
    clock.t = Date.UTC(2026, 11, 26, 0, 1);
    expect(tracker.check(groq120)).toBeUndefined();
  });

  it('a minute limit starts again the next minute', () => {
    const clock = { t: T0 };
    const tracker = new FreeUsageTracker({ now: () => clock.t });
    for (let i = 0; i < 10; i++) tracker.recordRequest(groq120);
    expect(tracker.check(groq120)?.reason).toMatch(/10 requests a minute/);
    clock.t += 60_000;
    expect(tracker.check(groq120)).toBeUndefined();
  });

  it('Gemini\'s day ends at midnight Pacific time', () => {
    const gemini = FREE_MODELS.find(m => m.provider === 'gemini')!;
    const tracker = new FreeUsageTracker({ now: () => T0 });
    const limited = { ...gemini, limits: { ...gemini.limits, requestsPerDay: 1 } };
    tracker.recordRequest(limited);
    // 12:00 UTC on 25 December is 04:00 Pacific; the day ends at 08:00 UTC on the 26th
    expect(tracker.check(limited)?.untilMs).toBe(Date.UTC(2026, 11, 26, 8, 0));
  });

  it('counts tokens and keeps a prompt from going over a daily token limit', () => {
    const { tracker, earlier } = trackerAt({ t: T0 });
    earlier(() => tracker.recordTokens(groq120, 199_000));
    expect(tracker.check(groq120, { promptTokens: 500 })).toBeUndefined();
    expect(tracker.check(groq120, { promptTokens: 5000 })?.reason).toMatch(/tokens a day/);
  });

  it('shared limits count every model of the provider', () => {
    const { tracker, earlier } = trackerAt({ t: T0 });
    const [a, b] = FREE_MODELS.filter(m => m.provider === 'openrouter');
    earlier(() => { for (let i = 0; i < 50; i++) tracker.recordRequest(a); });
    expect(tracker.check(b)?.reason).toMatch(/50 requests a day/);
  });

  it('each key has its own allowance', async () => {
    const clock = { t: T0 };
    const { tracker, earlier } = trackerAt(clock);
    earlier(() => { for (let i = 0; i < 100; i++) tracker.recordRequest(groq120); });
    expect(tracker.check(groq120, { keys: 2 })).toBeUndefined();
    const pool = new KeyPoolProvider([fakeProvider('groq'), fakeProvider('groq')]);
    const response = await freeRouter([pool], clock, tracker).complete(hi);
    expect(response.model).toBe('openai/gpt-oss-120b');
  });

  it('streams are counted, with their tokens', async () => {
    const clock = { t: T0 };
    const tracker = new FreeUsageTracker({ now: () => clock.t });
    for await (const _ of freeRouter([fakeProvider('groq', { tokens: 42 })], clock, tracker).stream(hi)) { /* read it all */ }
    expect(tracker.usage(groq120).day).toEqual({ requests: 1, tokens: 42 });
  });

  it('a lone free model is counted too, and says why when it is used up', async () => {
    const clock = { t: T0 };
    const { tracker, earlier } = trackerAt(clock);
    const cohere = model('cohere', 'command-a-03-2025');
    earlier(() => { for (let i = 0; i < 1000; i++) tracker.recordRequest(cohere); });
    const error = await freeRouter([fakeProvider('cohere')], clock, tracker).complete(hi).catch(e => e);
    expect(error).toBeInstanceOf(ModelFailoverError);
    expect(String(error.message)).toMatch(/1000 requests a month/);
  });

  it('paid models are never counted', async () => {
    const clock = { t: T0 };
    const tracker = new FreeUsageTracker({ now: () => clock.t });
    const r = new ModelRouter({ routing: { default: { provider: 'groq', model: 'openai/gpt-oss-120b' } }, providers: [fakeProvider('groq')], freeUsage: tracker });
    await r.complete(hi);
    expect(tracker.usage(groq120).day.requests).toBe(0);
  });
});

describe('what providers say', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads Groq/OpenAI, Cerebras and OpenRouter headers', () => {
    expect(parseRateLimitHeaders(new Headers({ 'x-ratelimit-remaining-requests': '0', 'x-ratelimit-reset-requests': '2m30s', 'x-ratelimit-remaining-tokens': '1500', 'x-ratelimit-reset-tokens': '7.5s' }), T0))
      .toEqual({ seenAt: T0, remainingRequests: 0, requestsResetAt: T0 + 150_000, remainingTokens: 1500, tokensResetAt: T0 + 7500 });
    expect(parseRateLimitHeaders(new Headers({ 'x-ratelimit-remaining-requests-day': '12', 'x-ratelimit-reset-requests-day': '3600.5' }), T0))
      .toMatchObject({ remainingRequests: 12, requestsResetAt: T0 + 3_600_500 });
    expect(parseRateLimitHeaders(new Headers({ 'X-RateLimit-Remaining': '3', 'X-RateLimit-Reset': String(T0 + 9000) }), T0))
      .toMatchObject({ remainingRequests: 3, requestsResetAt: T0 + 9000 });
    expect(parseRateLimitHeaders(new Headers({ 'content-type': 'application/json' }), T0)).toBeUndefined();
  });

  it('reads reset times', () => {
    expect(toResetAt('250ms', 0)).toBe(250);
    expect(toResetAt('1h2m3s', 0)).toBe(3_723_000);
    expect(toResetAt('soon', 0)).toBeUndefined();
  });

  it('learns from the response and skips the model until the reset it gave', async () => {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 200, headers: { 'x-ratelimit-remaining-requests': '0', 'x-ratelimit-reset-requests': '5m' } }));
    const clock = { t: T0 };
    const tracker = new FreeUsageTracker({ now: () => clock.t });
    const groq = fakeProvider('groq', { headers: {} });
    const r = freeRouter([groq], clock, tracker);
    expect((await r.complete(hi)).model).toBe('openai/gpt-oss-120b');
    expect((await r.complete(hi)).model).not.toBe('openai/gpt-oss-120b');
    clock.t += 5 * 60_000 + 1;
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 200 }));
    expect(tracker.check(groq120)).toBeUndefined();
  });
});

describe('counts survive a restart', () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

  it('a new tracker on the same kernova.db sees the counts and what was learned', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kernova-free-'));
    dirs.push(dir);
    const path = join(dir, 'kernova.db');
    const first = new FreeUsageTracker({ store: new SqliteFreeUsageStore(path), now: () => EARLIER });
    for (let i = 0; i < 100; i++) first.recordRequest(groq120);
    first.recordTokens(groq120, 1234);
    first.learn(groq120, new Headers({ 'x-ratelimit-remaining-tokens': '10', 'x-ratelimit-reset-tokens': '30s' }));
    first.close();

    const second = new FreeUsageTracker({ store: new SqliteFreeUsageStore(path), now: () => T0 });
    try {
      expect(second.usage(groq120).day).toEqual({ requests: 100, tokens: 1234 });
      expect(second.usage(groq120).learned).toMatchObject({ remainingTokens: 10 });
      expect(second.check(groq120)?.reason).toMatch(/100 requests a day/);
    } finally {
      second.close();
    }
  });
});
