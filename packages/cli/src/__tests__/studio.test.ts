import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createServer, request, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectionLines, parseStudioArgs } from '../commands/studio.js';
import { candidateUrls, checkApp, startStudioServer, writeDevNote, type RunningStudio } from '../studio-server.js';

const kept = { ...process.env };
let project: string;
let assets: string;
const servers: Server[] = [];
const studios: RunningStudio[] = [];

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), 'kernova-studio-'));
  mkdirSync(join(project, 'node_modules', '.kernova'), { recursive: true });
  assets = join(project, 'assets');
  mkdirSync(assets);
  writeFileSync(join(assets, 'index.html'), '<html><head></head><body>dashboard</body></html>');
  writeFileSync(join(assets, 'agents.html'), '<html><head></head><body>agents page</body></html>');
  writeFileSync(join(assets, 'app.js'), 'ok()');
  writeFileSync(join(project, 'secret.html'), 'outside');
  delete process.env.KERNOVA_API_KEY;
  delete process.env.KERNOVA_PORT;
});
afterEach(async () => {
  for (const s of studios.splice(0)) await s.close();
  for (const s of servers.splice(0)) await new Promise<void>((done) => { s.close(() => done()); s.closeAllConnections(); });
  Object.assign(process.env, kept);
  rmSync(project, { recursive: true, force: true });
});

/** A stand-in app: `old` has no /v1/studio; `key` guards everything but /health (`gateway`: /health too) */
async function startApp(options: { key?: string; old?: boolean; gateway?: boolean; port?: number } = {}) {
  const seen: IncomingMessage[] = [];
  const server = createServer((req, res) => {
    seen.push(req);
    const json = (status: number, body: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    const allowed = !options.key || req.headers.authorization === `Bearer ${options.key}`;
    if (req.url === '/health' && (allowed || !options.gateway)) json(200, { status: options.gateway ? 'ok' : 'healthy', name: 'shop', agents: [] });
    else if (!allowed) json(401, { error: 'Unauthorized' });
    else if (req.url === '/v1/studio' && !options.old) json(200, { name: 'shop', features: ['agents'] });
    else if (req.url === '/v1/agents') json(200, { agents: ['a'] });
    else json(404, { error: 'Not found' });
  });
  await new Promise<void>(done => server.listen(options.port ?? 0, '127.0.0.1', done));
  servers.push(server);
  const port = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${port}`, port, seen };
}

async function studioFor(options: Parameters<typeof startStudioServer>[0]) {
  const studio = await startStudioServer({ assets, projectRoot: project, port: 0, ...options });
  studios.push(studio);
  return studio;
}

/** node:http, since fetch won't send a made-up Host */
function call(port: number, path: string, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; text: string; json: any }>((done, fail) => {
    const req = request({ host: '127.0.0.1', port, path, headers: { host: `localhost:${port}`, ...headers } }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => { let json; try { json = JSON.parse(text); } catch { /* a page */ } done({ status: res.statusCode!, text, json }); });
    });
    req.on('error', fail);
    req.end();
  });
}
const own = { 'x-kernova-studio': '1' };

describe('finding the app', () => {
  it('looks where kernova dev said, then at the usual ports', () => {
    expect(candidateUrls(project)).toEqual(['http://127.0.0.1:4555', 'http://127.0.0.1:3000']);
    writeFileSync(join(project, '.env.local'), 'KERNOVA_PORT=5001\n');
    writeDevNote(project, 5000);
    expect(candidateUrls(project)).toEqual(['http://127.0.0.1:5000', 'http://127.0.0.1:5001', 'http://127.0.0.1:4555', 'http://127.0.0.1:3000']);
  });

  it('tells a framework app, a gateway, an older app, a missing key and a web page apart', async () => {
    expect(await checkApp((await startApp()).url)).toMatchObject({ status: 'ready', name: 'shop' });
    expect(await checkApp((await startApp({ old: true })).url)).toMatchObject({ status: 'old', name: 'shop' });
    for (const gateway of [false, true]) {
      const locked = await startApp({ key: 'k1', gateway });
      expect(await checkApp(locked.url)).toMatchObject({ status: 'token' });
      expect(await checkApp(locked.url, 'wrong')).toMatchObject({ status: 'token' });
      expect(await checkApp(locked.url, 'k1')).toMatchObject({ status: 'ready' });
    }
    const page = createServer((_req, res) => res.end('<html>My site</html>'));
    await new Promise<void>(done => page.listen(0, '127.0.0.1', done));
    servers.push(page);
    expect(await checkApp(`http://127.0.0.1:${(page.address() as AddressInfo).port}`, 'k1')).toMatchObject({ status: 'offline' });
    expect(await checkApp('http://127.0.0.1:9')).toMatchObject({ status: 'offline' });
  });

  it("uses the key in the project's .env.local", async () => {
    const app = await startApp({ key: 'from-env-local' });
    writeFileSync(join(project, '.env.local'), 'KERNOVA_API_KEY="from-env-local"\n');
    writeDevNote(project, app.port);
    const studio = await studioFor({});
    expect(studio.connection).toMatchObject({ status: 'ready', url: app.url });
    expect((await call(studio.port, '/__gateway/v1/agents', own)).json).toEqual({ agents: ['a'] });
  });

  it('connects to an app that starts later', async () => {
    const probe = await startApp();
    const server = servers.pop()!;
    await new Promise<void>((done) => { server.close(() => done()); server.closeAllConnections(); });
    const studio = await studioFor({ gateway: probe.url });
    expect((await call(studio.port, '/__studio/status', own)).json.status).toBe('offline');
    expect((await call(studio.port, '/__gateway/v1/agents', own)).status).toBe(502);
    await startApp({ port: probe.port });
    expect((await call(studio.port, '/__studio/status', own)).json.status).toBe('ready');
    expect((await call(studio.port, '/__gateway/v1/agents', own)).status).toBe(200);
  });
});

describe('the Studio server', () => {
  it('forwards only calls from its own page, on this computer', async () => {
    const app = await startApp();
    const { port } = await studioFor({ gateway: `${app.url}/` });
    const before = app.seen.length;
    expect((await call(port, '/__gateway/v1/agents')).status).toBe(403);
    expect((await call(port, '/__studio/status')).status).toBe(403);
    expect((await call(port, '/__gateway/v1/agents', { ...own, host: `evil.example:${port}` })).status).toBe(403);
    expect(app.seen.length).toBe(before);
    expect((await call(port, '/__gateway/v1/agents', own)).status).toBe(200);
  });

  it('serves its pages, and nothing outside its folder', async () => {
    const { port } = await studioFor({ gateway: 'http://127.0.0.1:9' });
    expect((await call(port, '/')).text).toContain('window.__KERNOVA_GATEWAY__="/__gateway"');
    expect((await call(port, '/agents')).text).toContain('agents page');
    expect((await call(port, '/agents/')).text).toContain('agents page');
    expect((await call(port, '/no-such-page')).text).toContain('dashboard');
    expect((await call(port, '/missing.js')).status).toBe(404);
    expect((await call(port, '/app.js')).text).toBe('ok()');
    for (const path of ['/../secret.html', '/..%2fsecret.html', '/..%5csecret.html']) expect((await call(port, path)).text).not.toContain('outside');
  });

  it('says so when the asked port is taken', async () => {
    const taken = await startApp();
    await expect(studioFor({ port: taken.port })).rejects.toThrow(`Port ${taken.port} is in use: try --port ${taken.port + 1}`);
  });
});

describe('the command', () => {
  it('reads its options and refuses wrong ones', () => {
    expect(parseStudioArgs([])).toEqual({ open: true });
    expect(parseStudioArgs(['-p', '5000', '--gateway', 'http://x:1', '-t', 'k', '--no-open'])).toEqual({ port: 5000, gateway: 'http://x:1', token: 'k', open: false });
    for (const args of [['--port', 'abc'], ['--port'], ['--gateway', 'x:1'], ['--gatway', 'http://x']]) expect(() => parseStudioArgs(args)).toThrow();
  });

  it('says what to do when it is not connected', () => {
    const text = (c: Parameters<typeof connectionLines>[0]) => connectionLines(c).join('\n');
    expect(text({ status: 'offline' })).toContain('kernova dev');
    expect(text({ status: 'old', name: 'shop' })).toContain('npm install @kernova/core@latest @kernova/framework@latest');
    expect(text({ status: 'token', name: 'shop' })).toContain('KERNOVA_API_KEY');
  });
});
