/**
 * What Studio reads from the running app.
 *
 * `kernova studio` serves these pages and forwards their calls to the app, adding its key.
 */

declare global {
  interface Window {
    /** Set by `kernova studio` when it serves the static export: the path of its proxy to the app */
    __KERNOVA_GATEWAY__?: string;
  }
}

const API_URL =
  (typeof window !== 'undefined' && window.__KERNOVA_GATEWAY__) ||
  process.env.NEXT_PUBLIC_KERNOVA_URL ||
  'http://localhost:3000';

/** Through `kernova studio`'s proxy (a relative path), which adds the app's key itself */
const VIA_PROXY = API_URL.startsWith('/');

/** For `npm run dev` against a gateway directly (exposes the token to the browser: local use only) */
const DEV_TOKEN = process.env.NEXT_PUBLIC_KERNOVA_TOKEN;

const headers: Record<string, string> = VIA_PROXY
  ? { 'X-Kernova-Studio': '1' }
  : DEV_TOKEN ? { Authorization: `Bearer ${DEV_TOKEN}` } : {};

async function request<T>(path: string, options?: { method: string; body?: unknown }): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: options?.method ?? 'GET',
    headers: { ...headers, ...(options?.body !== undefined && { 'Content-Type': 'application/json' }) },
    ...(options?.body !== undefined && { body: JSON.stringify(options.body) }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.message ?? body?.error ?? `The app answered ${res.status}`);
  return body as T;
}

const queryOf = (params: Record<string, string | number | undefined>) => {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== '') query.set(key, String(value));
  return query.toString();
};

// ─── The connection ─────────────────────────────────────────

export interface Connection {
  status: 'connecting' | 'ready' | 'offline' | 'token' | 'old' | 'closed';
  url?: string;
  name?: string;
  message?: string;
}

export interface About {
  name: string;
  version?: string;
  kind: 'framework' | 'kernel';
  environment: string;
  packages: Record<string, string>;
  providers: string[];
  startedAt: string;
  features: string[];
}

export async function fetchConnection(): Promise<Connection> {
  if (!VIA_PROXY) {
    try {
      const about = await fetchAbout();
      return { status: 'ready', url: API_URL, name: about.name };
    } catch (err) {
      return { status: 'offline', url: API_URL, message: (err as Error).message };
    }
  }
  try {
    const res = await fetch('/__studio/status', { headers });
    return await res.json() as Connection;
  } catch {
    // `kernova studio` itself was stopped
    return { status: 'closed' };
  }
}

export const fetchAbout = () => request<About>('/v1/studio');

// ─── Reads ──────────────────────────────────────────────────

export const fetchAgents = () => request<{ agents: Agent[] }>('/v1/agents').then(r => r.agents);
export const fetchMetrics = () => request<Metrics>('/v1/metrics');
export const fetchFreeReport = () => request<FreeReport>('/v1/free-models');
export const fetchWorkflows = () => request<{ workflows: Workflow[] }>('/v1/workflows').then(r => r.workflows);
export const fetchPlugins = () => request<{ plugins: Plugin[] }>('/v1/plugins').then(r => r.plugins);
export const fetchConversations = () => request<{ conversations: Conversation[] }>('/v1/conversations?limit=100').then(r => r.conversations);
export const fetchMessages = (id: string) => request<{ messages: Message[] }>(`/v1/conversations/${encodeURIComponent(id)}`).then(r => r.messages);
export const fetchEvents = (params: { category?: string; severity?: string; limit?: number }) =>
  request<{ events: KernovaEvent[] }>(`/v1/events?${queryOf(params)}`).then(r => r.events);
export const fetchLogs = (params: { level?: string; limit?: number }) =>
  request<{ logs: LogEntry[] }>(`/v1/logs?${queryOf(params)}`).then(r => r.logs);
/** Memories containing the text; the latest ones for an empty text */
export const searchMemory = (query: string, layer?: string) =>
  request<{ results: MemoryEntry[] }>('/v1/memory/search', { method: 'POST', body: { query, layer } }).then(r => r.results);
export const fetchIdentities = () => request<{ identities: Identity[] }>('/v1/permissions/identities').then(r => r.identities);
export const fetchApiKeys = () => request<{ keys: ApiKey[] }>('/v1/permissions/keys').then(r => r.keys);

// ─── Actions ────────────────────────────────────────────────

/** Asks an agent (by id; the best fit without one) and waits for its answer */
export async function askAgent(goal: string, agent?: string): Promise<{ answer: string; ok: boolean }> {
  const result = await request<{ status: string; result?: { content?: unknown; summary?: unknown } }>('/v1/intents', {
    method: 'POST', body: { goal, ...(agent && { agent }) },
  });
  const text = result.result?.content ?? result.result?.summary ?? '';
  return { answer: typeof text === 'string' ? text : JSON.stringify(text, null, 2), ok: result.status !== 'failed' };
}

export const createIdentity = (data: { name: string; type: Identity['type']; roles?: string[] }) =>
  request<Identity>('/v1/permissions/identities', { method: 'POST', body: data });
export const createApiKey = (data: { name: string; ownerId: string }) =>
  request<{ key: string }>('/v1/permissions/keys', { method: 'POST', body: data });
export const revokeApiKey = (id: string) =>
  request<{ ok: boolean }>(`/v1/permissions/keys/${encodeURIComponent(id)}`, { method: 'DELETE' });

// ─── Types ──────────────────────────────────────────────────

export interface Agent {
  id: string;
  name: string;
  description?: string;
  capabilities: string[];
  status: string;
  model: string;
  tools?: string[];
  requests24h?: number;
  failed24h?: number;
}

export interface Conversation {
  id: string;
  title: string;
  agentName?: string;
  messageCount: number;
  ownerId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Message {
  id: string;
  role: string;
  content: string;
  createdAt: string;
}

export interface KernovaEvent {
  id: string;
  type: string;
  category: string;
  severity: string;
  message: string;
  data?: Record<string, unknown>;
  timestamp: string;
}

export interface MemoryEntry {
  id: string;
  content: string;
  layer: string;
  tags: string[];
  owner?: string;
  relevance: number;
  timestamp: string;
}

export interface Metrics {
  activeAgents: number;
  pendingTasks: number;
  uptime: number;
  errorRate: number;
  last24h: {
    requests: number;
    failed: number;
    promptTokens: number;
    completionTokens: number;
    tokens: number;
    costUsd: number;
    avgLatencyMs: number | null;
    partial: boolean;
    models: Array<{ provider: string; model: string; requests: number; failed: number; tokens: number; avgLatencyMs: number | null }>;
  };
}

export interface FreeReport {
  month: string;
  requests: number;
  tokens: number;
  savedUsd: number;
  costPerMillionTokens: number;
  models: Array<{
    provider: string;
    model: string;
    name: string;
    tier: 'free' | 'trial' | 'keyless';
    today: { requests: number; tokens: number };
    month: { requests: number; tokens: number };
    usedFraction: number | null;
    sharedLimits?: boolean;
  }>;
}

export interface Workflow {
  id: string;
  name: string;
  description: string;
  steps: number;
  status: 'active' | 'idle';
}

export interface Plugin {
  id: string;
  name: string;
  version: string;
  type: string;
  tools: Array<{ id: string; name: string; description: string }>;
}

export interface Identity {
  id: string;
  name: string;
  type: 'user' | 'agent' | 'service';
  roles: string[];
  createdAt?: string;
}

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  lastUsed?: string;
  createdAt?: string;
  revocable: boolean;
}

export interface LogEntry {
  id: string;
  level: string;
  message: string;
  source: string;
  traceId?: string;
  timestamp: string;
}
