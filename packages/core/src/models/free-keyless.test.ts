/**
 * Keyless free models (F5 batch 1): LLM7 and AI Horde answer apps that have no key at all while
 * developing. In production they are off unless the app names them (KERNOVA_FREE_ALLOW).
 */

import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { KernovaKernel } from '../kernel.js';
import { AI_HORDE_ANONYMOUS_KEY, createKeylessProviders, PROVIDER_CATALOG } from './adapter-registry.js';
import { FREE_MODELS, FREE_PROVIDERS, freeChain, NoFreeModelError } from './free-catalog.js';

const chatAnswer = (model: string) => new Response(JSON.stringify({
  id: 'x', object: 'chat.completion', created: 1, model,
  choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
}), { headers: { 'content-type': 'application/json' } });

const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => chatAnswer(JSON.parse(String(init?.body)).model));

beforeEach(() => {
  // No key of any provider, whatever this machine has set
  for (const entry of Object.values(PROVIDER_CATALOG)) {
    if (entry.apiKeyEnv) {
      vi.stubEnv(entry.apiKeyEnv, '');
      vi.stubEnv(`${entry.apiKeyEnv}S`, '');
    }
  }
  for (const name of ['KERNOVA_MODEL', 'KERNOVA_FALLBACKS', 'KERNOVA_FREE_ALLOW', 'GOOGLE_GENAI_USE_VERTEXAI', 'AZURE_OPENAI_ENDPOINT', 'OLLAMA_HOST']) vi.stubEnv(name, '');
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const ask = { model: '', messages: [{ role: 'user' as const, content: 'hi' }] };
const sentTo = () => fetchMock.mock.calls.map(([url, init]) => ({ url: String(url), body: JSON.parse(String(init?.body)), headers: (init?.headers ?? {}) as Record<string, string> }));

describe('the keyless providers', () => {
  it('are keyless and restricted, and their models come last', () => {
    for (const id of ['llm7', 'aihorde']) expect(FREE_PROVIDERS[id]).toMatchObject({ keyless: true, restricted: true });
    expect(FREE_MODELS.filter(m => m.tier === 'keyless').every(m => ['llm7', 'aihorde'].includes(m.provider))).toBe(true);
    const chain = freeChain();
    const firstKeyless = chain.findIndex(m => m.tier === 'keyless');
    expect(firstKeyless).toBeGreaterThan(0);
    expect(chain.slice(firstKeyless).every(m => m.tier === 'keyless')).toBe(true);
  });

  it('LLM7 sends no key; AI Horde sends its anonymous key and at least 16 tokens', async () => {
    const [llm7, horde] = createKeylessProviders(['llm7', 'aihorde']);
    expect(llm7.isAvailable() && horde.isAvailable()).toBe(true);
    await llm7.complete({ ...ask, model: 'gpt-oss:20b' });
    await horde.complete({ ...ask, model: 'koboldcpp/gemma-4-E4B-it', maxTokens: 1 });
    const [a, b] = sentTo();
    expect(a.url).toBe('https://api.llm7.io/v1/chat/completions');
    expect(Object.keys(a.headers).map(k => k.toLowerCase())).not.toContain('authorization');
    expect(b.url).toBe('https://oai.aihorde.net/v1/chat/completions');
    expect(b.headers.Authorization).toBe(`Bearer ${AI_HORDE_ANONYMOUS_KEY}`);
    expect(b.body.max_tokens).toBe(16);
  });
});

describe('an app with no keys', () => {
  const kernel = (environment: 'development' | 'production') => new KernovaKernel({ environment, ephemeral: true });

  it('while developing: free is the default and answers from a keyless model, with a notice', async () => {
    const k = kernel('development');
    const answer = await k.models.complete(ask);
    expect(['llm7', 'aihorde']).toContain(answer.provider);
    expect(sentTo()[0].url).toMatch(/llm7|aihorde/);
    expect((k as unknown as { freeNotice?: string }).freeNotice).toMatch(/No AI keys set: using keyless free models/);
  });

  it('in production: no keyless model, and the error says which free key to get', async () => {
    const k = kernel('production');
    const error = await k.models.complete(ask).catch((e: Error) => e);
    expect(error).toBeInstanceOf(NoFreeModelError);
    expect((error as Error).message).toContain('GROQ_API_KEY');
    expect((error as Error).message).not.toMatch(/LLM7|AI_HORDE/);
    expect(fetchMock).not.toHaveBeenCalled();
    expect((k as unknown as { freeNotice?: string }).freeNotice).toBeUndefined();
  });

  it('in production with KERNOVA_FREE_ALLOW=aihorde: only AI Horde, with a notice about it', async () => {
    vi.stubEnv('KERNOVA_FREE_ALLOW', 'aihorde');
    const k = kernel('production');
    const answer = await k.models.complete(ask);
    expect(answer.provider).toBe('aihorde');
    expect(sentTo().every(r => r.url.startsWith('https://oai.aihorde.net/'))).toBe(true);
    expect((k as unknown as { freeNotice?: string }).freeNotice).toMatch(/AI Horde in production \(KERNOVA_FREE_ALLOW\).*strangers may read prompts/);
  });

  it('with an LLM7 key, `free` still leaves LLM7 out in production unless named (naming LLM7 itself is the app\'s choice)', async () => {
    vi.stubEnv('LLM7_API_KEY', 'token-1');
    vi.stubEnv('KERNOVA_MODEL', 'free');
    await expect(kernel('production').models.complete(ask)).rejects.toBeInstanceOf(NoFreeModelError);
    expect(fetchMock).not.toHaveBeenCalled();
    vi.stubEnv('KERNOVA_MODEL', 'llm7:gpt-oss:20b');
    expect((await kernel('production').models.complete(ask)).provider).toBe('llm7');
  });
});
