/**
 * The hosted free model list: only a list signed with Kernova's key is used, only when it is
 * newer, the last good one is kept on disk, and a failed fetch keeps the list in use.
 */

import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CompletionRequest, CompletionResponse, StreamChunk } from '@kernova/types';
import type { ModelProvider } from './provider.js';
import { ModelRouter } from './model-router.js';
import { CooldownTracker } from './failover.js';
import { FREE_MODELS, type FreeModel } from './free-catalog.js';
import {
  BUILT_IN_ISSUED_AT, FREE_LIST_KEYS, FreeListError, FreeModelList, openFreeList, signFreeList,
  type SignedFreeList,
} from './free-list.js';

const pair = generateKeyPairSync('ed25519');
const PRIVATE = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const KEYS = { test: pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
const other = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const NEW_MODEL: FreeModel = {
  provider: 'groq', model: 'new/model-9', name: 'New Model 9 (Groq)',
  qualityRank: 1, speedRank: 1, contextTokens: 200_000, tools: true, vision: false, tier: 'free',
  limits: { requestsPerMinute: 30, requestsPerDay: 1_000, reset: 'daily-utc' },
  checkedOn: '2027-01-02', source: 'https://console.groq.com/docs/rate-limits', limitsChecked: true,
};

function signed(models: unknown[] = [NEW_MODEL], issuedAt = '2027-01-02T00:00:00.000Z', format = 1, key = PRIVATE): SignedFreeList {
  return signFreeList({ format, issuedAt, models: models as FreeModel[] }, key, 'test');
}

const NOW = Date.parse('2027-01-02T12:00:00.000Z');

describe('openFreeList', () => {
  it('reads a list signed with a known key', () => {
    const opened = openFreeList(signed(), KEYS);
    expect(opened.models).toEqual([NEW_MODEL]);
    expect(opened.issuedAt).toBe('2027-01-02T00:00:00.000Z');
  });

  it('refuses a changed payload, a changed signature, another key and an unknown key id', () => {
    const file = signed();
    const payload = JSON.parse(Buffer.from(file.payload, 'base64').toString());
    payload.models[0].limits.requestsPerDay = 999_999;
    const changed = { ...file, payload: Buffer.from(JSON.stringify(payload)).toString('base64') };
    expect(() => openFreeList(changed, KEYS)).toThrow(/bad signature/);
    const sig = Buffer.from(file.signature, 'base64');
    sig[0] ^= 1;
    expect(() => openFreeList({ ...file, signature: sig.toString('base64') }, KEYS)).toThrow(/bad signature/);
    expect(() => openFreeList(signed(undefined, undefined, 1, other), KEYS)).toThrow(/bad signature/);
    expect(() => openFreeList({ ...file, keyId: 'nope' }, KEYS)).toThrow(/unknown key/);
    expect(() => openFreeList({ ...file, keyId: '__proto__' }, KEYS)).toThrow(/unknown key/);
    expect(() => openFreeList('text', KEYS)).toThrow(FreeListError);
  });

  it('is refused by the built-in key unless Kernova signed it', () => {
    expect(() => openFreeList({ ...signed(), keyId: 'kernova-2026-12' })).toThrow(/bad signature/);
    expect(Object.keys(FREE_LIST_KEYS)).toContain('kernova-2026-12');
  });

  it.each([
    ['another format', () => signed(undefined, undefined, 2), /format 2/],
    ['a model listed twice', () => signed([NEW_MODEL, NEW_MODEL]), /listed twice/],
    ['a source that is not https', () => signed([{ ...NEW_MODEL, source: 'http://x' }]), /https/],
    ['a rank of 0', () => signed([{ ...NEW_MODEL, qualityRank: 0 }]), /qualityRank/],
    ['an unknown reset', () => signed([{ ...NEW_MODEL, limits: { reset: 'weekly' } }]), /limits.reset/],
    ['a bad date', () => signed(undefined, 'soon'), /issuedAt/],
    ['no models', () => signed([]), /no models/],
  ])('refuses %s', (_name, make, message) => {
    expect(() => openFreeList(make(), KEYS)).toThrow(message);
  });

  it('leaves out providers this version cannot call, and drops unknown fields', () => {
    const opened = openFreeList(signed([{ ...NEW_MODEL, extra: 'x' }, { ...NEW_MODEL, provider: 'future-ai' }]), KEYS);
    expect(opened.skipped).toBe(1);
    expect(opened.models).toEqual([NEW_MODEL]);
    expect(() => openFreeList(signed([{ ...NEW_MODEL, provider: 'future-ai' }]), KEYS)).toThrow(/no models/);
  });
});

describe('FreeModelList', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'kernova-free-list-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const list = (options: ConstructorParameters<typeof FreeModelList>[0] = {}) =>
    new FreeModelList({ url: false, keys: KEYS, now: () => NOW, cachePath: join(dir, 'free-models.json'), ...options });

  it('starts with the built-in list', () => {
    const l = list();
    expect(l.models()).toBe(FREE_MODELS);
    expect(l.info()).toEqual({ source: 'built-in', issuedAt: BUILT_IN_ISSUED_AT, models: FREE_MODELS.length });
  });

  it('uses a newer list, saves it, and reads it back at the next start', () => {
    const onUpdate = vi.fn();
    const l = list({ onUpdate });
    expect(l.apply(signed())).toBe(true);
    expect(l.models()).toEqual([NEW_MODEL]);
    expect(onUpdate).toHaveBeenCalledWith({ source: 'hosted', issuedAt: '2027-01-02T00:00:00.000Z', models: 1 });
    const again = list();
    expect(again.info().source).toBe('saved');
    expect(again.models()).toEqual([NEW_MODEL]);
  });

  it('keeps the list in use when the new one is not newer, and refuses one dated ahead', () => {
    const l = list();
    expect(l.apply(signed(undefined, '2026-12-01T00:00:00.000Z'))).toBe(false);
    expect(l.info().source).toBe('built-in');
    l.apply(signed());
    expect(l.apply(signed([FREE_MODELS[0]], '2027-01-02T00:00:00.000Z'))).toBe(false);
    expect(() => l.apply(signed(undefined, '2027-01-05T00:00:00.000Z'))).toThrow(/future/);
    expect(l.models()).toEqual([NEW_MODEL]);
  });

  it('refuses a changed saved list and keeps the built-in one', () => {
    const path = join(dir, 'free-models.json');
    const file = signed();
    writeFileSync(path, JSON.stringify({ ...file, signature: signed(undefined, '2027-01-01T00:00:00.000Z').signature }));
    const onRefused = vi.fn();
    const l = list({ onRefused });
    expect(l.info().source).toBe('built-in');
    expect(onRefused).toHaveBeenCalledWith(expect.stringMatching(/saved list: bad signature/));
  });

  it('fetches the hosted list, and a failed or bad fetch keeps the list in use', async () => {
    const fetchMock = vi.fn();
    const onRefused = vi.fn();
    const l = list({ url: 'https://example.test/free', fetch: fetchMock as unknown as typeof fetch, onRefused });
    fetchMock.mockResolvedValueOnce(new Response('down', { status: 503 }));
    expect(await l.update()).toBe('failed');
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    expect(await l.update()).toBe('failed');
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ...signed(), keyId: 'nope' })));
    expect(await l.update()).toBe('failed');
    expect(onRefused).toHaveBeenCalledWith(expect.stringMatching(/hosted list: unknown key/));
    fetchMock.mockResolvedValueOnce(new Response('{not json'));
    expect(await l.update()).toBe('failed');
    expect(l.models()).toBe(FREE_MODELS);

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(signed()), { headers: { etag: '"v2"' } }));
    expect(await l.update()).toBe('updated');
    expect(l.models()).toEqual([NEW_MODEL]);
    expect(existsSync(join(dir, 'free-models.json'))).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, 'free-models.json'), 'utf8')).keyId).toBe('test');

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 304 }));
    expect(await l.update()).toBe('unchanged');
    expect(fetchMock.mock.calls.at(-1)?.[1].headers['if-none-match']).toBe('"v2"');
  });

  it('fetches only once free models are asked for, then on a timer, until closed', async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi.fn(async () => new Response(JSON.stringify(signed())));
      const l = list({ url: 'https://example.test/free', fetch: fetchMock as unknown as typeof fetch, firstDelayMs: 10, intervalMs: 1_000 });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(fetchMock).not.toHaveBeenCalled();
      l.models();
      await vi.advanceTimersByTimeAsync(20);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1_200);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      l.close();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the router uses the list in use', () => {
  function fake(id: string) {
    const requests: CompletionRequest[] = [];
    const provider: ModelProvider & { requests: CompletionRequest[] } = {
      id, name: id, defaultModel: `${id}-default`, requests,
      isAvailable: () => true,
      async complete(request): Promise<CompletionResponse> {
        requests.push(request);
        return {
          content: 'ok', provider: id, model: request.model,
          usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
          metadata: { latencyMs: 1, finishReason: 'stop' },
        };
      },
      async *stream(): AsyncGenerator<StreamChunk> {
        yield { content: '', done: true, provider: id, model: '' };
      },
    };
    return provider;
  }

  it('sends free requests to a model from a newer hosted list without a release', async () => {
    const groq = fake('groq');
    const freeList = new FreeModelList({ url: false, keys: KEYS, now: () => NOW });
    const router = new ModelRouter({
      routing: { default: { provider: 'free', model: '' } },
      providers: [groq],
      cooldowns: new CooldownTracker(() => 1_000_000),
      freeList,
      explore: false,
      recoveryChecks: false,
    });
    await router.complete({ model: '', messages: [{ role: 'user', content: 'hi' }] });
    expect(groq.requests[0].model).not.toBe(NEW_MODEL.model);
    freeList.apply(signed());
    await router.complete({ model: '', messages: [{ role: 'user', content: 'hi' }] });
    expect(groq.requests[1].model).toBe(NEW_MODEL.model);
    router.close();
  });
});
