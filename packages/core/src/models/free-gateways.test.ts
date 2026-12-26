/**
 * Unofficial gateways, F5 batch 3: ElectronHub resells other providers' models, so `free` uses it
 * only when the app names it (KERNOVA_FREE_ALLOW), while developing too.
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
const kernel = (environment: 'development' | 'production') => new KernovaKernel({ environment, ephemeral: true });
const notice = (k: KernovaKernel) => (k as unknown as { freeNotice?: string }).freeNotice;

describe('ElectronHub, an unofficial gateway', () => {
  it('is marked unofficial, and never suggested as a key to get', async () => {
    expect(FREE_PROVIDERS.electronhub.unofficial).toBe(true);
    expect(FREE_MODELS.filter(m => m.provider === 'electronhub').every(m => m.model.endsWith(':free'))).toBe(true);
    const error = await kernel('production').models.complete(ask).catch((e: Error) => e);
    expect(error).toBeInstanceOf(NoFreeModelError);
    expect((error as Error).message).not.toMatch(/ELECTRONHUB/);
  });

  it('with its key but not named, `free` doesn\'t use it, even while developing', async () => {
    vi.stubEnv('ELECTRONHUB_API_KEY', 'eh-key');
    vi.stubEnv('KERNOVA_FREE_ALLOW', 'aihorde');
    const k = kernel('development');
    const answer = await k.models.complete(ask);
    expect(answer.provider).not.toBe('electronhub');
    expect(urls().some(u => u.includes('electronhub'))).toBe(false);
    expect(notice(k) ?? '').not.toMatch(/unofficial/);
    await expect(kernel('production').models.complete(ask)).resolves.toMatchObject({ provider: 'aihorde' });
  });

  it('named in KERNOVA_FREE_ALLOW, it answers in production too, with a warning at start', async () => {
    vi.stubEnv('ELECTRONHUB_API_KEY', 'eh-key');
    vi.stubEnv('KERNOVA_FREE_ALLOW', 'electronhub');
    const k = kernel('production');
    const answer = await k.models.complete(ask);
    expect(answer.provider).toBe('electronhub');
    expect(urls()[0]).toBe('https://api.electronhub.ai/v1/chat/completions');
    expect(notice(k)).toMatch(/unofficial gateways: ElectronHub \(unofficial\).*see every prompt/);
  });
});
