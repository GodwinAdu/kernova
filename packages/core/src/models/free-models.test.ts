/**
 * Free models: `free` builds a chain from the keys the app has, sends each request only to models
 * that can take it, falls back when a free tier runs out, and several keys of one provider take
 * turns.
 */

import { afterEach, describe, it, expect } from 'vitest';
import type { CompletionRequest, CompletionResponse, StreamChunk } from '@kernova/types';
import type { ModelProvider } from './provider.js';
import { ModelRouter } from './model-router.js';
import { CooldownTracker } from './failover.js';
import { FREE_MODELS, FREE_PROVIDERS, freeChain, needsOf, NoFreeModelError, parseFreeProfile } from './free-catalog.js';
import { KeyPoolProvider, parseKeys } from './key-pool.js';
import { createProvider } from './presets.js';
import { detectProvidersFromCatalog } from './adapter-registry.js';
import { modelFromEnv } from '../kernel.js';

function fakeProvider(id: string, fail?: (request: CompletionRequest) => Error | undefined) {
  const requests: CompletionRequest[] = [];
  const provider: ModelProvider & { requests: CompletionRequest[] } = {
    id,
    name: id,
    defaultModel: `${id}-default`,
    requests,
    isAvailable: () => true,
    async complete(request) {
      requests.push(request);
      const error = fail?.(request);
      if (error) throw error;
      return reply(id, request.model);
    },
    async *stream(request): AsyncGenerator<StreamChunk> {
      requests.push(request);
      const error = fail?.(request);
      if (error) throw error;
      yield { content: `from ${id}`, done: false, provider: id, model: request.model };
      yield { content: '', done: true, provider: id, model: request.model };
    },
  };
  return provider;
}

function reply(provider: string, model: string): CompletionResponse {
  return {
    content: `answer from ${provider}/${model}`, provider, model,
    usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    metadata: { latencyMs: 1, finishReason: 'stop' },
  };
}

function httpError(status: number) {
  return Object.assign(new Error(`API error (${status})`), { status });
}

function freeRouter(providers: ModelProvider[], model = '') {
  return new ModelRouter({
    routing: { default: { provider: 'free', model } },
    providers,
    cooldowns: new CooldownTracker(() => 1_000_000),
  });
}

const hi: CompletionRequest = { model: '', messages: [{ role: 'user', content: 'hi' }] };
const withTools: CompletionRequest = {
  ...hi,
  tools: [{ name: 'lookup', description: 'Looks a thing up', parameters: { type: 'object', properties: {} } }],
};
const withImage: CompletionRequest = {
  model: '',
  messages: [{ role: 'user', content: 'what is this?', parts: [{ type: 'image', url: 'data:image/png;base64,AAAA' }] }],
};

describe('free model list', () => {
  it('records when and where each limit was checked', () => {
    for (const m of FREE_MODELS) {
      expect(m.checkedOn, `${m.provider}/${m.model}`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(m.source, `${m.provider}/${m.model}`).toMatch(/^https:\/\//);
      expect(FREE_PROVIDERS[m.provider], `${m.provider} has sign-up info`).toBeDefined();
    }
  });

  it('every free provider is in the provider catalog', () => {
    for (const id of Object.keys(FREE_PROVIDERS)) expect(() => createProvider(id)).not.toThrow();
  });

  it('reads profiles', () => {
    expect(parseFreeProfile('')).toBe('smart');
    expect(parseFreeProfile('free')).toBe('smart');
    expect(parseFreeProfile('fast')).toBe('fast');
    expect(parseFreeProfile('tools')).toBe('tools');
    expect(parseFreeProfile('gpt-5')).toBeUndefined();
  });

  it('puts lasting free tiers before trials, keyless models last, and spreads out providers', () => {
    const chain = freeChain();
    const order = { free: 0, trial: 1, keyless: 2 };
    for (let i = 1; i < chain.length; i++) expect(order[chain[i].tier]).toBeGreaterThanOrEqual(order[chain[i - 1].tier]);
    expect(chain.at(-1)!.tier).toBe('keyless');
    expect(chain[0].tier).toBe('free');
    expect(chain[0].provider).not.toBe(chain[1].provider);
  });

  it('fast puts the fastest models first', () => {
    const chain = freeChain({ profile: 'fast' });
    expect(chain[0].speedRank).toBe(1);
  });

  it('tools and images only go to models that can take them', () => {
    expect(freeChain({ profile: 'tools' }).every(m => m.tools)).toBe(true);
    expect(freeChain({ needs: { vision: true } }).every(m => m.vision)).toBe(true);
    expect(freeChain({ needs: { promptTokens: 500_000 } }).every(m => m.contextTokens >= 500_000)).toBe(true);
  });

  it('works out what a request needs', () => {
    expect(needsOf(hi)).toMatchObject({ tools: false, vision: false });
    expect(needsOf(withTools).tools).toBe(true);
    expect(needsOf(withImage).vision).toBe(true);
    expect(needsOf({ messages: [{ role: 'user', content: 'x'.repeat(4000) }] }).promptTokens).toBe(1000);
  });
});

describe('model: free', () => {
  it('answers with only Groq and Cerebras keys', async () => {
    const groq = fakeProvider('groq');
    const cerebras = fakeProvider('cerebras');
    const response = await freeRouter([groq, cerebras]).complete(hi);
    expect(response.provider).toBe('groq');
    expect(FREE_MODELS.some(m => m.provider === 'groq' && m.model === response.model)).toBe(true);
  });

  it('falls back when a free tier runs out', async () => {
    const groq = fakeProvider('groq', () => httpError(429));
    const cloudflare = fakeProvider('cloudflare');
    const response = await freeRouter([groq, cloudflare]).complete(hi);
    expect(response.provider).toBe('cloudflare');
  });

  it('never sends a tool request to a model without tools', async () => {
    const groq = fakeProvider('groq', () => httpError(503));
    const openrouter = fakeProvider('openrouter');
    const cohere = fakeProvider('cohere');
    const r = freeRouter([groq, openrouter, cohere]);
    const response = await r.complete(withTools);
    expect(openrouter.requests).toHaveLength(0);
    expect(response.provider).toBe('cohere');
    const tooled = new Set(FREE_MODELS.filter(m => m.tools).map(m => m.model));
    for (const request of groq.requests) expect(tooled.has(request.model)).toBe(true);
  });

  it('sends images only to models that can see', async () => {
    const groq = fakeProvider('groq');
    const gemini = fakeProvider('gemini');
    const response = await freeRouter([groq, gemini]).complete(withImage);
    expect(groq.requests).toHaveLength(0);
    expect(response.provider).toBe('gemini');
  });

  it('streams through the chain', async () => {
    const groq = fakeProvider('groq', () => httpError(429));
    const gemini = fakeProvider('gemini');
    let text = '';
    for await (const chunk of freeRouter([groq, gemini], 'fast').stream(hi)) text += chunk.content;
    expect(text).toBe('from gemini');
  });

  it('says which keys to get when none is set', async () => {
    const openai = fakeProvider('openai');
    await expect(freeRouter([openai]).complete(hi)).rejects.toThrow(NoFreeModelError);
    await expect(freeRouter([openai]).complete(hi)).rejects.toThrow(/GROQ_API_KEY/);
  });

  it('says why when no free model can take the request', async () => {
    const openrouter = fakeProvider('openrouter');
    await expect(freeRouter([openrouter]).complete(withTools)).rejects.toThrow(/tool calls/);
  });

  it('rejects an unknown profile', async () => {
    await expect(freeRouter([fakeProvider('groq')], 'turbo').complete(hi)).rejects.toThrow(/free:fast/);
  });

  it('can back up a paid model', async () => {
    const openai = fakeProvider('openai', () => httpError(402));
    const groq = fakeProvider('groq');
    const r = new ModelRouter({ routing: { default: { provider: 'openai', model: 'gpt-x' } }, providers: [openai, groq] });
    r.setFallbacks({ provider: 'openai', model: 'gpt-x' }, [{ provider: 'free', model: '' }]);
    expect((await r.complete(hi)).provider).toBe('groq');
  });
});

describe('KERNOVA_MODEL', () => {
  it('reads free, profiles, and provider:model', () => {
    expect(modelFromEnv('free')).toEqual({ default: { provider: 'free', model: '' } });
    expect(modelFromEnv('free:fast')).toEqual({ default: { provider: 'free', model: 'fast' } });
    expect(modelFromEnv('groq:openai/gpt-oss-120b')).toEqual({ default: { provider: 'groq', model: 'openai/gpt-oss-120b' } });
    expect(modelFromEnv('google')).toEqual({ default: { provider: 'gemini', model: '' } });
    expect(modelFromEnv(' ')).toBeUndefined();
  });
});

describe('several keys per provider', () => {
  const saved = { ...process.env };
  afterEach(() => {
    for (const key of ['GROQ_API_KEY', 'GROQ_API_KEYS', 'CLOUDFLARE_AI_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it('reads a comma-separated list', () => {
    expect(parseKeys(' a, b ,,a ')).toEqual(['a', 'b']);
    expect(parseKeys(undefined)).toEqual([]);
  });

  it('GROQ_API_KEYS makes a pool that is detected', () => {
    delete process.env.GROQ_API_KEY;
    process.env.GROQ_API_KEYS = 'gsk_one,gsk_two';
    const groq = detectProvidersFromCatalog().find(p => p.id === 'groq');
    expect(groq).toBeInstanceOf(KeyPoolProvider);
    expect((groq as KeyPoolProvider).size).toBe(2);
  });

  it('Cloudflare needs its account ID, and fills it into the URL', () => {
    process.env.CLOUDFLARE_AI_API_TOKEN = 'cf_token';
    delete process.env.CLOUDFLARE_ACCOUNT_ID;
    expect(detectProvidersFromCatalog().some(p => p.id === 'cloudflare')).toBe(false);
    process.env.CLOUDFLARE_ACCOUNT_ID = 'acct123';
    const cloudflare = detectProvidersFromCatalog().find(p => p.id === 'cloudflare') as unknown as { baseUrl?: string; config?: { baseUrl?: string } };
    expect(cloudflare).toBeDefined();
    expect(JSON.stringify(cloudflare)).toContain('/accounts/acct123/ai/v1');
  });

  it('takes turns, and moves on from a rate-limited key', async () => {
    let now = 0;
    const a = fakeProvider('groq', () => httpError(429));
    const b = fakeProvider('groq');
    const pool = new KeyPoolProvider([a, b], () => now);
    expect((await pool.complete(hi)).provider).toBe('groq');
    expect(a.requests).toHaveLength(1);
    expect(b.requests).toHaveLength(1);
    // Key a rests: the next request starts at a's turn but goes to b first
    await pool.complete(hi);
    expect(a.requests).toHaveLength(1);
    expect(b.requests).toHaveLength(2);
    now += 60_000;
    await pool.complete(hi).catch(() => undefined);
    expect(a.requests).toHaveLength(2);
  });

  it('passes on errors that are not the key\'s', async () => {
    const a = fakeProvider('groq', () => httpError(400));
    const b = fakeProvider('groq');
    await expect(new KeyPoolProvider([a, b]).complete(hi)).rejects.toThrow(/400/);
    expect(b.requests).toHaveLength(0);
  });
});
