/**
 * What the `kernova free` page can see and do: the free models' state, the tools' connections and
 * the free keys. The page itself is in free-page.ts.
 *
 * Who may use it: `kernova free` refuses web pages, so a site you visit can't spend your quota or
 * change your settings. Its own page is let in by a code made at each start, which only the
 * terminal shows. On top of that the request must come from this computer, be addressed to it by a
 * local name (a site that points its own domain at 127.0.0.1 is turned away), and, when the
 * browser says where it comes from, come from this page.
 *
 * Nothing here returns a saved key: only its last characters.
 */

import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { createProvider, detectProvidersFromCatalog, FREE_PROVIDERS, type FreeProfile, type FreeProviderInfo, type KernovaKernel } from '@kernova/core';
import { loadEnvFiles, parseEnv, setEnvValues } from './env-file.js';
import { connectTool, disconnectTool, FREE_TOOLS, findTool, readLedger, type ToolContext } from './free-tools.js';
import { freePage } from './free-page.js';

export const UI_CODE_HEADER = 'x-kernova-ui';
const ACTIVITY_KEPT = 100;
const MAX_BODY = 64 * 1024;

/** One request the server answered. Never holds what was asked or answered */
export interface Activity {
  id: number;
  at: number;
  who: string;
  status: number;
  ms: number;
  provider?: string;
  model?: string;
  tokens?: number;
  error?: string;
}

/** How a key did: refused means the provider doesn't accept it; otherwise `problem` is something else */
export interface KeyCheck { ok: boolean; refused?: boolean; problem?: string; ms?: number }

export interface FreeUiOptions {
  kernel: () => KernovaKernel;
  /** Start using changed keys */
  reload: () => void;
  profile: FreeProfile;
  tools: ToolContext;
  /** Where `kernova free` was started: its .env files may hold keys too */
  folder: string;
  /** Names set in the environment before any .env file was read */
  shell: ReadonlySet<string>;
  /** Replaced in tests: the real one sends a request to the provider */
  checkKey?: (provider: string, kernel: KernovaKernel) => Promise<KeyCheck>;
}

/** The free providers someone can set up with a key of their own */
const KEYED: FreeProviderInfo[] = Object.values(FREE_PROVIDERS).filter(p => !p.unofficial && !p.keyless);
/** Every variable that can hold one of their keys, several-keys form included */
export const KEY_NAMES: string[] = KEYED.flatMap(p => p.env.flatMap(name => (/_KEY$/.test(name) ? [name, `${name}S`] : [name])));

export class FreeUi {
  readonly code = randomBytes(18).toString('base64url');
  private readonly activity: Activity[] = [];
  private count = 0;
  private changing: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: FreeUiOptions) {}

  record(entry: Omit<Activity, 'id'>): void {
    this.activity.unshift({ id: ++this.count, ...entry });
    this.activity.length = Math.min(this.activity.length, ACTIVITY_KEPT);
  }

  /** Whether a request comes from the page opened with this start's code */
  allows(req: Pick<IncomingMessage, 'headers' | 'socket'>): boolean {
    const given = req.headers[UI_CODE_HEADER];
    if (typeof given !== 'string' || !fromThisComputer(req)) return false;
    const a = Buffer.from(given);
    const b = Buffer.from(this.code);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
    return req.headers.origin === undefined || req.headers.origin === `http://${req.headers.host}`;
  }

  /** Answers the page and its requests; false for anything else */
  async handle(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    const method = req.method ?? 'GET';
    const page = url.pathname === '/open' || url.pathname.startsWith('/open/')
      || (url.pathname === '/' && String(req.headers.accept ?? '').includes('text/html'));
    if (page && method === 'GET') {
      if (!fromThisComputer(req)) send(res, 403, { error: 'This page opens only on the computer running kernova free' });
      else {
        const nonce = randomBytes(16).toString('base64');
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
          'Referrer-Policy': 'no-referrer',
          'X-Content-Type-Options': 'nosniff',
          'Cross-Origin-Opener-Policy': 'same-origin',
        });
        res.end(freePage(nonce));
      }
      return true;
    }
    if (!url.pathname.startsWith('/ui/')) return false;
    if (!this.allows(req)) {
      send(res, 403, { error: 'Open this page from the terminal running kernova free' });
      return true;
    }
    if (method === 'GET' && url.pathname === '/ui/state') {
      send(res, 200, this.state());
      return true;
    }
    if (method !== 'POST') return false;
    const body = await readJson(req);
    if (!body) {
      send(res, 400, { error: 'The request must be a small JSON object' });
      return true;
    }
    try {
      if (url.pathname === '/ui/tools') send(res, 200, this.changeTool(body));
      else if (url.pathname === '/ui/keys') send(res, 200, await this.inTurn(() => this.saveKey(body)));
      else if (url.pathname === '/ui/keys/remove') send(res, 200, await this.inTurn(async () => this.removeKey(body)));
      else if (url.pathname === '/ui/keys/test') send(res, 200, await this.testKey(body));
      else return false;
    } catch (err) {
      send(res, 400, { error: (err as Error).message });
    }
    return true;
  }

  state(): Record<string, unknown> {
    const { kernel, profile, tools: ctx } = this.options;
    const router = kernel().models;
    const { models, ...totals } = router.freeReport(profile);
    const details = new Map(router.freeList.models().map(m => [`${m.provider}/${m.model}`, m]));
    const setUp = new Set(detectProvidersFromCatalog().map(p => p.id));
    const own = this.ownKeys();
    const connections = readLedger(ctx.home).connections;
    return {
      base: ctx.base,
      profile,
      ...totals,
      models: models.map(m => {
        const d = details.get(`${m.provider}/${m.model}`);
        return {
          ...m,
          providerName: FREE_PROVIDERS[m.provider]?.name ?? m.provider,
          contextTokens: d?.contextTokens,
          tools: d?.tools,
          vision: d?.vision,
          limits: d?.limitsChecked ? d.limits : undefined,
        };
      }),
      providers: KEYED.map(p => ({
        id: p.provider,
        name: p.name,
        signupUrl: p.signupUrl,
        terms: p.terms,
        ready: setUp.has(p.provider),
        models: [...details.values()].filter(m => m.provider === p.provider).length,
        env: p.env.map(name => ({ name, secret: !/ACCOUNT_ID$/.test(name), ...this.whereSet(name, own) })),
      })),
      tools: FREE_TOOLS.map(tool => {
        const connection = connections[tool.id];
        return {
          id: tool.id,
          name: tool.name,
          installed: tool.installed(ctx),
          connected: Boolean(connection),
          ...(connection && connection.base !== ctx.base && { elsewhere: connection.base }),
          files: tool.files(ctx).map(f => (f.startsWith(ctx.home) ? `~${f.slice(ctx.home.length)}` : f).replace(/\\/g, '/')),
          next: tool.next,
        };
      }),
      activity: this.activity,
    };
  }

  // ── Tools ──────────────────────────────────────────────────────────

  private changeTool(body: Record<string, unknown>): Record<string, unknown> {
    const tool = typeof body.id === 'string' ? findTool(body.id) : undefined;
    if (!tool) throw new Error('Unknown tool');
    if (body.action === 'connect') {
      connectTool(tool, this.options.tools);
      return { ok: true, message: `${tool.name} is connected. ${tool.next}` };
    }
    if (body.action === 'disconnect') {
      const notes = disconnectTool(tool.id, this.options.tools.home) ?? [];
      return { ok: true, message: [`${tool.name} is back on its own settings.`, ...notes].join(' ') };
    }
    throw new Error('Unknown action');
  }

  // ── Keys ───────────────────────────────────────────────────────────

  private get envFile(): string {
    return join(this.options.tools.home, '.kernova', '.env');
  }

  private ownKeys(): Record<string, string> {
    return existsSync(this.envFile) ? parseEnv(readFileSync(this.envFile, 'utf-8')) : {};
  }

  /** Where a variable's value comes from, and how it ends: the page can only change those saved here */
  private whereSet(name: string, own: Record<string, string>): { from?: 'environment' | 'here' | 'folder'; ends?: string } {
    const value = process.env[name];
    if (!value) return {};
    const from = this.options.shell.has(name) ? 'environment' : own[name] ? 'here' : 'folder';
    return { from, ...(value.length >= 12 && { ends: value.slice(-4) }) };
  }

  private provider(body: Record<string, unknown>): FreeProviderInfo {
    const info = KEYED.find(p => p.provider === body.provider);
    if (!info) throw new Error('Unknown provider');
    return info;
  }

  private async saveKey(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const info = this.provider(body);
    const values = (body.values ?? {}) as Record<string, unknown>;
    const next: Record<string, string> = {};
    for (const name of info.env) {
      const value = typeof values[name] === 'string' ? (values[name] as string).trim() : '';
      if (!value) {
        if (process.env[name]) continue;
        throw new Error(`${name} is missing`);
      }
      if (!/^[\x21-\x7e]{4,500}$/.test(value)) throw new Error(`${name} has spaces or characters a key can't have: copy it again`);
      if (this.options.shell.has(name)) throw new Error(`${name} is set in your environment, which wins over a saved key: change it there`);
      next[name] = value;
    }
    if (!Object.keys(next).length) throw new Error('Paste a key first');

    // Tried before it's saved, so a key the provider refuses never replaces one that works
    const before = Object.fromEntries(Object.keys(next).map(name => [name, process.env[name]]));
    Object.assign(process.env, next);
    const check = await this.check(info);
    if (check.refused) {
      restore(before);
      return { ok: false, message: `${info.name} doesn't accept this key, so it wasn't saved. ${check.problem ?? ''}`.trim() };
    }
    try {
      mkdirSync(join(this.options.tools.home, '.kernova'), { recursive: true });
      setEnvValues(this.envFile, next);
    } catch (err) {
      restore(before);
      throw new Error(`Couldn't save the key: ${(err as Error).message}`);
    }
    this.options.reload();
    return check.ok
      ? { ok: true, message: `${info.name} works. Its free models are in use now.` }
      : { ok: true, warn: true, message: `The key is saved, but ${info.name} couldn't answer a test just now: ${check.problem}` };
  }

  private removeKey(body: Record<string, unknown>): Record<string, unknown> {
    const info = this.provider(body);
    const own = this.ownKeys();
    const names = info.env.filter(name => own[name] !== undefined);
    if (!names.length) throw new Error(`No ${info.name} key is saved here`);
    setEnvValues(this.envFile, Object.fromEntries(names.map(name => [name, undefined])));
    for (const name of names) if (!this.options.shell.has(name)) delete process.env[name];
    // The folder's own .env files may still have one
    loadEnvFiles(this.options.folder);
    this.options.reload();
    const left = info.env.every(name => process.env[name]);
    return { ok: true, message: left ? `Removed. ${info.name} now uses the key from your environment or this folder's .env.` : `${info.name}'s key is removed.` };
  }

  private async testKey(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const info = this.provider(body);
    const check = await this.check(info);
    return check.ok
      ? { ok: true, message: `${info.name} answered in ${((check.ms ?? 0) / 1000).toFixed(1)}s.` }
      : { ok: false, message: `${info.name} didn't answer: ${check.problem}` };
  }

  private async check(info: FreeProviderInfo): Promise<KeyCheck> {
    const check = await (this.options.checkKey ?? checkFreeKey)(info.provider, this.options.kernel());
    // Some providers repeat the key in their error
    let problem = check.problem;
    for (const name of info.env) {
      const value = process.env[name];
      if (problem && value) problem = problem.split(value).join('(your key)');
    }
    return { ...check, ...(problem && { problem: problem.slice(0, 300) }) };
  }

  /** One key change at a time */
  private inTurn<T>(change: () => Promise<T>): Promise<T> {
    const turn = this.changing.then(change, change);
    this.changing = turn.catch(() => {});
    return turn;
  }
}

/** Sends one short request to a free model of the provider, with the key in the environment */
async function checkFreeKey(provider: string, kernel: KernovaKernel): Promise<KeyCheck> {
  // A free model by name: a provider's default model may be a paid one
  const model = kernel.models.freeList.models().find(m => m.provider === provider)?.model;
  if (!model) return { ok: false, problem: 'the free list has no model of this provider' };
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      createProvider(provider).complete({ model, messages: [{ role: 'user', content: 'Reply with the single word OK.' }], maxTokens: 64 }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('no answer in 30 seconds')), 30_000); }),
    ]);
    return { ok: true, ms: Date.now() - started };
  } catch (err) {
    const { message, status } = err as Error & { status?: number };
    const refused = status === 401 || status === 403 || /api.?key.{0,20}(not valid|invalid|incorrect)|(invalid|incorrect).{0,20}(api.?key|token|credential)|unauthori[sz]ed/i.test(message);
    return { ok: false, refused, problem: message };
  } finally {
    clearTimeout(timer);
  }
}

function restore(values: Record<string, string | undefined>): void {
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

/** From this computer, and addressed to it by a local name */
export function fromThisComputer(req: Pick<IncomingMessage, 'headers' | 'socket'>): boolean {
  const address = req.socket?.remoteAddress ?? '';
  if (!/^(::1|(::ffff:)?127\.)/.test(address)) return false;
  return /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(req.headers.host ?? '');
}

function send(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(data));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > MAX_BODY) return null;
  }
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
