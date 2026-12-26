/**
 * Official free tiers, F5 batch 2: Z.ai's free Flash models, and SambaNova's free tier, which its
 * docs say is not for production, so `free` leaves it out in production unless the app names it.
 */

import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { KernovaKernel } from '../kernel.js';
import { PROVIDER_CATALOG } from './adapter-registry.js';
import { FREE_MODELS, FREE_PROVIDERS, NoFreeModelError } from './free-catalog.js';

const chatAnswer = (model: string) => new Response(JSON.stringify({
  id: 'x', object: 'chat.completion', created: 1, model,
  choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
}), { headers: { 'content-type': 'application/json' } });
const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => chatAnswer(JSON.parse(String(init?.body)).model));

beforeEach(() => {
  for (const entry of Object.values(PROVIDER_CATALOG)) {
    if (entry.apiKeyEnv) {
      vi.stubEnv(entry.apiKeyEnv, '');
      vi.stubEnv(`${entry.apiKeyEnv}S`, '');
    }
  }
  for (const name of ['KERNOVA_FALLBACKS', 'KERNOVA_FREE_ALLOW', 'GOOGLE_GENAI_USE_VERTEXAI', 'AZURE_OPENAI_ENDPOINT', 'OLLAMA_HOST']) vi.stubEnv(name, '');
  vi.stubEnv('KERNOVA_MODEL', 'free');
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const ask = { model: '', messages: [{ role: 'user' as const, content: 'hi' }] };
const urls = () => fetchMock.mock.calls.map(([url]) => String(url));
const production = () => new KernovaKernel({ environment: 'production', ephemeral: true });

describe('Z.ai and SambaNova', () => {
  it('are listed with their sources; SambaNova is restricted, Z.ai is not', () => {
    expect(FREE_PROVIDERS.zai.restricted).toBeUndefined();
    expect(FREE_PROVIDERS.sambanova.restricted).toBe(true);
    expect(FREE_MODELS.filter(m => m.provider === 'zai').map(m => m.model).sort()).toEqual(['glm-4.5-flash', 'glm-4.6v-flash', 'glm-4.7-flash']);
    expect(FREE_MODELS.find(m => m.model === 'glm-4.6v-flash')?.vision).toBe(true);
    expect(FREE_MODELS.filter(m => m.provider === 'sambanova').every(m => m.limits.requestsPerDay === 20 && m.limitsChecked)).toBe(true);
    expect(FREE_MODELS.filter(m => m.provider === 'zai').every(m => !m.limitsChecked)).toBe(true);
  });

  it('Z.ai answers `free` in production, at its own address', async () => {
    vi.stubEnv('ZAI_API_KEY', 'zai-key');
    const answer = await production().models.complete(ask);
    expect(answer.provider).toBe('zai');
    expect(urls()[0]).toBe('https://api.z.ai/api/paas/v4/chat/completions');
    expect(answer.model).toBe('glm-4.7-flash');
  });

  it('SambaNova alone: not used by `free` in production unless named, then with a notice', async () => {
    vi.stubEnv('SAMBANOVA_API_KEY', 'sn-key');
    await expect(production().models.complete(ask)).rejects.toBeInstanceOf(NoFreeModelError);
    expect(fetchMock).not.toHaveBeenCalled();
    vi.stubEnv('KERNOVA_FREE_ALLOW', 'sambanova');
    const k = production();
    expect((await k.models.complete(ask)).provider).toBe('sambanova');
    expect(urls()[0]).toBe('https://api.sambanova.ai/v1/chat/completions');
    const notice = (k as unknown as { freeNotice?: string }).freeNotice;
    expect(notice).toMatch(/SambaNova in production \(KERNOVA_FREE_ALLOW\)/);
    expect(notice).not.toMatch(/AI Horde/);
  });

  it('while developing, SambaNova is used like any free tier', async () => {
    vi.stubEnv('SAMBANOVA_API_KEY', 'sn-key');
    const k = new KernovaKernel({ environment: 'development', ephemeral: true });
    expect((await k.models.complete(ask)).provider).toBe('sambanova');
  });
});
