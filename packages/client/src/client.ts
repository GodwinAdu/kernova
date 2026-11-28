/**
 * KernovaClient: talks to a Kernova agent server over HTTP from any JavaScript runtime.
 *
 *   const kernova = new KernovaClient({ baseUrl: 'http://192.168.1.20:4555', getToken });
 *   const reply = await kernova.ask('assistant', 'What is on my calendar today?');
 *   for await (const text of kernova.stream('assistant', 'Plan my week')) render(text);
 *
 * It never needs a model API key: those stay on the server. In apps people install (mobile,
 * desktop, public web), authenticate each user with `getToken` and check the token in your
 * agents' middleware, instead of shipping the server's KERNOVA_API_KEY.
 */

import { parseEventData, readEventData, type ByteStream } from './sse.js';

/** A fetch-compatible function: the global fetch, `expo/fetch`, or a polyfill */
export type FetchLike = (url: string, init: FetchInit) => Promise<ResponseLike>;

export interface FetchInit {
  method: string;
  headers: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
}

/** The parts of a fetch Response the client uses */
export interface ResponseLike {
  ok: boolean;
  status: number;
  /** null when the fetch implementation can't stream (React Native's built-in fetch) */
  body: ByteStream | null;
  text(): Promise<string>;
}

export interface KernovaClientOptions {
  /** Root URL of the Kernova agent server, e.g. http://localhost:4555 */
  baseUrl: string;
  /**
   * The signed-in user's token, sent as `Authorization: Bearer <token>`. Called before every
   * request, so it can read from secure storage or refresh an expired token.
   */
  getToken?: () => string | null | undefined | Promise<string | null | undefined>;
  /** Extra headers sent with every request */
  headers?: Record<string, string>;
  /** fetch implementation (default: the global fetch). On Expo, pass `fetch` from 'expo/fetch' to stream */
  fetch?: FetchLike;
}

export interface SendOptions {
  /** Conversation the message belongs to; the server keeps its history */
  threadId?: string;
  /** Extra context for the agent */
  context?: Record<string, unknown>;
  /** Cancels the request */
  signal?: AbortSignal;
}

export interface AgentReply {
  content: string;
  [key: string]: unknown;
}

export interface Thread {
  id: string;
  title: string;
  agentName?: string;
  messageCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface ThreadMessage {
  id: string;
  threadId?: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  createdAt?: string;
}

export interface HealthStatus {
  status: string;
  name?: string;
  version?: string;
  agents?: Array<{ route: string; name: string }>;
  [key: string]: unknown;
}

/** A failed request: `status` is the HTTP status (0 when the server couldn't be reached) */
export class KernovaError extends Error {
  readonly status: number;
  readonly body?: unknown;

  constructor(message: string, status: number, body?: unknown) {
    super(message);
    this.name = 'KernovaError';
    this.status = status;
    this.body = body;
  }
}

export class KernovaClient {
  readonly baseUrl: string;
  private readonly getToken?: KernovaClientOptions['getToken'];
  private readonly headers: Record<string, string>;
  private readonly fetchImpl: FetchLike;

  constructor(options: KernovaClientOptions) {
    if (!options.baseUrl) throw new Error('KernovaClient: baseUrl is required');
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.getToken = options.getToken;
    this.headers = options.headers ?? {};
    const fetchImpl = options.fetch ?? (typeof fetch === 'function' ? fetch as unknown as FetchLike : undefined);
    if (!fetchImpl) throw new Error('KernovaClient: no fetch available; pass one with the `fetch` option');
    this.fetchImpl = fetchImpl;
  }

  /** Sends a message and waits for the agent's whole reply */
  async ask(agent: string, input: string, options: SendOptions = {}): Promise<AgentReply> {
    const response = await this.request('POST', agentPath(agent), {
      body: { input, threadId: options.threadId, context: options.context },
      signal: options.signal,
    });
    const reply = await readJson(response) as AgentReply;
    return { ...reply, content: typeof reply?.content === 'string' ? reply.content : '' };
  }

  /**
   * Sends a message and yields the agent's reply as it's written, a piece of text at a time.
   * With a fetch that can't stream, the whole reply arrives as one piece.
   */
  async *stream(agent: string, input: string, options: SendOptions = {}): AsyncGenerator<string> {
    const response = await this.request('POST', `${agentPath(agent)}/stream`, {
      body: { input, threadId: options.threadId, context: options.context },
      headers: { Accept: 'text/event-stream' },
      signal: options.signal,
    });
    const events = response.body ? readEventData(response.body) : parseEventData(await response.text());
    for await (const data of events) {
      if (data === '[DONE]') return;
      const text = streamText(data);
      if (text) yield text;
    }
  }

  /** The server's status and agents (needs no token) */
  async health(options: { signal?: AbortSignal } = {}): Promise<HealthStatus> {
    return await readJson(await this.request('GET', '/health', options)) as HealthStatus;
  }

  readonly threads = {
    list: async (): Promise<Thread[]> =>
      ((await readJson(await this.request('GET', '/threads'))) as { threads?: Thread[] }).threads ?? [],

    create: async (options: { title?: string; agentName?: string } = {}): Promise<Thread> =>
      await readJson(await this.request('POST', '/threads', { body: options })) as Thread,

    messages: async (threadId: string, options: { limit?: number; before?: string } = {}): Promise<ThreadMessage[]> => {
      // Built by hand: React Native's URLSearchParams is incomplete
      const query = [
        options.limit ? `limit=${options.limit}` : '',
        options.before ? `before=${encodeURIComponent(options.before)}` : '',
      ].filter(Boolean).join('&');
      const path = `/threads/${encodeURIComponent(threadId)}/messages${query ? `?${query}` : ''}`;
      return ((await readJson(await this.request('GET', path))) as { messages?: ThreadMessage[] }).messages ?? [];
    },

    delete: async (threadId: string): Promise<void> => {
      await this.request('DELETE', `/threads/${encodeURIComponent(threadId)}`);
    },
  };

  private async request(
    method: string,
    path: string,
    options: { body?: unknown; headers?: Record<string, string>; signal?: AbortSignal } = {},
  ): Promise<ResponseLike> {
    const token = await this.getToken?.();
    const headers: Record<string, string> = {
      ...(options.body !== undefined && { 'Content-Type': 'application/json' }),
      ...this.headers,
      ...options.headers,
      ...(token && { Authorization: `Bearer ${token}` }),
    };

    let response: ResponseLike;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        ...(options.body !== undefined && { body: JSON.stringify(options.body) }),
        ...(options.signal && { signal: options.signal }),
      });
    } catch (err) {
      if (isAbort(err)) throw err;
      throw new KernovaError(
        `Couldn't reach the Kernova server at ${this.baseUrl}: ${(err as Error).message}`,
        0,
      );
    }

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      const body = parseJson(text);
      const message = (body as { error?: unknown } | undefined)?.error;
      throw new KernovaError(
        typeof message === 'string' && message ? message : `Kernova server answered ${response.status}${text ? `: ${text.slice(0, 200)}` : ''}`,
        response.status,
        body ?? text,
      );
    }
    return response;
  }
}

/** Whether an error is a cancelled request (AbortController.abort()) */
export function isAbort(err: unknown): boolean {
  return (err as { name?: string })?.name === 'AbortError';
}

function agentPath(agent: string): string {
  return `/agents/${encodeURIComponent(agent)}`;
}

async function readJson(response: ResponseLike): Promise<unknown> {
  const text = await response.text();
  return text ? parseJson(text) ?? text : {};
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The text in one stream event; an error event throws */
function streamText(data: string): string {
  const parsed = parseJson(data) as {
    error?: unknown;
    content?: unknown;
    choices?: Array<{ delta?: { content?: unknown } }>;
  } | undefined;
  if (parsed === undefined || parsed === null || typeof parsed !== 'object') return data;
  if (parsed.error) {
    const message = typeof parsed.error === 'string' ? parsed.error : JSON.stringify(parsed.error);
    throw new KernovaError(message, 500, parsed);
  }
  const content = parsed.choices?.[0]?.delta?.content ?? parsed.content;
  return typeof content === 'string' ? content : '';
}
