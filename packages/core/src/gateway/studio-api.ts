/**
 * What Kernova Studio reads from a running app: its agents, conversations, events, memory, model
 * use and tools.
 *
 * The gateway and the framework's agent server both answer Studio through this class, so its pages
 * work the same with either. It answers `/v1/...` requests that have already been authenticated:
 * the answers include what users asked, so never serve them to callers who aren't developers.
 */

import { readFileSync } from 'node:fs';
import type { EventCategory, EventSeverity, KernovaEvent, MemoryLayer } from '@kernova/types';
import type { KernovaKernel } from '../kernel.js';
import { generateId, now } from '../utils.js';

export interface StudioAgent {
  id: string;
  name: string;
  description?: string;
  capabilities: string[];
  status: string;
  model: string;
  tools?: string[];
  /** Requests answered in the last 24 hours, when the host counts them */
  requests24h?: number;
  failed24h?: number;
  createdAt?: string;
}

export interface StudioMemory {
  id: string;
  content: string;
  layer: string;
  tags: string[];
  /** Whose memory it is, when it belongs to one user */
  owner?: string;
  relevance: number;
  timestamp: string;
}

/** What the server around the kernel knows and the kernel doesn't */
export interface StudioHost {
  /** The app's name */
  name?: string;
  version?: string;
  kind?: 'framework' | 'kernel';
  /** Installed Kernova packages and their versions, shown on the dashboard */
  packages?: Record<string, string>;
  agents?(): StudioAgent[];
  /** Memories matching a text (the latest ones for an empty text) */
  searchMemory?(options: { query: string; layer?: string; owner?: string; limit: number }): Promise<StudioMemory[]>;
  conversations?: {
    list(limit: number): Promise<unknown[]>;
    messages(id: string, limit: number): Promise<unknown[] | null>;
  };
  /** Tokens that open the gateway, listed (masked) with the keys */
  tokens?(): string[];
}

export interface StudioRequest {
  method: string;
  /** Path without the query, e.g. `/v1/events` */
  path: string;
  query: URLSearchParams;
  /** The parsed JSON body, for POST */
  body?: Record<string, unknown> | null;
}

export interface StudioAnswer {
  status: number;
  body: unknown;
}

/** Model calls over the last 24 hours */
export interface StudioUsage {
  requests: number;
  failed: number;
  promptTokens: number;
  completionTokens: number;
  tokens: number;
  /** Estimated; free models count as $0 */
  costUsd: number;
  avgLatencyMs: number | null;
  /** True when there were more calls than are read (the latest ones are counted) */
  partial: boolean;
  models: Array<{ provider: string; model: string; requests: number; failed: number; tokens: number; avgLatencyMs: number | null }>;
}

/** Model events read for the 24-hour figures */
const USAGE_EVENTS = 5000;
/** Studio asks every few seconds, from more than one page */
const USAGE_FRESH_MS = 2000;
const DAY_MS = 86_400_000;

const ok = (body: unknown, status = 200): StudioAnswer => ({ status, body });
const refused = (status: number, error: string): StudioAnswer => ({ status, body: { error } });

function limitOf(query: URLSearchParams, fallback: number): number {
  const asked = Number.parseInt(query.get('limit') ?? '', 10);
  return Number.isFinite(asked) ? Math.min(Math.max(asked, 1), 500) : fallback;
}

let coreVersion: string | undefined;
/** The installed @kernova/core version */
export function installedCoreVersion(): string {
  if (coreVersion === undefined) {
    try {
      coreVersion = String(JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version ?? '');
    } catch {
      coreVersion = '';
    }
  }
  return coreVersion;
}

export class StudioApi {
  private readonly startedAt = Date.now();
  private usageCache?: { at: number; usage: StudioUsage };

  constructor(private readonly kernel: KernovaKernel, private readonly host: StudioHost = {}) {}

  /** Answers a Studio request; undefined when the path isn't one of Studio's */
  async handle(request: StudioRequest): Promise<StudioAnswer | undefined> {
    const { method, path, query } = request;
    const id = (prefix: string) => decodeURIComponent(path.slice(prefix.length));

    if (method === 'GET') {
      switch (path) {
        case '/v1/studio': return ok(this.about());
        case '/v1/agents': return ok({ agents: this.agents() });
        case '/v1/events': return ok({ events: this.events(query) });
        case '/v1/logs': return ok({ logs: this.logs(query) });
        case '/v1/metrics': return ok(this.metrics());
        // What the free models served this month, and what that would have cost
        case '/v1/free-models': return ok(this.kernel.models.freeReport());
        case '/v1/workflows': return ok({ workflows: this.workflows() });
        case '/v1/plugins': return ok({ plugins: this.plugins() });
        case '/v1/conversations':
          return this.host.conversations
            ? ok({ conversations: await this.host.conversations.list(limitOf(query, 50)) })
            : refused(404, 'This app keeps no conversations');
      }
      const conversation = path.match(/^\/v1\/conversations\/([^/]+)$/);
      if (conversation && this.host.conversations) {
        const messages = await this.host.conversations.messages(decodeURIComponent(conversation[1]), limitOf(query, 200));
        return messages ? ok({ messages }) : refused(404, 'Conversation not found');
      }
    }

    if (method === 'POST' && path === '/v1/memory/search') return this.memory(request.body);

    // Identities and keys are the kernel's own; a framework app signs users in with `auth`
    if (this.host.kind !== 'framework' && path.startsWith('/v1/permissions/')) {
      if (method === 'GET' && path === '/v1/permissions/identities') return ok({ identities: this.identities() });
      if (method === 'GET' && path === '/v1/permissions/keys') return ok({ keys: this.keys() });
      if (method === 'POST' && path === '/v1/permissions/identities') return this.createIdentity(request.body);
      if (method === 'POST' && path === '/v1/permissions/keys') return this.createKey(request.body);
      if (method === 'DELETE' && path.startsWith('/v1/permissions/keys/')) return this.revokeKey(id('/v1/permissions/keys/'));
    }
    return undefined;
  }

  /** The app, and which of Studio's pages it can fill */
  private about() {
    const status = this.kernel.getStatus();
    const framework = this.host.kind === 'framework';
    return {
      name: this.host.name ?? 'Kernova app',
      ...(this.host.version && { version: this.host.version }),
      kind: this.host.kind ?? 'kernel',
      environment: status.environment,
      packages: { '@kernova/core': installedCoreVersion(), ...this.host.packages },
      providers: status.availableProviders,
      startedAt: new Date(this.startedAt).toISOString(),
      features: [
        'agents', 'events', 'logs', 'memory', 'monitoring', 'plugins', 'free-models',
        ...(this.host.conversations ? ['conversations'] : []),
        ...(!framework || this.kernel.workflows.listDefinitions().length ? ['workflows'] : []),
        ...(framework ? [] : ['permissions']),
      ],
    };
  }

  private agents(): StudioAgent[] {
    if (this.host.agents) return this.host.agents();
    return this.kernel.agentRegistry.list().map((a: any) => ({
      id: a.id,
      name: a.name || a.id,
      ...(a.description && { description: a.description }),
      capabilities: (a.capabilities ?? []).map((c: any) => (typeof c === 'string' ? c : c.name)),
      status: 'active',
      model: a.models?.[0]?.model || 'default',
      ...(a.createdAt && { createdAt: a.createdAt }),
    }));
  }

  // ─── Events ────────────────────────────────────────────────

  private events(query: URLSearchParams) {
    return this.recentEvents({
      category: query.get('category') || undefined,
      severity: query.get('severity') || undefined,
      limit: limitOf(query, 50),
    }).map(e => ({
      id: e.id,
      type: e.eventType,
      category: e.category,
      severity: e.severity,
      message: describeEvent(e),
      data: e.data,
      timestamp: e.timestamp,
    }));
  }

  private logs(query: URLSearchParams) {
    const level = query.get('level') || undefined;
    const limit = limitOf(query, 100);
    // Critical events are errors to a reader of logs
    const severities = level === 'error' ? ['error', 'critical'] : [level];
    return severities
      .flatMap(severity => this.recentEvents({ severity, limit }))
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
      .slice(0, limit)
      .map(e => ({
        id: e.id,
        level: e.severity === 'critical' ? 'error' : e.severity,
        message: describeEvent(e),
        source: e.metadata?.source || e.category || 'kernel',
        traceId: e.correlationId?.slice(0, 8),
        timestamp: e.timestamp,
      }));
  }

  /** Latest first. From the event store, so it includes events from before a restart */
  private recentEvents(filter: { category?: string; severity?: string; limit: number }): KernovaEvent[] {
    const events = this.kernel.events.query({
      ...(filter.category && { category: filter.category as EventCategory }),
      ...(filter.severity && { severity: filter.severity as EventSeverity }),
      limit: filter.limit,
      order: 'desc',
    });
    // Without a store, the bus doesn't filter by severity
    return filter.severity ? events.filter(e => e.severity === filter.severity) : events;
  }

  // ─── Model use ─────────────────────────────────────────────

  private metrics() {
    const status = this.kernel.getStatus();
    const last24h = this.usage();
    const calls = last24h.requests + last24h.failed;
    return {
      // Since this process started
      totalTokens: status.modelUsage?.usage?.totalTokens ?? 0,
      totalRequests: status.modelUsage?.requestCount ?? 0,
      activeAgents: status.registeredAgents,
      pendingTasks: status.activeIntents,
      uptime: Math.floor(process.uptime()),
      // Over the last 24 hours, restarts included
      errorRate: calls ? last24h.failed / calls : 0,
      avgLatency: Math.round(last24h.avgLatencyMs ?? 0),
      last24h,
    };
  }

  private usage(): StudioUsage {
    if (this.usageCache && Date.now() - this.usageCache.at < USAGE_FRESH_MS) return this.usageCache.usage;
    const events = this.kernel.events
      .query({ category: 'model', after: new Date(Date.now() - DAY_MS).toISOString(), limit: USAGE_EVENTS, order: 'desc' });

    const totals = { requests: 0, failed: 0, promptTokens: 0, completionTokens: 0, tokens: 0, costUsd: 0 };
    const all = { ms: 0, timed: 0 };
    const models = new Map<string, { provider: string; model: string; requests: number; failed: number; tokens: number; ms: number; timed: number }>();
    const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
    for (const { eventType, data } of events) {
      if (eventType !== 'model.completed' && eventType !== 'model.failed') continue;
      const provider = String(data?.provider ?? '');
      const model = String(data?.model ?? '');
      const key = `${provider}:${model}`;
      let row = models.get(key);
      if (!row) models.set(key, row = { provider, model, requests: 0, failed: 0, tokens: 0, ms: 0, timed: 0 });
      if (eventType === 'model.failed') {
        totals.failed++;
        row.failed++;
        continue;
      }
      totals.requests++;
      row.requests++;
      totals.tokens += num(data.tokens);
      row.tokens += num(data.tokens);
      totals.promptTokens += num(data.promptTokens);
      totals.completionTokens += num(data.completionTokens);
      totals.costUsd += num(data.costUsd);
      if (typeof data.latencyMs === 'number') {
        all.ms += data.latencyMs; all.timed++;
        row.ms += data.latencyMs; row.timed++;
      }
    }
    const average = ({ ms, timed }: { ms: number; timed: number }) => (timed ? Math.round(ms / timed) : null);
    const usage: StudioUsage = {
      ...totals,
      avgLatencyMs: average(all),
      partial: events.length >= USAGE_EVENTS,
      models: [...models.values()]
        .sort((a, b) => b.requests - a.requests || b.failed - a.failed)
        .map(({ ms, timed, ...row }) => ({ ...row, avgLatencyMs: average({ ms, timed }) })),
    };
    this.usageCache = { at: Date.now(), usage };
    return usage;
  }

  // ─── Memory, tools, workflows ──────────────────────────────

  private async memory(body: StudioRequest['body']): Promise<StudioAnswer> {
    if (!body || typeof body.query !== 'string') return refused(400, 'Missing required field: query');
    const query = body.query.trim();
    const layer = typeof body.layer === 'string' && body.layer ? body.layer : undefined;
    // One user's memories only, when the caller names them
    const owner = typeof body.owner === 'string' && body.owner ? body.owner : undefined;
    if (this.host.searchMemory) {
      return ok({ results: await this.host.searchMemory({ query, layer, owner, limit: 50 }) });
    }
    const found = await this.kernel.memoryEngine.query({
      ...(query && { query }),
      ...(layer && { layers: [layer as MemoryLayer] }),
      ...(owner && { ownerId: owner }),
      limit: 50,
    });
    return ok({ results: found.map(kernelMemory) });
  }

  private plugins() {
    return this.kernel.plugins.list().map(p => ({
      id: p.id,
      name: p.name || p.id,
      version: p.version,
      type: p.type,
      status: 'installed',
      tools: (p.tools ?? []).map(t => ({ id: t.id, name: t.name, description: t.description })),
    }));
  }

  private workflows() {
    const running = new Set(this.kernel.workflows.listRunning().map((r: any) => r.definitionId));
    return this.kernel.workflows.listDefinitions().map((w: any) => ({
      id: w.id,
      name: w.name || w.id,
      description: w.description || '',
      steps: w.steps?.length ?? 0,
      status: running.has(w.id) ? 'active' : 'idle',
      createdAt: w.createdAt,
    }));
  }

  // ─── Identities and keys ───────────────────────────────────

  private identities() {
    return this.kernel.identity.listIdentities().map((i: any) => ({
      id: i.id, name: i.name || i.id, type: i.type || 'user', roles: i.roles || [], createdAt: i.createdAt,
    }));
  }

  private keys() {
    const tokens = (this.host.tokens?.() ?? []).map((token, i) => ({
      id: `gateway-${i + 1}`,
      name: `Gateway token ${i + 1}`,
      // Enough to tell tokens apart, and only of ones long enough to stay secret
      prefix: token.length >= 16 ? `…${token.slice(-4)}` : '…',
      revocable: false,
    }));
    const created = this.kernel.identity.apiKeys.listActive().map(k => ({
      id: k.id, name: k.name, prefix: `${k.prefix}…`, lastUsed: k.lastUsedAt, createdAt: k.createdAt, revocable: true,
    }));
    return [...tokens, ...created];
  }

  private createIdentity(body: StudioRequest['body']): StudioAnswer {
    if (!body?.name) return refused(400, 'Missing required field: name');
    const roles = Array.isArray(body.roles) ? body.roles.map(String) : [];
    try {
      const identity = this.kernel.identity.registerIdentity({
        name: String(body.name),
        type: (body.type as 'user' | 'agent' | 'service') || 'user',
        roles,
      });
      return ok({ id: identity.id, name: identity.name, type: identity.type, roles }, 201);
    } catch (err) {
      return refused(400, (err as Error).message);
    }
  }

  private createKey(body: StudioRequest['body']): StudioAnswer {
    if (!body?.name || !body.ownerId) return refused(400, 'Missing required fields: name, ownerId');
    try {
      const { key, plaintext } = this.kernel.identity.createApiKey({
        name: String(body.name),
        ownerId: String(body.ownerId),
        permissions: Array.isArray(body.permissions) ? body.permissions.map(String) : ['*'],
      });
      // The key itself is only ever returned here
      return ok({ id: key.id, name: key.name, key: plaintext, prefix: key.prefix, createdAt: key.createdAt }, 201);
    } catch (err) {
      return refused(400, (err as Error).message);
    }
  }

  private revokeKey(keyId: string): StudioAnswer {
    if (!keyId) return refused(400, 'Missing key ID');
    return this.kernel.identity.revokeApiKey(keyId) ? ok({ ok: true, id: keyId }) : refused(404, 'API key not found');
  }
}

function kernelMemory(m: any): StudioMemory {
  return {
    id: m.id,
    content: m.content || '',
    layer: m.layer || 'working',
    tags: m.tags || [],
    ...(m.owner && m.owner !== 'system' && { owner: m.owner }),
    relevance: m.relevance ?? 0,
    timestamp: m.createdAt,
  };
}

/** An event for the framework or the gateway to publish about itself */
export function studioEvent(
  fields: { eventType: string; category: EventCategory; severity?: EventSeverity; subjectId: string; source: string; data: Record<string, unknown> },
): KernovaEvent {
  const id = generateId('evt');
  return {
    id,
    eventType: fields.eventType,
    category: fields.category,
    severity: fields.severity ?? 'info',
    timestamp: now(),
    subjectId: fields.subjectId,
    subjectType: fields.category,
    actorId: fields.source,
    correlationId: String(fields.data.threadId ?? id),
    data: fields.data,
    metadata: { schemaVersion: '1.0.0', source: fields.source, environment: process.env.NODE_ENV || 'development' },
  } as KernovaEvent;
}

/** One line a person can read */
export function describeEvent(event: Pick<KernovaEvent, 'eventType' | 'data'>): string {
  const data = (event.data ?? {}) as Record<string, any>;
  const model = [data.provider, data.model].filter(Boolean).join(':');
  const took = typeof data.durationMs === 'number' ? ` in ${duration(data.durationMs)}`
    : typeof data.latencyMs === 'number' ? ` in ${duration(data.latencyMs)}` : '';
  const tokens = typeof data.tokens === 'number' ? ` (${data.tokens.toLocaleString('en-US')} tokens)` : '';
  const short = (value: unknown) => {
    const text = String(value ?? '').split('\n')[0];
    return text.length > 160 ? `${text.slice(0, 159)}…` : text;
  };
  switch (event.eventType) {
    case 'intent.created': return data.textNotKept ? 'New request (its text isn\'t kept)' : `New request: ${short(data.goal)}`;
    case 'intent.planning': return 'Choosing an agent for the request';
    // Sent twice: when the status changes, and with the agent once it starts
    case 'intent.executing': return data.agentId ? 'The agent started on the request' : 'Request handed to an agent';
    case 'intent.completed': return 'Request completed';
    case 'intent.failed': return `Request failed${data.error ? `: ${short(data.error)}` : ''}`;
    case 'agent.registered': return `Agent ready: ${data.name ?? data.agentName ?? data.agentId ?? ''}`;
    case 'agent.request.completed': return `${data.agent} answered${took}${tokens}`;
    case 'agent.request.failed': return `${data.agent} failed${took}: ${short(data.error)}`;
    case 'model.completed': return `${model} answered${took}${tokens}`;
    case 'model.failed': return `${model} failed: ${short(data.reason ?? data.kind)}`;
    case 'model.fallback': return `${data.answeredBy} answered in place of ${data.primaryProvider}`;
    case 'model.recovered': return `${model} is answering again`;
    case 'tool.executed': return `Tool ${toolName(data.toolId)} ran${took}`;
    case 'tool.failed': return `Tool ${toolName(data.toolId)} failed: ${short(data.error)}`;
    case 'agent.tool_call': return `The model asked for ${toolName(data.toolId ?? data.toolName ?? data.tool) || 'a tool'}`;
    case 'memory.stored': return `Memory saved (${data.layer})`;
    case 'plugin.registered': return `Plugin loaded: ${data.name ?? ''}`;
    case 'gateway.started': return `Gateway started on port ${data.port}`;
    case 'gateway.stopped': return 'Gateway stopped';
    case 'kernel.started': return 'App started';
    case 'kernel.stopping': return `App stopping (${data.activeIntents || 0} active requests)`;
    default: return event.eventType;
  }
}

/** The tool as agents list it: `web-search`, not `_kernova_built-in-tools_web-search` */
function toolName(id: unknown): string {
  return String(id ?? '').replace(/^.*built-in-tools[_:]/, '').replace(/^fw_(.+)[_:]\1$/, '$1');
}

function duration(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}
