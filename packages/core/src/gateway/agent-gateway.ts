/**
 * Kernova Agent Gateway
 *
 * HTTP server that exposes agents as API services:
 * - POST /v1/chat/completions (OpenAI-compatible)
 * - POST /v1/intents (native intent API)
 * - POST /hooks/:path (webhook routing)
 * - GET /health
 * - Token-based auth
 * - Rate limiting integration
 * - CORS support
 *
 * Inspired by OpenClaw's gateway/server.ts
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import type { KernovaId, KernovaEvent } from '@kernova/types';
import type { EventBus } from '../events/event-bus.js';
import type { KernovaKernel } from '../kernel.js';
import { generateId, now } from '../utils.js';
import { StudioApi } from './studio-api.js';
import { isModelApiPath, MODEL_API_PREFIX, ModelApi, type ModelApiOptions } from './model-api/index.js';

export interface GatewayAuthConfig {
  /** Bearer tokens that grant access (default: KERNOVA_API_KEY from the environment, if set) */
  tokens?: string[];
  /**
   * Allow unauthenticated access. For local development only: anyone who can reach
   * the port can run agents. Browser requests are still refused unless their origin
   * is allowed by `cors`.
   */
  allowAnonymous?: boolean;
}

export interface GatewayConfig {
  port?: number;                 // default: 3000
  host?: string;                 // default: '127.0.0.1'
  auth?: GatewayAuthConfig;
  /** CORS: false sends no CORS headers, true allows any origin, or list the allowed origins */
  cors?: boolean | string[];     // default: false
  /** Request body size limit in bytes */
  maxBodyBytes?: number;         // default: 1MB
  /**
   * The model API under /models: the app's models in OpenAI, Anthropic, Gemini and Ollama
   * formats, so tools like Claude Code can use them. Off by default: it spends the app's model
   * keys and free quota, for anyone with a gateway token
   */
  models?: boolean | ModelApiOptions;
}

const DEFAULT_CONFIG: Required<GatewayConfig> = {
  port: 3000,
  host: '127.0.0.1',
  auth: {},
  cors: false,
  maxBodyBytes: 1_048_576,
  models: false,
};

export class AgentGateway {
  private readonly kernel: KernovaKernel;
  private readonly eventBus: EventBus;
  private config: Required<GatewayConfig>;
  private server: ReturnType<typeof createServer> | null = null;
  private running = false;
  private readonly studio: StudioApi;

  constructor(kernel: KernovaKernel, eventBus: EventBus, config?: GatewayConfig) {
    this.kernel = kernel;
    this.eventBus = eventBus;
    this.config = { ...DEFAULT_CONFIG, ...config, auth: { ...config?.auth } } as Required<GatewayConfig>;
    this.studio = new StudioApi(kernel, { tokens: () => this.tokens() });
  }

  /**
   * Start the HTTP gateway server.
   * Requires `auth.tokens` (or KERNOVA_API_KEY), unless `auth.allowAnonymous` is set.
   *
   * @param config - Overrides for the configuration given to the constructor
   */
  async start(config?: GatewayConfig): Promise<void> {
    if (this.running) return;

    if (config) {
      this.config = { ...this.config, ...config, auth: { ...this.config.auth, ...config.auth } };
    }
    if (!this.config.auth.allowAnonymous && this.tokens().length === 0) {
      throw new Error(
        'AgentGateway has no authentication configured. Pass auth.tokens or set KERNOVA_API_KEY. ' +
        'For local development only, set auth.allowAnonymous: true.',
      );
    }

    this.server = createServer((req, res) => this.handleRequest(req, res));

    return new Promise((resolve, reject) => {
      this.server!.listen(this.config.port, this.config.host, () => {
        this.running = true;
        this.emitEvent('gateway.started', 'gateway', {
          port: this.config.port,
          host: this.config.host,
        });
        resolve();
      });
      this.server!.on('error', reject);
    });
  }

  /**
   * Stop the gateway server.
   */
  async stop(): Promise<void> {
    if (!this.running || !this.server) return;
    return new Promise((resolve) => {
      this.server!.close(() => {
        this.running = false;
        this.emitEvent('gateway.stopped', 'gateway', {});
        resolve();
      });
    });
  }

  get port(): number { return this.config.port; }
  get isRunning(): boolean { return this.running; }

  // ─── Request Handling ──────────────────────────────────────

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = req.url ?? '/';
    const method = req.method ?? 'GET';
    const [pathname, queryString] = url.split('?');
    const origin = req.headers.origin;

    // CORS
    if (this.config.cors) {
      if (origin && this.originAllowed(origin)) {
        res.setHeader('Access-Control-Allow-Origin', this.config.cors === true ? '*' : origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-api-key, x-goog-api-key, anthropic-version, anthropic-beta');
      }
      if (method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    }

    // Webhook routes with a secret are authenticated by their signature instead of a token
    const signedWebhook = method === 'POST' && pathname.startsWith('/hooks/')
      && this.kernel.webhooks.isSignedRoute(method, pathname);

    if (!signedWebhook) {
      // Without a token, a web page the developer visits could call the gateway from their
      // browser (including through DNS rebinding). Browsers always send Origin, so refuse
      // browser requests from origins that CORS doesn't allow.
      if (this.config.auth.allowAnonymous && origin && !this.originAllowed(origin)) {
        this.sendJson(res, 403, { error: 'Origin not allowed' });
        return;
      }
      if (!this.authenticate(req, isModelApiPath(pathname))) {
        this.sendJson(res, 401, { error: 'Unauthorized' });
        return;
      }
    }

    try {
      const query = new URLSearchParams(queryString || '');

      const modelApi = this.modelApi();
      if (modelApi && isModelApiPath(pathname)) {
        await this.handleModelApi(modelApi, req, res, method, pathname, query);
      } else if (pathname === '/health' && method === 'GET') {
        await this.handleHealth(res);
      } else if (pathname === '/v1/intents' && method === 'POST') {
        await this.handleIntentSubmit(req, res);
      } else if (pathname === '/v1/chat/completions' && method === 'POST') {
        await this.handleChatCompletion(req, res);
      } else if (pathname?.startsWith('/hooks/') && method === 'POST') {
        await this.handleWebhook(req, res, pathname);
      } else {
        // Studio's pages, and everything else that reads the runtime
        const answer = await this.studio.handle({
          method, path: pathname, query, body: method === 'POST' ? await this.readBody(req) : undefined,
        });
        this.sendJson(res, answer?.status ?? 404, answer?.body ?? { error: 'Not found' });
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.sendJson(res, 500, { error: msg });
    }
  }

  private async handleHealth(res: ServerResponse): Promise<void> {
    const status = this.kernel.getStatus();
    this.sendJson(res, 200, {
      status: 'ok',
      running: status.running,
      agents: status.registeredAgents,
      activeIntents: status.activeIntents,
    });
  }

  private async handleIntentSubmit(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await this.readBody(req);
    if (!body || !body.goal) {
      this.sendJson(res, 400, { error: 'Missing required field: goal' });
      return;
    }

    // `agent`: the id or name of the agent to answer (default: the one that fits best)
    const metadata = { ...(body.metadata as Record<string, unknown> | undefined) };
    if (body.agent) {
      const agent = this.kernel.agentRegistry.list().find(a => a.id === body.agent || a.name === body.agent);
      if (!agent) {
        this.sendJson(res, 404, { error: `Agent "${String(body.agent)}" not found` });
        return;
      }
      metadata.targetAgent = agent.id;
    }

    const intent = await this.kernel.submit({
      goal: String(body.goal),
      intentType: (body.type as 'query' | 'action') ?? undefined,
      priority: (body.priority as 'low' | 'medium' | 'high' | 'critical') ?? undefined,
      owner: body.owner as string | undefined,
      metadata,
    });

    this.sendJson(res, 200, {
      id: intent.id,
      status: intent.intentStatus,
      result: intent.result,
    });
  }

  private async handleChatCompletion(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await this.readBody(req);
    if (!body || !body.messages || !Array.isArray(body.messages)) {
      this.sendJson(res, 400, { error: 'Missing required field: messages' });
      return;
    }

    // Extract the last user message as the goal
    const lastUserMsg = [...body.messages].reverse().find((m: { role: string }) => m.role === 'user');
    if (!lastUserMsg) {
      this.sendJson(res, 400, { error: 'No user message found' });
      return;
    }

    const intent = await this.kernel.submit({
      goal: lastUserMsg.content,
      intentType: 'query',
      priority: 'medium',
    });

    // OpenAI-compatible response format
    this.sendJson(res, 200, {
      id: `chatcmpl-${intent.id}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: 'kernova',
      choices: [{
        index: 0,
        message: {
          role: 'assistant',
          content: intent.result?.summary ?? '',
        },
        finish_reason: intent.result?.success ? 'stop' : 'error',
      }],
      usage: {
        prompt_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0,
      },
    });
  }

  private _modelApi?: { options: GatewayConfig['models']; api: ModelApi };

  /** The model API, when the `models` option turns it on */
  private modelApi(): ModelApi | undefined {
    const options = this.config.models;
    if (!options) return undefined;
    if (this._modelApi?.options !== options) {
      this._modelApi = { options, api: new ModelApi(this.kernel.models, options === true ? {} : options) };
    }
    return this._modelApi.api;
  }

  private async handleModelApi(api: ModelApi, req: IncomingMessage, res: ServerResponse, method: string, pathname: string, query: URLSearchParams): Promise<void> {
    let body: Record<string, unknown> | null = null;
    let bytes: Buffer | undefined;
    if (method === 'POST') {
      const read = await this.readRawBytes(req, api.maxBodyBytes);
      if (read === null) {
        this.sendJson(res, 413, { error: 'Request body too large' });
        return;
      }
      bytes = read;
      try {
        const parsed = JSON.parse(read.toString('utf-8'));
        body = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
      } catch {
        body = null;
      }
    }
    const handled = await api.handle({ method, path: pathname.slice(MODEL_API_PREFIX.length), query, body, raw: bytes, headers: req.headers }, res);
    if (!handled) this.sendJson(res, 404, { error: 'Not found' });
  }

  private async handleWebhook(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    const rawBody = await this.readRawBody(req);
    if (rawBody === null) {
      this.sendJson(res, 413, { error: 'Request body too large' });
      return;
    }
    let body: unknown = rawBody;
    try {
      body = JSON.parse(rawBody);
    } catch {
      // Not JSON (e.g. form-encoded); pass the text through
    }
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(req.headers)) {
      if (typeof value === 'string') headers[key] = value;
    }

    const result = await this.kernel.webhooks.handle({
      method: 'POST',
      path,
      headers,
      body,
      rawBody,
    });

    if (result.matched) {
      this.sendJson(res, result.error ? 400 : 200, { ok: !result.error, error: result.error });
    } else {
      this.sendJson(res, 404, { error: 'No matching webhook route' });
    }
  }

  // ─── Helpers ───────────────────────────────────────────────

  private tokens(): string[] {
    if (this.config.auth.tokens) return this.config.auth.tokens.filter(Boolean);
    return process.env.KERNOVA_API_KEY ? [process.env.KERNOVA_API_KEY] : [];
  }

  private originAllowed(origin: string): boolean {
    const { cors } = this.config;
    return cors === true || (Array.isArray(cors) && cors.includes(origin));
  }

  /** `keyHeaders`: also take the token from x-api-key or x-goog-api-key (Anthropic and Gemini clients send it there) */
  private authenticate(req: IncomingMessage, keyHeaders = false): boolean {
    if (this.config.auth.allowAnonymous) return true;

    const authHeader = req.headers.authorization;
    const fromHeader = (name: string) => {
      const value = req.headers[name];
      return typeof value === 'string' && value ? value : undefined;
    };
    const given = authHeader?.startsWith('Bearer ')
      ? authHeader.slice(7)
      : keyHeaders ? fromHeader('x-api-key') ?? fromHeader('x-goog-api-key') : undefined;
    if (!given) return false;

    const token = Buffer.from(given);
    return this.tokens().some((t) => {
      const expected = Buffer.from(t);
      return expected.length === token.length && timingSafeEqual(expected, token);
    });
  }

  private async readBody(req: IncomingMessage): Promise<Record<string, unknown> | null> {
    const raw = await this.readRawBody(req);
    if (raw === null) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  private async readRawBody(req: IncomingMessage, limit = this.config.maxBodyBytes): Promise<string | null> {
    const bytes = await this.readRawBytes(req, limit);
    return bytes === null ? null : bytes.toString('utf-8');
  }

  /** The body's bytes, or null when it's over `limit` or the request failed */
  private async readRawBytes(req: IncomingMessage, limit = this.config.maxBodyBytes): Promise<Buffer | null> {
    return new Promise((resolve) => {
      const chunks: Buffer[] = [];
      let size = 0;

      req.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > limit) {
          resolve(null);
          return;
        }
        chunks.push(chunk);
      });

      // `limit`, not the gateway's own: the model API takes bodies over the 1 MB other routes take
      req.on('end', () => {
        resolve(size > limit ? null : Buffer.concat(chunks));
      });

      req.on('error', () => resolve(null));
    });
  }

  private sendJson(res: ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  }

  private emitEvent(eventType: string, subjectId: string, data: Record<string, unknown>): void {
    this.eventBus.publish({
      id: generateId('evt'),
      eventType,
      category: 'system',
      severity: 'info',
      timestamp: now(),
      subjectId,
      subjectType: 'gateway',
      actorId: 'agent-gateway',
      correlationId: subjectId,
      data,
      metadata: { schemaVersion: '1.0.0', source: 'agent-gateway', environment: 'runtime' },
    });
  }
}
