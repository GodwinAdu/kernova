/**
 * Kernova Studio's local server: finds the running app, serves the dashboard and forwards its API
 * calls to the app.
 *
 * The browser talks only to this server. API calls go to /__gateway/*, which is forwarded with the
 * app's token added here, so the token never reaches the page.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { parseEnv } from './env-file.js';

/** Path prefix the Studio page uses for the app's API */
const PROXY_PREFIX = '/__gateway';
/** What Studio is connected to */
const STATUS_PATH = '/__studio/status';
/** Header the Studio page sends with API calls. Other sites can't send it without a CORS preflight, which this server never approves */
const STUDIO_HEADER = 'x-kernova-studio';
/** Largest request body forwarded to the app */
const MAX_PROXY_BODY = 1_048_576;
export const STUDIO_PORT = 4200;
/** Ports tried after 4200 when it's taken and none was asked for */
const PORT_TRIES = 10;

export interface StudioConnection {
  /**
   * `ready`: Studio can read the app. `offline`: no app is answering. `token`: the app wants its
   * KERNOVA_API_KEY. `old`: the app's Kernova is from before Studio could read it.
   */
  status: 'ready' | 'offline' | 'token' | 'old';
  url?: string;
  name?: string;
  /** What the app said, for `token` */
  message?: string;
}

export interface StudioOptions {
  /** Default: 4200, or the next free port */
  port?: number;
  /** The app's address (default: found on this computer) */
  gateway?: string;
  token?: string;
  projectRoot?: string;
  /** The dashboard's files (default: the copy in this package) */
  assets?: string;
}

/** Where `kernova dev` notes its agent server's port, for a dev server not on 4555 */
export const devNotePath = (projectRoot: string) => join(projectRoot, 'node_modules', '.kernova', 'dev.json');

export function writeDevNote(projectRoot: string, agentPort: number): void {
  try {
    writeFileSync(devNotePath(projectRoot), JSON.stringify({ agentPort }));
  } catch {
    // Studio still finds the usual ports
  }
}

/** The project's settings as its agent server sees them: the shell's, then .env.local, then .env */
function projectEnv(projectRoot: string): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = {};
  for (const file of ['.env', '.env.local']) {
    const path = join(projectRoot, file);
    if (existsSync(path)) Object.assign(merged, parseEnv(readFileSync(path, 'utf-8')));
  }
  return { ...merged, ...process.env };
}

/** Addresses an app on this computer may answer at: `kernova dev` and `start` (4555), then `kernova serve --port 3000` */
export function candidateUrls(projectRoot: string): string[] {
  const ports: number[] = [];
  try {
    ports.push(Number(JSON.parse(readFileSync(devNotePath(projectRoot), 'utf-8')).agentPort));
  } catch {
    // No `kernova dev` in this project yet
  }
  ports.push(Number(projectEnv(projectRoot).KERNOVA_PORT), 4555, 3000);
  return [...new Set(ports.filter(p => Number.isInteger(p) && p > 0 && p < 65536))].map(p => `http://127.0.0.1:${p}`);
}

async function getJson(url: string, token?: string): Promise<{ status: number; body: any } | null> {
  try {
    const response = await fetch(url, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(3000),
    });
    const text = await response.text();
    let body: any = null;
    try { body = JSON.parse(text); } catch { /* a web page */ }
    return { status: response.status, body };
  } catch {
    return null;
  }
}

/** Whether a Kernova app answers at `url`, and whether Studio can read it */
export async function checkApp(url: string, token?: string): Promise<StudioConnection> {
  // Asked without the token first, so it's sent only to what looks like a Kernova app
  let health = await getJson(`${url}/health`);
  // A gateway wants its token even for /health
  const gateway = health?.status === 401 && typeof health.body?.error === 'string';
  if (gateway) {
    if (!token) return { status: 'token', url, message: health!.body.error };
    health = await getJson(`${url}/health`, token);
    if (health?.status === 401) return { status: 'token', url, message: 'The app refused this token.' };
  }
  if (health?.status !== 200 || health.body?.agents === undefined || !['ok', 'healthy'].includes(health.body.status)) return { status: 'offline', url };

  const about = await getJson(`${url}/v1/studio`, token);
  const name = about?.body?.name ?? health.body.name;
  if (!about) return { status: 'offline', url };
  if (about.status === 200 && Array.isArray(about.body?.features)) return { status: 'ready', url, name };
  if (about.status === 401 || about.status === 403) return { status: 'token', url, name, message: about.body?.error };
  return { status: 'old', url, name };
}

export async function findApp(options: Pick<StudioOptions, 'gateway' | 'token' | 'projectRoot'>): Promise<StudioConnection> {
  const root = options.projectRoot ?? process.cwd();
  const token = options.token ?? (projectEnv(root).KERNOVA_API_KEY || undefined);
  if (options.gateway) return checkApp(options.gateway, token);
  const found = await Promise.all(candidateUrls(root).map(url => checkApp(url, token)));
  // The first that answers, in order; one Studio can read before one it can't
  return found.find(c => c.status === 'ready') ?? found.find(c => c.status !== 'offline') ?? { status: 'offline' };
}

/** The dashboard's files: the copy in this package, or packages/studio/out in the monorepo */
export function findStudioAssets(): string | null {
  const candidates = [resolve(import.meta.dirname, '../studio'), resolve(import.meta.dirname, '../../studio/out')];
  return candidates.find(dir => existsSync(join(dir, 'index.html'))) ?? null;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

export interface RunningStudio {
  url: string;
  port: number;
  connection: StudioConnection;
  close(): Promise<void>;
}

export async function startStudioServer(options: StudioOptions = {}): Promise<RunningStudio> {
  const assets = options.assets ?? findStudioAssets();
  if (!assets) throw new Error('This copy of the CLI has no Studio in it. Install it again: npm install -g @kernova/cli@latest');
  const root = resolve(assets);
  const projectRoot = options.projectRoot ?? process.cwd();
  const search = { ...options, gateway: options.gateway?.replace(/\/+$/, ''), projectRoot };

  let connection = await findApp(search);
  let port = 0;

  /** Forwards only requests from Studio's own page: other websites (CSRF) and DNS-rebound hostnames can't use the token */
  const fromStudio = (req: IncomingMessage) =>
    [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`].includes(req.headers.host ?? '') && req.headers[STUDIO_HEADER] === '1';

  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  const forward = (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_PROXY_BODY) req.destroy();
      else chunks.push(chunk);
    });
    req.on('end', async () => {
      const method = req.method ?? 'GET';
      const token = options.token ?? (projectEnv(projectRoot).KERNOVA_API_KEY || undefined);
      if (!connection.url || connection.status !== 'ready') {
        json(res, 502, { error: 'No Kernova app is connected' });
        return;
      }
      try {
        const upstream = await fetch(`${connection.url}${req.url!.slice(PROXY_PREFIX.length)}`, {
          method,
          headers: {
            ...(req.headers['content-type'] && { 'Content-Type': req.headers['content-type'] }),
            ...(token && { Authorization: `Bearer ${token}` }),
          },
          body: method === 'GET' || method === 'HEAD' ? undefined : Buffer.concat(chunks),
        });
        const body = Buffer.from(await upstream.arrayBuffer());
        res.writeHead(upstream.status, { 'Content-Type': upstream.headers.get('content-type') ?? 'application/json', 'Cache-Control': 'no-store' });
        res.end(body);
      } catch (err) {
        json(res, 502, { error: `The app at ${connection.url} isn't answering: ${(err as Error).message}` });
      }
    });
  };

  const page = (req: IncomingMessage, res: ServerResponse) => {
    let pathname: string;
    try {
      pathname = decodeURIComponent(req.url?.split('?')[0] || '/');
    } catch {
      res.writeHead(400).end('Bad request');
      return;
    }
    if (pathname === '/') pathname = '/index.html';
    if (!pathname.includes('.')) pathname = `${pathname.replace(/\/+$/, '')}.html`;

    // Never serve files outside the Studio directory
    let filePath = resolve(root, `.${pathname}`);
    if (!filePath.startsWith(root + sep)) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    if (!existsSync(filePath) || !statSync(filePath).isFile()) {
      // An old or mistyped page opens the dashboard; a missing file is just missing
      if (!pathname.endsWith('.html')) {
        res.writeHead(404).end('Not found');
        return;
      }
      filePath = join(root, 'index.html');
    }
    const type = MIME[filePath.slice(filePath.lastIndexOf('.'))] ?? 'application/octet-stream';
    const headers = { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY' };
    if (type !== MIME['.html']) {
      res.writeHead(200, headers).end(readFileSync(filePath));
      return;
    }
    // Points the page at this server's proxy before its scripts run (read by packages/studio/src/lib/api.ts)
    const html = readFileSync(filePath, 'utf8')
      .replace('<head>', `<head><script>window.__KERNOVA_GATEWAY__=${JSON.stringify(PROXY_PREFIX)}</script>`);
    res.writeHead(200, { ...headers, 'Cache-Control': 'no-store' }).end(html);
  };

  const server = createServer((req, res) => {
    const isApi = req.url?.startsWith(`${PROXY_PREFIX}/`);
    if (!isApi && req.url !== STATUS_PATH) {
      page(req, res);
      return;
    }
    if (!fromStudio(req)) {
      json(res, 403, { error: 'Forbidden' });
      return;
    }
    if (isApi) {
      forward(req, res);
      return;
    }
    // The page asks every few seconds, so an app started (or restarted) later is found too
    void findApp(search).then((found) => {
      connection = found;
      json(res, 200, found);
    });
  });

  port = await listen(server, options.port);
  return {
    url: `http://localhost:${port}`,
    port,
    get connection() { return connection; },
    close: () => new Promise<void>((done) => {
      server.close(() => done());
      server.closeAllConnections();
    }),
  };
}

/** Listens on this computer only: the proxy adds the app's token to requests */
async function listen(server: Server, wanted: number | undefined): Promise<number> {
  const tryPort = (port: number) => new Promise<number>((done, fail) => {
    const failed = (err: Error) => fail(err);
    server.once('error', failed);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', failed);
      done((server.address() as AddressInfo).port);
    });
  });
  const first = wanted ?? STUDIO_PORT;
  for (let port = first; ; port++) {
    try {
      return await tryPort(port);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EADDRINUSE' && code !== 'EACCES') throw err;
      if (wanted !== undefined) throw new Error(`Port ${wanted} is in use: try --port ${wanted + 1}`);
      if (port - first >= PORT_TRIES) throw new Error(`Ports ${first} to ${port} are in use: choose one with --port`);
    }
  }
}
