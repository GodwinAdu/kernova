import { describe, it, expect, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMemoryEngine, type KernovaMemoryEngine } from './engine.js';
import { InMemoryAdapter, PostgresMemoryAdapter, SqliteMemoryAdapter } from './adapters/index.js';
import { PostgresMemoryProvider } from '../providers/postgres-provider.js';
import type { MemoryAdapter } from './types.js';

const cleanUp: Array<() => unknown> = [];
afterEach(async () => {
  for (const step of cleanUp.splice(0).reverse()) await step();
  vi.restoreAllMocks();
});

async function engineOn(adapter: MemoryAdapter, embed?: (text: string) => Promise<number[] | null>): Promise<KernovaMemoryEngine> {
  const engine = await createMemoryEngine({ adapter, embed });
  cleanUp.push(() => engine.close());
  return engine;
}

const contents = (results: Array<{ entry: { content: string } }>) => results.map(r => r.entry.content);

const adapters: Array<[string, () => MemoryAdapter]> = [
  ['in-memory', () => new InMemoryAdapter()],
  ['SQLite', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kernova-memory-'));
    cleanUp.push(() => rmSync(dir, { recursive: true, force: true }));
    return new SqliteMemoryAdapter({ path: join(dir, 'memory.db') });
  }],
];

describe.each(adapters)('memory engine on %s, without embeddings', (_name, adapter) => {
  async function engine() {
    const e = await engineOn(adapter());
    await e.store('My name is Ama', { namespace: 'ama', tags: ['profile'] });
    await e.store('Ama has a cat called Pixel', { namespace: 'ama' });
    await e.store('Kofi has a cat called Biscuit', { namespace: 'kofi' });
    return e;
  }

  it('recalls what a question is about', async () => {
    const e = await engine();
    expect(contents(await e.recall("What's my name?", { namespace: 'ama' }))).toContain('My name is Ama');
    expect(contents(await e.recall('Tell me about my cat, please!', { namespace: 'ama' }))).toEqual(['Ama has a cat called Pixel']);
  });

  it('searches every namespace, or one', async () => {
    const e = await engine();
    expect(contents(await e.search('cat')).sort()).toEqual(['Ama has a cat called Pixel', 'Kofi has a cat called Biscuit']);
    expect(contents(await e.search("What is my cat's name", { namespace: 'kofi' }))).toEqual(['Kofi has a cat called Biscuit']);
    expect(await e.search('cat', { limit: 1 })).toHaveLength(1);
  });

  it('keeps to the tags asked for', async () => {
    const e = await engine();
    expect(contents(await e.search('ama', { tags: ['profile'] }))).toEqual(['My name is Ama']);
    // Part of a word: SQLite's index has none, so its LIKE search answers
    expect(contents(await e.search('Pixe', { tags: ['profile'] }))).toEqual([]);
  });

  it('does not find a forgotten memory', async () => {
    const e = await engine();
    const [{ entry }] = await e.search('Pixel');
    await e.forget(entry.id);
    expect(await e.search('Pixel')).toEqual([]);
  });
});

describe('memory engine', () => {
  it('never passes on a memory of another namespace, whatever the adapter answers', async () => {
    const adapter = new InMemoryAdapter();
    const all = adapter.searchByText.bind(adapter);
    adapter.searchByText = (query, options) => all(query, { ...options, namespace: undefined });
    const e = await engineOn(adapter);
    await e.store('Kofi takes medicine', { namespace: 'kofi' });
    expect(await e.recall('medicine', { namespace: 'ama' })).toEqual([]);
    expect(await e.search('medicine', { namespace: 'ama' })).toEqual([]);
    expect(await e.search('medicine')).toHaveLength(1);
  });

  it('search says when the store cannot be searched; recall carries on without', async () => {
    const adapter = new InMemoryAdapter();
    adapter.searchByText = async () => { throw new Error('store is down'); };
    const e = await engineOn(adapter);
    await expect(e.search('cat')).rejects.toThrow('store is down');
    expect(await e.recall('cat')).toEqual([]);
  });

  it('finds memories by meaning when the words differ', async () => {
    const e = await engineOn(new InMemoryAdapter(), async text => (/feline|cat/.test(text) ? [1, 0] : [0, 1]));
    await e.store('Ama has a cat');
    await e.store('The shop opens at 9');
    expect(contents(await e.search('feline'))).toEqual(['Ama has a cat']);
    expect(contents(await e.recall('feline'))).toEqual(['Ama has a cat']);
  });
});

/** A `pg` pool that records its queries and refuses vectors that aren't of the table's size */
function fakePool(size: number) {
  const queries: Array<{ sql: string; params: any[] }> = [];
  return {
    queries,
    async query(sql: string, params: any[] = []) {
      queries.push({ sql, params });
      const vector = params.find(p => typeof p === 'string' && /^\[[\d.,-]+\]$/.test(p));
      const given = vector ? JSON.parse(vector).length : size;
      if (given !== size) throw new Error(`expected ${size} dimensions, not ${given}`);
      return { rows: [], rowCount: 0 };
    },
    async end() {},
  };
}

describe('Postgres', () => {
  function adapterOn(pool: ReturnType<typeof fakePool>) {
    const adapter = new PostgresMemoryAdapter({ url: 'postgres://unused' });
    (adapter as any).pool = pool;
    return adapter;
  }
  const entry = {
    id: 'm1', content: 'Ama has a cat', layer: 'longterm' as const, namespace: 'ama', tags: [], metadata: {}, relevance: 1, confidence: 1,
    accessCount: 0, lastAccessedAt: '', createdAt: '', updatedAt: '', ttl: null, expiresAt: null,
  };

  it('keeps every text search to the namespace, layer and tags', async () => {
    const pool = fakePool(2);
    await adapterOn(pool).searchByText('medicine', { limit: 5, namespace: 'ama', layer: 'longterm', tags: ['health'] });
    expect(pool.queries).toHaveLength(2); // The full-text search, then ILIKE
    for (const { sql, params } of pool.queries) {
      expect(sql).toMatch(/namespace = \$2.*layer = \$3.*tags \?\| \$4.*LIMIT \$5/s);
      expect(params.slice(1)).toEqual(['ama', 'longterm', ['health'], 5]);
    }
  });

  it('saves a memory without its vector when the vector does not fit, and says so once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const pool = fakePool(2);
    const adapter = adapterOn(pool);
    await adapter.store({ ...entry, embedding: [1, 2, 3] });
    expect(pool.queries.at(-1)!.params[1]).toBe('Ama has a cat');
    expect(pool.queries.at(-1)!.params[6]).toBeNull();

    await adapter.update('m1', { content: 'Ama has two cats', embedding: [1, 2, 3] });
    expect(pool.queries.at(-1)!.params).toEqual(['Ama has two cats', null, 'm1']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('3 numbers');
  });

  it('still fails to save for any other reason', async () => {
    const adapter = adapterOn({ ...fakePool(2), query: async () => { throw new Error('connection lost'); } });
    await expect(adapter.store({ ...entry, embedding: [1, 2] })).rejects.toThrow('connection lost');
  });

  it('the v1 provider keeps whose a memory is when it reads a table made by v2', async () => {
    const provider = new PostgresMemoryProvider({ url: 'postgres://unused' });
    const rows = [{ ...entry }, { ...entry, id: 'm2', namespace: 'default' }];
    (provider as any).pool = { query: async () => ({ rows }), end: async () => {} };
    expect((await provider.getAll()).map(m => m.metadata.owner)).toEqual(['ama', undefined]);
  });

  it('the v1 provider saves without a vector that does not fit, and finds nothing by it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const pool = fakePool(2);
    const provider = new PostgresMemoryProvider({ url: 'postgres://unused' });
    (provider as any).pool = pool;
    await provider.store({ ...entry, embedding: [1, 2, 3] });
    expect(pool.queries.at(-1)!.params[7]).toBeNull();
    expect(await provider.searchByVector([1, 2, 3])).toEqual([]);
  });
});
