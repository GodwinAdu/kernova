/**
 * What Kernova Studio reads from a framework app: its agents by route, conversations, and the
 * memories its agents recall (which live in the kernel, a database, or memory engine v2).
 */

import { readFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { StudioApi, type KernovaKernel, type StudioAgent, type StudioMemory } from '@kernova/core';
import type { KernovaFrameworkConfig } from '../types/config.js';
import { resolveAgentModel } from './agent-runtime.js';
import type { DiscoveredAgent } from './discover-agents.js';

/** The GET routes StudioApi answers (free-models has a route of its own) */
export const STUDIO_ROUTES = /^\/v1\/(studio|agents|events|logs|metrics|workflows|plugins|conversations(\/[^/]+)?)$/;

export interface StudioDeps {
  kernel: KernovaKernel;
  agents: DiscoveredAgent[];
  config: KernovaFrameworkConfig;
  conversationStore: {
    listThreads(limit?: number): Promise<any[]>;
    getThread(id: string): Promise<any>;
    getMessages(id: string, limit?: number): Promise<any[]>;
  };
  /** The v1 memory provider, when configured */
  memoryProvider?: any;
  /** Memory engine v2, when on */
  memoryEngine?: any;
}

export function createStudio(deps: StudioDeps): StudioApi {
  const { kernel, agents, config, conversationStore } = deps;
  return new StudioApi(kernel, {
    kind: 'framework',
    name: config.name,
    version: config.version,
    packages: { '@kernova/framework': installedVersion() },
    agents: () => {
      const counts = requestCounts(kernel);
      return agents.map(({ route, definition }): StudioAgent => {
        const model = resolveAgentModel(config, definition.model) ?? config.model;
        return {
          id: route,
          name: definition.name || route,
          ...(definition.description && { description: definition.description }),
          capabilities: definition.capabilities ?? [],
          status: 'active',
          model: model ? [model.provider, model.model].filter(Boolean).join(':') : 'chosen by Kernova',
          tools: definition.tools ?? [],
          requests24h: counts.get(route)?.answered ?? 0,
          failed24h: counts.get(route)?.failed ?? 0,
        };
      });
    },
    conversations: {
      list: async (limit) => (await conversationStore.listThreads(limit)).map(({ messages: _messages, ...thread }) => thread),
      messages: async (id, limit) => ((await conversationStore.getThread(id)) ? conversationStore.getMessages(id, limit) : null),
    },
    searchMemory: (options) => searchMemories(deps, options),
  });
}

/** Requests per agent route over the last 24 hours */
function requestCounts(kernel: KernovaKernel): Map<string, { answered: number; failed: number }> {
  const counts = new Map<string, { answered: number; failed: number }>();
  const events = kernel.events.query({ category: 'agent', type: 'agent.request.*', after: new Date(Date.now() - 86_400_000).toISOString(), limit: 5000 });
  for (const event of events) {
    const route = String(event.data?.agent ?? '');
    const count = counts.get(route) ?? { answered: 0, failed: 0 };
    if (event.eventType === 'agent.request.failed') count.failed++;
    else count.answered++;
    counts.set(route, count);
  }
  return counts;
}

/** Everyone's memories that contain the text (or the latest ones), from wherever this app keeps them */
async function searchMemories(
  { kernel, memoryEngine, memoryProvider, config }: StudioDeps,
  { query, layer, owner, limit }: { query: string; layer?: string; owner?: string; limit: number },
): Promise<StudioMemory[]> {
  const shared = config.memory?.defaultNamespace || 'default';
  const has = (m: StudioMemory) => !query
    || m.content.toLowerCase().includes(query.toLowerCase())
    || m.tags.some(tag => tag.toLowerCase().includes(query.toLowerCase()));
  const entry = (m: any, whose: string | undefined): StudioMemory => ({
    id: m.id,
    content: m.content ?? '',
    layer: m.layer ?? 'longterm',
    tags: m.tags ?? [],
    ...(whose && { owner: whose }),
    relevance: m.relevance ?? 0,
    timestamp: m.createdAt ?? '',
  });

  // New memories go to the first store the app has; the others can hold earlier ones
  let found: StudioMemory[] = [];
  if (memoryEngine) {
    const list = await memoryEngine.list({ limit: 1000, ...(layer && { layer }), ...(owner && { namespace: owner }) });
    found.push(...list.map((m: any) => entry(m, m.namespace === shared ? undefined : m.namespace)).filter(has));
  }
  if (memoryProvider) {
    const list = await memoryProvider.getAll({ limit: 1000, ...(layer && { layer }) });
    found.push(...list.map((m: any) => entry(m, m.metadata?.owner)).filter(has));
  }
  const list = await kernel.memoryEngine.query({
    ...(query && { query }), ...(layer && { layers: [layer as any] }), ...(owner && { ownerId: owner }), limit,
  });
  found.push(...list.map((m: any) => entry(m, m.owner === 'system' ? undefined : m.owner)));
  if (owner) found = found.filter(m => m.owner === owner);
  if (!query) found.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return found.slice(0, limit);
}

/**
 * Whether an app with no KERNOVA_API_KEY and no `auth` may answer this Studio request: while
 * developing, from this computer, and not from a web page (browsers send Origin; a made-up
 * hostname means DNS rebinding). The answers hold what users said, and the server's CORS is open.
 */
export function openStudioRequest(req: IncomingMessage): boolean {
  if (process.env.NODE_ENV === 'production') return false;
  const remote = req.socket.remoteAddress ?? '';
  const host = (req.headers.host ?? '').replace(/:\d+$/, '');
  return (remote === '::1' || remote.replace(/^::ffff:/, '').startsWith('127.'))
    && ['localhost', '127.0.0.1', '[::1]'].includes(host)
    && !req.headers.origin;
}

function installedVersion(): string {
  try {
    return String(JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version ?? '');
  } catch {
    return '';
  }
}
