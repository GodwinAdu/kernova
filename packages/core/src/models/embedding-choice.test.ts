import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ModelProvider } from './provider.js';
import { ModelRouter } from './model-router.js';
import { InMemoryEmbeddingChoiceStore, SqliteEmbeddingChoiceStore, type EmbeddingChoiceStore } from './embedding-choice.js';
import { createProviderFromConfig, PROVIDER_CATALOG } from './adapter-registry.js';
import { OllamaProvider } from './ollama-provider.js';
import { classifyModelError } from './failover.js';

function httpError(status: number, message = 'error'): Error {
  return Object.assign(new Error(`${message} (${status})`), { status });
}

/** A provider whose embedMany answers with vectors of `size`, or fails with `fail()` while it returns an error */
function embedder(id: string, size: number, model = `${id}-embed`) {
  const state = { calls: 0, fail: undefined as Error | undefined };
  const provider: ModelProvider = {
    id,
    name: id,
    isAvailable: () => true,
    complete: async () => { throw new Error('not used'); },
    embeddingModelName: () => model,
    embedMany: async texts => {
      state.calls++;
      if (state.fail) throw state.fail;
      return texts.map(() => new Array(size).fill(1));
    },
  };
  return { provider, state };
}

function router(providers: ModelProvider[], store: EmbeddingChoiceStore = new InMemoryEmbeddingChoiceStore(), provider?: string) {
  const notices: string[] = [];
  const r = new ModelRouter({
    routing: { default: { provider: providers[0].id, model: '' } },
    providers,
    recoveryChecks: false,
    embedding: { store, provider, onNotice: m => notices.push(m) },
  });
  return { r, notices };
}

describe('embedding model choice', () => {
  it('keeps the first provider that embeds, and waits for it rather than switching', async () => {
    const a = embedder('gemini', 3);
    const b = embedder('mistral', 2);
    const { r } = router([a.provider, b.provider]);
    await expect(r.embed('hi')).resolves.toHaveLength(3);
    a.state.fail = httpError(429, 'busy');
    await expect(r.embed('hi')).rejects.toThrow(/busy/);
    a.state.fail = httpError(401, 'bad key');
    await expect(r.embedMany(['x', 'y'])).rejects.toThrow(/bad key/);
    expect(b.state.calls).toBe(0);
    expect(r.embeddingChoice()).toEqual({ provider: 'gemini', model: 'gemini-embed', dimensions: 3 });
  });

  it("doesn't move on while choosing when the first provider is only busy", async () => {
    const a = embedder('gemini', 3);
    const b = embedder('mistral', 2);
    a.state.fail = httpError(429, 'quota exceeded per day');
    const { r } = router([a.provider, b.provider]);
    await expect(r.embed('hi')).rejects.toThrow(/quota/);
    expect(b.state.calls).toBe(0);
    expect(r.embeddingChoice()).toBeUndefined();
  });

  it("tries the next provider while choosing when one can't embed", async () => {
    const a = embedder('groq', 3);
    a.state.fail = new Error('Groq does not support embeddings.');
    const b = embedder('mistral', 2);
    const { r } = router([a.provider, b.provider]);
    await expect(r.embed('hi')).resolves.toHaveLength(2);
    expect(r.embeddingChoice()?.provider).toBe('mistral');
  });

  it('keeps the recorded model after a restart, whatever comes first now', async () => {
    const store = new InMemoryEmbeddingChoiceStore();
    store.set({ provider: 'mistral', model: 'mistral-embed', dimensions: 2, chosenAt: '2026-12-26T00:00:00.000Z' });
    const a = embedder('gemini', 3);
    const b = embedder('mistral', 2);
    b.state.fail = httpError(503, 'down');
    const { r } = router([a.provider, b.provider], store);
    await expect(r.embed('hi')).rejects.toThrow(/down/);
    expect(a.state.calls).toBe(0);
    b.state.fail = undefined;
    await expect(r.embed('hi')).resolves.toHaveLength(2);
  });

  it('chooses again, and says so, when the recorded model is gone', async () => {
    const store = new InMemoryEmbeddingChoiceStore();
    store.set({ provider: 'cohere', model: 'embed-v4.0', dimensions: 1536, chosenAt: '2026-12-26T00:00:00.000Z' });
    const { r, notices } = router([embedder('gemini', 3).provider], store);
    await r.embed('hi');
    expect(store.get()).toMatchObject({ provider: 'gemini', model: 'gemini-embed', dimensions: 3 });
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatch(/now come from gemini \(gemini-embed\), not cohere \(embed-v4\.0\).*KERNOVA_EMBEDDING_PROVIDER=cohere/);
  });

  it('a changed embedding model counts as gone', async () => {
    const store = new InMemoryEmbeddingChoiceStore();
    store.set({ provider: 'gemini', model: 'text-embedding-004', dimensions: 768, chosenAt: '2026-12-26T00:00:00.000Z' });
    const { r, notices } = router([embedder('gemini', 3, 'gemini-embedding-001').provider], store);
    await r.embed('hi');
    expect(store.get()?.model).toBe('gemini-embedding-001');
    expect(notices).toHaveLength(1);
  });

  it('uses the named provider (KERNOVA_EMBEDDING_PROVIDER), and says which can when it is missing', async () => {
    const a = embedder('gemini', 3);
    const b = embedder('mistral', 2);
    await expect(router([a.provider, b.provider], undefined, 'mistral').r.embed('hi')).resolves.toHaveLength(2);
    await expect(router([a.provider, b.provider], undefined, 'cohere').r.embed('hi'))
      .rejects.toThrow(/KERNOVA_EMBEDDING_PROVIDER is "cohere".*Providers that can: gemini, mistral/);
  });

  it('is kept in kernova.db', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kernova-embed-'));
    try {
      const path = join(dir, 'kernova.db');
      const first = new SqliteEmbeddingChoiceStore(path);
      expect(first.get()).toBeUndefined();
      first.set({ provider: 'gemini', model: 'gemini-embedding-001', dimensions: 3072, chosenAt: '2026-12-26T00:00:00.000Z' });
      first.set({ provider: 'mistral', model: 'mistral-embed', dimensions: 1024, chosenAt: '2026-12-26T01:00:00.000Z' });
      first.close();
      const again = new SqliteEmbeddingChoiceStore(path);
      expect(again.get()).toEqual({ provider: 'mistral', model: 'mistral-embed', dimensions: 1024, chosenAt: '2026-12-26T01:00:00.000Z' });
      again.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("asks Cloudflare for its own embedding model, not OpenAI's", () => {
    const cf = createProviderFromConfig({ ...PROVIDER_CATALOG.cloudflare, id: 'cloudflare', apiKey: 'k' });
    expect(cf.embeddingModelName?.()).toBe('@cf/baai/bge-large-en-v1.5');
  });

  it('chooses once when the first embeddings arrive together', async () => {
    // The first call is answered slowly; a second one meanwhile gets an odd error, which alone would
    // move the choice on to mistral
    let answer!: () => void;
    const answered = new Promise<void>(r => { answer = r; });
    const a = embedder('gemini', 3);
    let calls = 0;
    a.provider.embedMany = async texts => {
      if (++calls > 1) throw new Error('odd');
      await answered;
      return texts.map(() => [1, 1, 1]);
    };
    const b = embedder('mistral', 2);
    const { r } = router([a.provider, b.provider]);
    const first = r.embed('one');
    const second = r.embed('two');
    await new Promise(r => setTimeout(r, 0));
    answer();
    await expect(first).resolves.toEqual([1, 1, 1]);
    await expect(second).rejects.toThrow(/odd/);
    expect(b.state.calls).toBe(0);
    expect(r.embeddingChoice()?.provider).toBe('gemini');
  });

  it('waits for a recorded provider that is down for now, rather than replacing it', async () => {
    const store = new InMemoryEmbeddingChoiceStore();
    store.set({ provider: 'ollama', model: 'nomic-embed-text', dimensions: 768, chosenAt: '2026-12-26T00:00:00.000Z' });
    const local = embedder('ollama', 768, 'nomic-embed-text');
    local.provider.isAvailable = () => false;
    local.state.fail = new Error('Ollama is not running. Start it with: ollama serve', { cause: { code: 'ECONNREFUSED' } });
    const b = embedder('gemini', 3);
    const { r, notices } = router([local.provider, b.provider], store);
    await expect(r.embed('hi')).rejects.toThrow(/not running/);
    expect(b.state.calls).toBe(0);
    expect(notices).toEqual([]);
    expect(store.get()?.provider).toBe('ollama');
  });

  it("a stopped Ollama server is a network failure, so it isn't replaced while choosing", async () => {
    const ollama = new OllamaProvider({ baseUrl: 'http://127.0.0.1:1' });
    const error = await ollama.complete({ model: 'llama3', messages: [{ role: 'user', content: 'hi' }] } as never).catch(e => e);
    expect(classifyModelError(error).kind).toBe('network');
    // The message Kernova gives when it recognises the refusal is a network failure too
    expect(classifyModelError(new Error('Ollama is not running. Start it with: ollama serve', { cause: { code: 'ECONNREFUSED' } })).kind).toBe('network');
  });

  it("isn't kept when it can't be recorded", async () => {
    const store = new InMemoryEmbeddingChoiceStore();
    let broken = true;
    const set = store.set.bind(store);
    store.set = choice => { if (broken) throw new Error('disk full'); set(choice); };
    const a = embedder('gemini', 3);
    const b = embedder('mistral', 2);
    const { r } = router([a.provider, b.provider], store);
    await expect(r.embed('hi')).rejects.toThrow(/disk full/);
    expect(b.state.calls).toBe(0);
    broken = false;
    await expect(r.embed('hi')).resolves.toHaveLength(3);
    expect(store.get()?.provider).toBe('gemini');
  });

  it('opens kernova.db again after close, for a kernel that stops and starts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kernova-embed-'));
    try {
      const store = new SqliteEmbeddingChoiceStore(join(dir, 'kernova.db'));
      store.set({ provider: 'gemini', model: 'gemini-embedding-001', dimensions: 3072, chosenAt: '2026-12-26T00:00:00.000Z' });
      store.close();
      expect(store.get()?.provider).toBe('gemini');
      store.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
