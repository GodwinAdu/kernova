/**
 * The one way the server reaches memories: what it recalls into a prompt, saves, searches and deletes.
 * They belong to a user:
 *
 * - A signed-in user's memories are saved under them and recalled only for them.
 * - Memories with no user (saved before per-user memory, or by requests with no user) are shared.
 *   They are recalled for everyone unless `memory.shared` is false, and they are all an anonymous
 *   request sees.
 *
 * Where "whose" is kept depends on the store:
 * - memory engine v2: the namespace (the user's id; shared = `memory.defaultNamespace` or "default");
 * - the v1 memory provider: `metadata.owner` (no owner = shared);
 * - kernel memory: the entry's owner (shared = "system", the owner of requests with no user).
 *
 * New memories go to the first of these the app has. The later ones are still read, searched and
 * deleted from, so what an app remembered before it turned on memory v2 or a provider isn't lost.
 */

import { findByWords } from '@kernova/core';
import type { MemoryResult, RecallCache } from './performance.js';

/** The owner kernel memory gives requests with no user */
const KERNEL_SHARED_OWNER = 'system';

export interface UserMemoryDeps {
  kernel: { memoryEngine: { query(q: any): Promise<any[]>; store(e: any): Promise<any>; delete(id: string): Promise<boolean> } };
  /** Memory engine v2, when on */
  memoryEngine?: {
    recall(q: string, o: any): Promise<any[]>;
    store(c: string, o: any): Promise<unknown>;
    search(q: string, o: any): Promise<any[]>;
    list(o: any): Promise<any[]>;
    get(id: string): Promise<any>;
    forget(id: string): Promise<void>;
  } | null;
  /** The v1 memory provider, when configured */
  memoryProvider?: any;
  memoryConfig?: { shared?: boolean; vectorSearch?: boolean; defaultNamespace?: string };
  embed: (text: string) => Promise<number[] | null>;
  recallCache: RecallCache;
}

export interface SaveOptions {
  tags?: string[];
  metadata?: Record<string, unknown>;
  relevance?: number;
  confidence?: number;
}

/** A memory found by search */
export interface FoundMemory {
  id: string;
  content: string;
  score?: number;
  tags: string[];
  metadata: Record<string, unknown>;
  createdAt: string;
  /** Whose it is; missing on shared memories */
  owner?: string;
}

const LIMIT = 15;

/** Lines fit for a prompt: not JSON, not huge */
function usable(text: string): boolean {
  return text.length > 0 && text.length < 500 && !text.startsWith('{') && !text.startsWith('[');
}

function contentOf(result: any): string {
  return String(result?.entry?.content ?? result?.content ?? '');
}

export function createUserMemory(deps: UserMemoryDeps) {
  const sharedRecalled = deps.memoryConfig?.shared !== false;
  const sharedNamespace = deps.memoryConfig?.defaultNamespace || 'default';

  /** Whether a v1-provider entry may be shown to `user` */
  function visible(result: any, user: string | undefined): boolean {
    const owner = (result?.entry?.metadata ?? result?.metadata)?.owner;
    if (owner === undefined || owner === null || owner === '') return user === undefined || sharedRecalled;
    return owner === user;
  }

  /** The v2 namespaces `user` reads */
  function namespacesFor(user: string | undefined): string[] {
    if (!user) return [sharedNamespace];
    return sharedRecalled && user !== sharedNamespace ? [user, sharedNamespace] : [user];
  }

  /** The kernel-memory owners `user` reads */
  function ownersFor(user: string | undefined): string[] {
    if (!user) return [KERNEL_SHARED_OWNER];
    return sharedRecalled && user !== KERNEL_SHARED_OWNER ? [user, KERNEL_SHARED_OWNER] : [user];
  }

  async function fromEngine(input: string, user: string | undefined): Promise<MemoryResult[]> {
    const lists = await Promise.all(namespacesFor(user).map(async (namespace) => {
      const found = await deps.memoryEngine!.recall(input, { limit: LIMIT, namespace });
      if (found.length >= LIMIT) return found;
      // Few memories match: the latest ones answer "What do you know about me?"
      const latest = await deps.memoryEngine!.list({ namespace, layer: 'longterm', limit: LIMIT }).catch(() => []);
      const ids = new Set(found.map((r) => r.entry.id));
      return [...found, ...latest.filter((entry) => !ids.has(entry.id)).map((entry) => ({ entry, score: 0 }))].slice(0, LIMIT);
    }));
    return lists.flat().sort((a, b) => (b?.score ?? 0) - (a?.score ?? 0)).slice(0, LIMIT * 2);
  }

  /** What the provider finds for the query as it was written, or else for any of its words */
  async function searchProvider(query: string, limit: number): Promise<any[]> {
    const search = (text: string): Promise<any[]> => deps.memoryProvider.search({ query: text, layer: 'longterm', limit });
    const found = await search(query);
    if (found.length > 0 || !query) return found;
    const byWords = await findByWords(query, search, (r) => String((r.entry ?? r).id));
    return byWords.map(({ result, matched }) => ({ ...result, score: matched * 0.8 }));
  }

  async function fromProvider(input: string, user: string | undefined): Promise<MemoryResult[]> {
    const provider = deps.memoryProvider;
    // Others' memories are filtered out after the query, so ask for more than are shown
    const wide = LIMIT * 4;
    const keep = (list: any[]) => (Array.isArray(list) ? list : []).filter((r) => visible(r, user)).slice(0, LIMIT);
    const total = await provider.count('longterm').catch(() => 0);
    if (total > 30) {
      if (deps.memoryConfig?.vectorSearch !== false && provider.searchByVector) {
        const embedding = await deps.embed(input);
        if (embedding) {
          const found = keep(await provider.searchByVector(embedding, { limit: wide, layer: 'longterm', minScore: 0.3 }));
          if (found.length > 0) return found;
        }
      }
      return keep(await searchProvider(input, wide));
    }
    return keep(await provider.getAll({ layer: 'longterm', limit: 50 }));
  }

  async function fromKernel(user: string | undefined): Promise<MemoryResult[]> {
    const lists = await Promise.all(
      ownersFor(user).map((ownerId) => deps.kernel.memoryEngine.query({ limit: 50, layers: ['longterm'], ownerId })),
    );
    return lists.flat();
  }

  /**
   * What the stores before the main one have. They are extra: one that fails is reported and skipped.
   */
  async function older<T>(stores: Array<() => Promise<T[]>>): Promise<T[]> {
    const lists = await Promise.all(stores.map((read) => read().catch((err: Error) => {
      console.error(`  [memory] Could not read an earlier memory store: ${err.message}`);
      return [];
    })));
    return lists.flat();
  }

  function found(result: any, owner: string | undefined): FoundMemory {
    const entry = result?.entry ?? result;
    return {
      id: String(entry.id),
      content: entry.content ?? '',
      ...(typeof result.score === 'number' && { score: result.score }),
      tags: entry.tags ?? [],
      metadata: entry.metadata ?? {},
      createdAt: entry.createdAt ?? '',
      ...(owner && { owner }),
    };
  }

  // Whose memories a search looks through: a user's, the shared ones (null), or everyone's (undefined)
  type Whose = string | null | undefined;

  async function searchEngine(query: string, whose: Whose, limit: number): Promise<FoundMemory[]> {
    const filter = { layer: 'longterm', limit, ...(whose !== undefined && { namespace: whose ?? sharedNamespace }) };
    const results = query ? await deps.memoryEngine!.search(query, filter) : await deps.memoryEngine!.list(filter);
    return results.map((r) => {
      const { namespace } = r.entry ?? r;
      return found(r, namespace === sharedNamespace ? undefined : namespace);
    });
  }

  async function searchV1(query: string, whose: Whose, limit: number): Promise<FoundMemory[]> {
    // The provider can't filter by owner, so ask for more than are shown
    const wide = whose !== undefined ? limit * 4 : limit;
    const results = query ? await searchProvider(query, wide) : await deps.memoryProvider.getAll({ layer: 'longterm', limit: wide });
    return results
      .map((r: any) => found(r, (r.entry ?? r).metadata?.owner || undefined))
      .filter((m: FoundMemory) => whose === undefined || m.owner === (whose ?? undefined));
  }

  async function searchKernel(query: string, whose: Whose, limit: number): Promise<FoundMemory[]> {
    const search = (text: string) => deps.kernel.memoryEngine.query({
      ...(text && { query: text }), limit, layers: ['longterm'], ...(whose !== undefined && { ownerId: whose ?? KERNEL_SHARED_OWNER }),
    });
    let results = await search(query);
    if (results.length === 0 && query) results = (await findByWords(query, search, (r) => r.id)).map(({ result }) => result);
    return results.map((r) => found(r, r.owner === KERNEL_SHARED_OWNER ? undefined : r.owner));
  }

  /** Every store, the main one first. Only the main one's errors are thrown */
  async function searchStores(query: string, whose: Whose, limit: number): Promise<FoundMemory[]> {
    const stores = [
      ...(deps.memoryEngine ? [searchEngine] : []),
      ...(deps.memoryProvider ? [searchV1] : []),
      searchKernel,
    ].map((search) => () => search(query, whose, limit));
    const results = [...await stores[0](), ...await older(stores.slice(1))];
    if (!query) results.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    const ids = new Set<string>();
    return results.filter(({ id }) => !ids.has(id) && ids.add(id)).slice(0, limit);
  }

  return {
    /** Memory lines for a prompt: `user`'s own, plus the shared ones */
    async recall(input: string, user: string | undefined, threadId: string): Promise<string[]> {
      const cacheKey = `${user ?? ''}\u0000${threadId}\u0000${input}`;
      let results = deps.recallCache.get(cacheKey);
      if (!results) {
        const earlier = async () => (await fromKernel(user)).slice(0, LIMIT);
        if (deps.memoryEngine) {
          results = [
            ...await fromEngine(input, user),
            ...await older([...(deps.memoryProvider ? [() => fromProvider(input, user)] : []), earlier]),
          ];
        } else if (deps.memoryProvider) {
          results = [...await fromProvider(input, user), ...await older([earlier])];
        } else {
          results = await fromKernel(user);
        }
        if (results.length > 0) deps.recallCache.set(cacheKey, results);
      }
      return [...new Set(results.map(contentOf).filter(usable))];
    },

    /**
     * Memories to look at or manage: everyone's, or only `user`'s; the latest ones for an empty query.
     *
     * @throws when the app's main store can't be searched
     */
    search(query: string, { user, limit = 10 }: { user?: string; limit?: number } = {}): Promise<FoundMemory[]> {
      return searchStores(query, user, limit);
    },

    /** What an agent's own recall() finds: `user`'s memories, then the shared ones */
    async find(query: string, user: string | undefined, limit = 5): Promise<FoundMemory[]> {
      const whose: Whose[] = user ? [user, ...(sharedRecalled ? [null] : [])] : [null];
      const lists = await Promise.all(whose.map((owner) => searchStores(query, owner, limit)));
      return lists.flat().slice(0, limit);
    },

    /** Deletes a memory from wherever it is kept; false when there is none with this id */
    async remove(id: string): Promise<boolean> {
      let removed = false;
      if (deps.memoryEngine && await deps.memoryEngine.get(id)) {
        await deps.memoryEngine.forget(id);
        removed = true;
      }
      if (deps.memoryProvider && await deps.memoryProvider.get(id)) {
        await deps.memoryProvider.delete(id);
        removed = true;
      }
      if (await deps.kernel.memoryEngine.delete(id)) removed = true;
      if (removed) deps.recallCache.invalidate();
      return removed;
    },

    /** Saves `content` as `user`'s memory (shared when there's no user) */
    async save(content: string, user: string | undefined, options: SaveOptions = {}): Promise<{ id: string; createdAt: string }> {
      const tags = options.tags ?? [];
      const createdAt = new Date().toISOString();
      let id = `mem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      if (deps.memoryEngine) {
        const stored = await deps.memoryEngine.store(content, {
          tags,
          namespace: user || sharedNamespace,
          metadata: options.metadata ?? {},
          relevance: options.relevance ?? 1.0,
          confidence: options.confidence ?? 0.9,
        });
        if (typeof stored === 'string') id = stored;
      } else if (deps.memoryProvider) {
        const embedding = await deps.embed(content);
        await deps.memoryProvider.store({
          id,
          content,
          layer: 'longterm',
          tags,
          metadata: { ...(options.metadata ?? {}), ...(user && { owner: user }) },
          relevance: options.relevance ?? 1.0,
          confidence: options.confidence ?? 0.9,
          embedding: embedding || undefined,
          createdAt,
          updatedAt: createdAt,
        });
      } else {
        const entry = await deps.kernel.memoryEngine.store({
          content,
          layer: 'longterm',
          tags,
          owner: user || KERNEL_SHARED_OWNER,
          metadata: options.metadata ?? {},
          relevance: options.relevance,
          confidence: options.confidence,
        });
        if (entry?.id) id = entry.id;
      }
      deps.recallCache.invalidate();
      return { id, createdAt };
    },
  };
}

export type UserMemory = ReturnType<typeof createUserMemory>;
