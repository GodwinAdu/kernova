/**
 * Memories belong to a user: what the server recalls into a prompt and saves from a request.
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
 */

import type { MemoryResult, RecallCache } from './performance.js';

/** The owner kernel memory gives requests with no user */
const KERNEL_SHARED_OWNER = 'system';

export interface UserMemoryDeps {
  kernel: { memoryEngine: { query(q: any): Promise<any[]>; store(e: any): Promise<any> } };
  /** Memory engine v2, when on */
  memoryEngine?: { recall(q: string, o: any): Promise<any[]>; store(c: string, o: any): Promise<unknown> } | null;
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
    const lists = await Promise.all(
      namespacesFor(user).map((namespace) => deps.memoryEngine!.recall(input, { limit: LIMIT, namespace })),
    );
    return lists.flat().sort((a, b) => (b?.score ?? 0) - (a?.score ?? 0)).slice(0, LIMIT * 2);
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
      return keep(await provider.search({ query: input, layer: 'longterm', limit: wide }));
    }
    return keep(await provider.getAll({ layer: 'longterm', limit: 50 }));
  }

  async function fromKernel(user: string | undefined): Promise<MemoryResult[]> {
    const lists = await Promise.all(
      ownersFor(user).map((ownerId) => deps.kernel.memoryEngine.query({ limit: 50, layers: ['longterm'], ownerId })),
    );
    return lists.flat();
  }

  return {
    /** Memory lines for a prompt: `user`'s own, plus the shared ones */
    async recall(input: string, user: string | undefined, threadId: string): Promise<string[]> {
      const cacheKey = `${user ?? ''}\u0000${threadId}\u0000${input}`;
      let results = deps.recallCache.get(cacheKey);
      if (!results) {
        results = [];
        if (deps.memoryEngine) results = await fromEngine(input, user);
        if (results.filter((r) => usable(contentOf(r))).length === 0) {
          results = deps.memoryProvider ? await fromProvider(input, user) : await fromKernel(user);
        }
        if (results.length > 0) deps.recallCache.set(cacheKey, results);
      }
      return results.map(contentOf).filter(usable);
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
