/**
 * kernova free
 *
 * Free AI models on this computer, behind one local address that speaks the OpenAI, Anthropic,
 * Gemini and Ollama APIs, so Claude Code, Cursor, an OpenAI SDK or an Ollama client can use them.
 * No project needed: keys come from the environment, ~/.kernova/.env and the folder's .env files.
 * Kernova's free chain picks the model and moves on when one is busy or used up.
 *
 * Usage:
 *   kernova free                   http://127.0.0.1:4141
 *   kernova free --port 8080
 *   kernova free --profile fast    smart (default), fast or tools
 *   kernova free --open            also open its page in the browser (or press o)
 *   kernova free --host 0.0.0.0 --token <secret>   reachable from other machines (token required)
 *
 *   kernova free connect [tool...]    point Claude Code, Codex, Continue, OpenCode, Aider or Cline at it
 *   kernova free disconnect [tool...] put their settings back
 *   kernova free status               what is connected, and whether the server is running
 *   kernova free run <tool> [args]    start a tool on the free models for one session
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import {
  detectProvidersFromCatalog,
  FREE_PROFILES,
  FREE_PROVIDERS,
  KernovaKernel,
  ModelApi,
  MODEL_API_PREFIX,
  type FreeProfile,
  type ModelApiAnswer,
} from '@kernova/core';
import { loadEnvFiles } from '../env-file.js';
import { printBanner, paint } from '../ui.js';
import { box, statusLine, seconds } from '../dev-ui.js';
import { compact, money } from '../free-savings.js';
import { FreeUi, KEY_NAMES, type FreeUiOptions } from '../free-ui.js';
import { openInBrowser } from '../open-browser.js';
import { connectedTools } from '../free-tools.js';
import { FREE_SUBCOMMANDS, handleFreeTools } from './free-connect.js';

export interface FreeOptions {
  port: number;
  host: string;
  profile: FreeProfile;
  token?: string;
  /** Open the page in the browser at start */
  open?: boolean;
  help?: boolean;
}

export function parseFreeArgs(args: string[], env: NodeJS.ProcessEnv = process.env): FreeOptions {
  const options: FreeOptions = { port: Number(env.KERNOVA_FREE_PORT) || 4141, host: '127.0.0.1', profile: 'smart', token: env.KERNOVA_FREE_TOKEN || undefined };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const value = () => {
      const next = args[++i];
      if (next === undefined) throw new Error(`${arg} needs a value`);
      return next;
    };
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--open') options.open = true;
    else if (arg === '--port' || arg === '-p') {
      const port = Number(value());
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('--port takes a number from 1 to 65535');
      options.port = port;
    } else if (arg === '--host') options.host = value();
    else if (arg === '--token') options.token = value();
    else if (arg === '--profile') {
      const profile = value() as FreeProfile;
      if (!FREE_PROFILES.includes(profile)) throw new Error(`--profile takes ${FREE_PROFILES.join(', ')}`);
      options.profile = profile;
    } else throw new Error(`Unknown option: ${arg}`);
  }
  if (!isLoopback(options.host) && !options.token) {
    throw new Error(`--host ${options.host} lets other machines use your keys: add --token <secret> (or KERNOVA_FREE_TOKEN)`);
  }
  return options;
}

function isLoopback(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

/** The token a client sent, in any of the ways the four APIs send keys */
export function tokenOf(req: Pick<IncomingMessage, 'headers' | 'url'>): string | undefined {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && /^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '').trim();
  for (const name of ['x-api-key', 'x-goog-api-key']) {
    const value = req.headers[name];
    if (typeof value === 'string' && value) return value.trim();
  }
  return new URL(req.url ?? '/', 'http://local').searchParams.get('key') ?? undefined;
}

function sameToken(given: string | undefined, expected: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The model API path for a request: tools call the root (/v1/messages); /models/... works too */
export function apiPath(pathname: string): string {
  return pathname === MODEL_API_PREFIX || pathname.startsWith(`${MODEL_API_PREFIX}/`) ? pathname.slice(MODEL_API_PREFIX.length) || '/' : pathname;
}

export interface FreeServer {
  base: string;
  /** The address that opens its page: holds this start's code */
  page: string;
  /** The kernel in use now: changing a key on the page makes a new one */
  kernel(): KernovaKernel;
  /** The free providers with a key set up */
  keyed: string[];
  /** How many free models can answer */
  usable: number;
  close(): Promise<void>;
}

/** Start the local free model server. `log` prints a line per request (default: yes). */
export async function startFreeServer(options: FreeOptions, { log = true, checkKey }: { log?: boolean } & Pick<FreeUiOptions, 'checkKey'> = {}): Promise<FreeServer> {
  // Keys: the environment first, then ~/.kernova/.env, then this folder's .env files
  const kernovaHome = join(homedir(), '.kernova');
  const shell = new Set(KEY_NAMES.filter(name => process.env[name]));
  loadEnvFiles(kernovaHome, process.env, ['.env']);
  loadEnvFiles(resolve(process.cwd()));

  const newKernel = () => new KernovaKernel({
    // Personal use on this computer: keyless providers are allowed, as while developing
    environment: 'development',
    dataDir: join(kernovaHome, 'free'),
    models: { default: { provider: 'free', model: options.profile } },
  });
  let kernel = newKernel();
  let api = new ModelApi(kernel.models);
  const ui = new FreeUi({
    kernel: () => kernel,
    // Requests being answered finish on the kernel they started with
    reload: () => {
      kernel = newKernel();
      api = new ModelApi(kernel.models);
    },
    profile: options.profile,
    tools: { home: homedir(), env: process.env, base: baseOf({ host: isLoopback(options.host) ? options.host : '127.0.0.1', port: options.port }), token: options.token ?? 'kernova' },
    folder: resolve(process.cwd()),
    shell,
    ...(checkKey && { checkKey }),
  });

  const setUp = new Set(detectProvidersFromCatalog().map(p => p.id));
  const keyed = Object.values(FREE_PROVIDERS).filter(p => !p.keyless && !p.unofficial && setUp.has(p.provider));
  const usable = kernel.models.freeReport().models;

  const server = createServer((req, res) => {
    void serve(req, res).catch(err => {
      if (!res.headersSent) json(res, 500, { error: (err as Error).message });
      else res.end();
    });
  });

  const serve = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://local');
    const method = req.method ?? 'GET';

    if (await ui.handle(req, res, url)) return;
    // Its own page may use the models (Try it). Any other web page could spend your free quota
    const ownPage = ui.allows(req);
    if (req.headers.origin && !ownPage) {
      json(res, 403, { error: 'kernova free answers tools on this computer, not web pages' });
      return;
    }
    if (options.token && !ownPage && !sameToken(tokenOf(req), options.token)) {
      json(res, 401, { error: 'Unauthorized: send the token as a Bearer token or x-api-key' });
      return;
    }

    if (method === 'GET' && (url.pathname === '/' || url.pathname === '/health')) {
      json(res, 200, { status: 'ok', name: 'kernova free', profile: options.profile, ...kernel.models.freeReport() });
      return;
    }
    if (method === 'GET' && (url.pathname === '/free-models' || url.pathname === '/v1/free-models')) {
      json(res, 200, kernel.models.freeReport());
      return;
    }

    let body: Record<string, unknown> | null = null;
    if (method === 'POST') {
      const raw = await readBody(req, api.maxBodyBytes);
      if (raw === null) {
        json(res, 413, { error: 'Request body too large' });
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        body = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
      } catch {
        body = null;
      }
    }

    const since = Date.now();
    let answer: ModelApiAnswer = {};
    res.on('finish', () => {
      if (method !== 'POST') return;
      const who = ownPage ? 'Try it' : clientName(String(req.headers['user-agent'] ?? ''));
      // Counting tokens asks no model
      if (!url.pathname.endsWith('/count_tokens')) ui.record({ at: since, who, status: res.statusCode, ms: Date.now() - since, ...answer });
      if (!log) return;
      const mark = res.statusCode < 400 ? paint.green('✓') : paint.red('✗');
      console.log(`  ${paint.dim(new Date().toTimeString().slice(0, 8))} ${mark} ${apiPath(url.pathname).padEnd(24)} ${paint.dim(`${[who, answer.model && `${answer.provider}:${answer.model}`, res.statusCode].filter(Boolean).join(' · ')} · ${seconds(Date.now() - since)}`)}`);
    });
    const handled = await api.handle({ method, path: apiPath(url.pathname), query: url.searchParams, body, headers: req.headers, onAnswer: a => { answer = a; } }, res);
    if (!handled) json(res, 404, { error: `Not found: ${method} ${url.pathname}` });
  };

  await new Promise<void>((resolveListen, reject) => {
    server.once('error', (err: NodeJS.ErrnoException) => {
      reject(err.code === 'EADDRINUSE' ? new Error(`Port ${options.port} is in use: try --port ${options.port + 1}`) : err);
    });
    server.listen(options.port, options.host, () => resolveListen());
  });

  const base = baseOf(options);
  return {
    base,
    page: `${options.host === '0.0.0.0' ? `http://127.0.0.1:${options.port}` : base}/open/${ui.code}`,
    kernel: () => kernel,
    keyed: keyed.map(p => p.name),
    usable: usable.length,
    close: async () => {
      server.close();
      // The page keeps a connection open, which would go on being answered
      server.closeAllConnections();
      await kernel.stop().catch(() => {});
    },
  };
}

/** A tool's name from its User-Agent, as people know it */
export function clientName(userAgent: string): string {
  const id = userAgent.split(/[\s/]/)[0];
  const known: Array<[RegExp, string]> = [
    [/^claude-cli/i, 'Claude Code'], [/^codex/i, 'Codex'], [/opencode/i, 'OpenCode'], [/cline/i, 'Cline'], [/continue/i, 'Continue'], [/aider|litellm/i, 'Aider'],
  ];
  return known.find(([pattern]) => pattern.test(userAgent))?.[1] ?? (id.slice(0, 40) || 'client');
}

/** The address tools use for a server started with these options */
export function baseOf(options: Pick<FreeOptions, 'host' | 'port'>): string {
  const host = options.host.includes(':') ? `[${options.host}]` : options.host === '0.0.0.0' ? '127.0.0.1' : options.host;
  return `http://${host}:${options.port}`;
}

export async function handleFree(args: string[]): Promise<void> {
  if (args[0] && (FREE_SUBCOMMANDS as readonly string[]).includes(args[0])) {
    await handleFreeTools(args[0], args.slice(1));
    return;
  }
  const options = parseFreeArgs(args);
  if (options.help) {
    printFreeHelp();
    return;
  }

  const started = Date.now();
  printBanner('free');
  const { base, page, kernel, keyed, usable, close } = await startFreeServer(options);
  const connected = connectedTools(homedir());

  const token = options.token ?? 'kernova';
  console.log(statusLine('ok', 'free', `ready in ${seconds(Date.now() - started)}`, `${usable} free model${usable === 1 ? '' : 's'} · profile ${options.profile}`));
  if (!keyed.length) {
    console.log(statusLine('warn', 'keys', 'no free keys: keyless models only (weak, not private)', 'a free key: kernova models free'));
  } else {
    console.log(statusLine('ok', 'keys', keyed.join(', ')));
  }
  if (connected.length) {
    const moved = connected.filter(c => c.connection.base !== base);
    console.log(statusLine(moved.length ? 'warn' : 'ok', 'tools', `connected: ${connected.map(c => c.tool.name).join(', ')}`,
      moved.length ? `set up for ${moved[0].connection.base}: kernova free connect ${moved.map(c => c.tool.id).join(' ')}` : undefined));
  }
  const win = process.platform === 'win32';
  const claude = win
    ? `$env:ANTHROPIC_BASE_URL="${base}"; $env:ANTHROPIC_AUTH_TOKEN="${token}"; claude`
    : `ANTHROPIC_BASE_URL=${base} ANTHROPIC_AUTH_TOKEN=${token} claude`;
  console.log('');
  for (const line of box([
    ['Address', paint.cyan(base)],
    ['OpenAI', `base URL ${base}/v1 · key: ${options.token ? 'your token' : 'any'}`],
    ['Anthropic', `base URL ${base}`],
    ['Ollama', `host ${base}`],
    ['Gemini', `base URL ${base}`],
  ])) console.log(line);
  console.log('');
  if (!connected.length) console.log(`  ${paint.dim('Set up your tools:')} kernova free connect  ${paint.dim('(Claude Code, Codex, Continue, OpenCode, Aider, Cline)')}`);
  console.log(`  ${paint.dim('Claude Code:')} ${claude}`);
  console.log(`  ${paint.dim('Model names:')} free, free:fast, free:tools, or provider:model (any other name: free:${options.profile})`);
  if (!isLoopback(options.host)) console.log(`  ${paint.yellow('▲')} Reachable from other machines; clients must send the token.`);
  const keys = Boolean(process.stdin.isTTY);
  console.log(`  ${paint.dim('Its page (keys, tools, use):')} ${paint.cyan(page)}`);
  console.log(keys ? `  ${paint.dim('Press')} o ${paint.dim('to open its page,')} q ${paint.dim('or Ctrl+C to stop')}` : `  ${paint.dim('Ctrl+C to stop')}`);
  console.log('');
  if (options.open) openInBrowser(page);

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    if (keys) { try { process.stdin.setRawMode(false); } catch { /* not a terminal any more */ } }
    const report = kernel().models.freeReport();
    console.log('');
    console.log(statusLine('ok', 'free', `${report.requests.toLocaleString('en-US')} requests, ${compact(report.tokens)} tokens this month: about ${money(report.savedUsd)} saved`));
    await close();
    process.exit(0);
  };
  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());
  if (keys) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('data', (data: Buffer) => {
      const key = data.toString();
      if (key === '\u0003' || key === 'q') void stop();
      else if (key === 'o') openInBrowser(page);
    });
  }
  await new Promise(() => {});
}

function json(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function readBody(req: IncomingMessage, limit: number): Promise<string | null> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) over = true;
      else chunks.push(chunk);
    });
    req.on('end', () => resolveBody(over ? null : Buffer.concat(chunks).toString('utf-8')));
    req.on('error', reject);
  });
}

function printFreeHelp(): void {
  console.log(`
  Usage: kernova free [options]
         kernova free connect [tool...]     Set up Claude Code, Codex, Continue, OpenCode, Aider, Cline
         kernova free disconnect [tool...]  Put their settings back
         kernova free status                What is connected; is the server running
         kernova free run <tool> [args]     One session on the free models, no settings changed

  Free AI models on this computer, for Claude Code, Cursor, OpenAI SDKs and Ollama clients.
  Keys come from the environment, ~/.kernova/.env and this folder's .env files
  (GROQ_API_KEY, GEMINI_API_KEY, ...; see kernova models free). With none, keyless models answer.

  Options:
    --port <n>        Port (default 4141, or KERNOVA_FREE_PORT)
    --profile <name>  smart (default), fast or tools
    --open            Open its page in the browser: keys, tools, limits, savings (or press o)
    --host <address>  Listen on another address; needs --token
    --token <secret>  Clients must send it (Bearer, x-api-key); or KERNOVA_FREE_TOKEN
`);
}
