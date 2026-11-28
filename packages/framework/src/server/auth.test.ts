/**
 * Sign-in (`auth` in kernova.config): every request is identified, each user sees and continues
 * only their own conversations, a request can't claim to be someone else, and the service key
 * (KERNOVA_API_KEY) is for the app's own servers.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { once } from 'node:events';
import { createServer as createHttpServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from './create-server.js';
import { KernovaClient } from '../../../client/src/index.js';

const SERVICE_KEY = 'service-key-for-tests';

function fakeOllama(): Promise<{ server: Server; url: string }> {
  const server = createHttpServer((req, res) => {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      const content = 'hello from the model';
      if (body.stream) {
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
        res.write(`${JSON.stringify({ message: { role: 'assistant', content }, done: false })}\n`);
        res.end(`${JSON.stringify({ done: true, prompt_eval_count: 1, eval_count: 1 })}\n`);
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: { role: 'assistant', content }, done: true, prompt_eval_count: 1, eval_count: 1 }));
      }
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })));
}

async function freePort(): Promise<number> {
  const probe = createHttpServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  await new Promise(resolve => probe.close(resolve));
  return port;
}

describe('sign-in and per-user conversations', () => {
  let root: string;
  let ollama: Awaited<ReturnType<typeof fakeOllama>>;
  let app: Awaited<ReturnType<typeof createServer>>;
  let base: string;

  const call = (method: string, path: string, token?: string, body?: unknown) =>
    fetch(`${base}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  const seen = (): string[] => (globalThis as any).__seenUsers;

  beforeAll(async () => {
    (globalThis as any).__seenUsers = [];
    vi.spyOn(console, 'log').mockImplementation(() => {});
    root = mkdtempSync(join(tmpdir(), 'kernova-auth-'));
    ollama = await fakeOllama();
    const file = (path: string, content: string) => {
      mkdirSync(join(root, path, '..'), { recursive: true });
      writeFileSync(join(root, path), content);
    };
    file('package.json', JSON.stringify({ type: 'module' }));
    file('kernova.config.js', `export default {
      name: 'auth-app',
      model: { provider: 'ollama', model: 'm', baseUrl: ${JSON.stringify(ollama.url)} },
      memory: { autoRecall: false },
      auth: {
        authenticate: async ({ token }) => ({ 'token-alice': { id: 'alice', plan: 'pro' }, 'token-bob': { id: 'bob' } })[token] ?? null,
      },
    };`);
    file('agents/assistant.agent.js', `export default { name: 'Assistant', instructions: 'Help.', middleware: ['record'] };`);
    file('middleware/record.js', `export default {
      name: 'record', stage: 'before',
      handler: async (ctx, next) => { globalThis.__seenUsers.push(ctx.user?.id ?? 'none'); await next(); },
    };`);
    const port = await freePort();
    app = await createServer({ projectRoot: root, port, host: '127.0.0.1', apiKey: SERVICE_KEY });
    if (!app.server.listening) await once(app.server, 'listening');
    base = `http://127.0.0.1:${port}`;
  }, 30_000);

  afterAll(async () => {
    await app.close();
    await new Promise(resolve => ollama.server.close(resolve));
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  it('turns away requests without a valid sign-in, but keeps /health open', async () => {
    expect((await call('POST', '/agents/assistant', undefined, { input: 'hi' })).status).toBe(401);
    expect((await call('GET', '/threads', 'token-mallory')).status).toBe(401);
    expect((await call('GET', '/health')).status).toBe(200);
  });

  it("keeps each user's conversations to themselves", async () => {
    expect((await call('POST', '/agents/assistant', 'token-alice', { input: 'my secret plan', threadId: 'alice-thread' })).status).toBe(200);

    // Bob can't continue, read, list, or delete Alice's thread
    expect((await call('POST', '/agents/assistant', 'token-bob', { input: 'let me in', threadId: 'alice-thread' })).status).toBe(404);
    expect((await call('POST', '/agents/assistant/stream', 'token-bob', { input: 'let me in', threadId: 'alice-thread' })).status).toBe(404);
    expect((await call('GET', '/threads/alice-thread', 'token-bob')).status).toBe(404);
    expect((await call('GET', '/threads/alice-thread/messages', 'token-bob')).status).toBe(404);
    expect((await call('POST', '/threads/alice-thread/messages', 'token-bob', { content: 'injected' })).status).toBe(404);
    expect((await call('DELETE', '/threads/alice-thread', 'token-bob')).status).toBe(404);
    const bobs = await (await call('GET', '/threads', 'token-bob')).json();
    expect(bobs.threads.map((t: { id: string }) => t.id)).not.toContain('alice-thread');

    // Alice still has it, untouched
    const alices = await (await call('GET', '/threads', 'token-alice')).json();
    expect(alices.threads.map((t: { id: string }) => t.id)).toContain('alice-thread');
    const messages = await (await call('GET', '/threads/alice-thread/messages', 'token-alice')).json();
    expect(messages.messages.map((m: { content: string }) => m.content)).toEqual(['my secret plan', 'hello from the model']);
  });

  it("ignores a user the request names for itself, and gives middleware the signed-in user", async () => {
    seen().length = 0;
    const res = await call('POST', '/agents/assistant', 'token-bob', { input: 'I am alice', threadId: 'alice-thread', user: { id: 'alice' } });
    expect(res.status).toBe(404);
    await call('POST', '/agents/assistant', 'token-bob', { input: 'hi', threadId: 'bob-thread', user: { id: 'alice' } });
    expect(seen()).toEqual(['bob']);
  });

  it('lets the service key see everything and act for a user it names', async () => {
    const all = await (await call('GET', '/threads', SERVICE_KEY)).json();
    expect(all.threads.map((t: { id: string }) => t.id)).toEqual(expect.arrayContaining(['alice-thread', 'bob-thread']));
    expect((await call('POST', '/agents/assistant', SERVICE_KEY, { input: 'from the web app', threadId: 'alice-thread', user: { id: 'alice' } })).status).toBe(200);
    expect((await call('POST', '/agents/assistant', SERVICE_KEY, { input: 'wrong user', threadId: 'alice-thread', user: { id: 'bob' } })).status).toBe(404);
  });

  it('keeps admin routes to the service key', async () => {
    expect((await call('GET', '/logs', 'token-alice')).status).toBe(403);
    expect((await call('GET', '/memory/search?q=x', 'token-alice')).status).toBe(403);
    expect((await call('GET', '/logs', SERVICE_KEY)).status).not.toBe(403);
  });

  it('works with @kernova/client and a per-user token', async () => {
    const alice = new KernovaClient({ baseUrl: base, getToken: () => 'token-alice' });
    let text = '';
    for await (const piece of alice.stream('assistant', 'streamed hello', { threadId: 'alice-stream' })) text += piece;
    expect(text).toBe('hello from the model');
    expect((await alice.threads.list()).map(t => t.id)).toEqual(expect.arrayContaining(['alice-thread', 'alice-stream']));

    const bob = new KernovaClient({ baseUrl: base, getToken: () => 'token-bob' });
    await expect(bob.threads.messages('alice-stream')).rejects.toMatchObject({ status: 404 });
  });
});
