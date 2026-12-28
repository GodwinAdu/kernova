/**
 * What's saved over HTTP or by an agent is found by search, recall and Studio, and gone once
 * deleted, whichever store the app keeps memories in.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { createServer } from './create-server.js';

async function freePort(): Promise<number> {
  const probe = createHttpServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  await new Promise(resolve => probe.close(resolve));
  return port;
}

describe.each([
  ['the default memory', {}],
  ['memory v2 on SQLite', { version: 2 }],
])('memory over HTTP, with %s', (_name, memory) => {
  let root: string;
  let app: Awaited<ReturnType<typeof createServer>>;
  let base: string;

  const post = async (path: string, body: Record<string, unknown>) =>
    (await fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  const search = async (query: string) => (await (await fetch(`${base}/memory/search?${query}`)).json()).entries;
  const remove = (id: string) => fetch(`${base}/memory/${encodeURIComponent(id)}`, { method: 'DELETE' });
  const ask = async (input: string, user: string) => (await post('/agents/notes', { input, user: { id: user } })).content;

  beforeAll(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    for (const key of ['DATABASE_URL', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'KERNOVA_API_KEY', 'KERNOVA_EMBEDDING_PROVIDER']) vi.stubEnv(key, '');
    root = mkdtempSync(join(tmpdir(), 'kernova-memory-'));
    mkdirSync(join(root, 'agents'));
    writeFileSync(join(root, 'package.json'), '{"type":"module"}');
    writeFileSync(join(root, 'kernova.config.js'), `export default ${JSON.stringify({ name: 'memory-app', memory })};`);
    writeFileSync(join(root, 'agents', 'notes.agent.js'), `export default {
      name: 'Notes', instructions: '', middleware: [],
      handler: async (ctx) => {
        if (!ctx.input.startsWith('remember ')) return (await ctx.recall(ctx.input)).map(m => m.content).join(' | ') || 'nothing';
        await ctx.remember(ctx.input.slice(9), ['note']);
        return 'saved';
      },
    };`);
    const port = await freePort();
    app = await createServer({ projectRoot: root, port, host: '127.0.0.1' });
    if (!app.server.listening) await once(app.server, 'listening');
    base = `http://127.0.0.1:${port}`;
  }, 30_000);

  afterAll(async () => {
    await app.close();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    try { rmSync(root, { recursive: true, force: true }); } catch { /* Windows can hold the database a moment longer */ }
  });

  it('finds a saved memory, deletes it for good, and says when there is none', async () => {
    const saved = await post('/memory', { content: 'Ama has a cat called Pixel', tags: ['pets'], user: 'ama' });
    await post('/memory', { content: 'Kofi has a cat called Biscuit', user: 'kofi' });

    const [found] = await search(`q=${encodeURIComponent("What is my cat's name?")}&user=ama`);
    expect(found).toMatchObject({ id: saved.id, content: 'Ama has a cat called Pixel', tags: ['pets'], owner: 'ama' });
    expect(found.createdAt).toBeTruthy();
    expect(await search('q=cat')).toHaveLength(2);
    expect(await search('q=&limit=1')).toHaveLength(1);

    const res = await remove(saved.id);
    expect([res.status, await res.json()]).toEqual([200, { deleted: true, id: saved.id }]);
    expect((await search('q=cat')).map((m: any) => m.content)).toEqual(['Kofi has a cat called Biscuit']);
    expect((await remove(saved.id)).status).toBe(404);
  });

  it("an agent's own remember and recall use the same memory, for its user only", async () => {
    expect(await ask('remember The clinic is in Osu', 'ama')).toBe('saved');
    expect(await ask('Where is the clinic?', 'ama')).toBe('The clinic is in Osu');
    expect(await ask('Where is the clinic?', 'kofi')).toBe('nothing');
    expect(await search('q=clinic')).toMatchObject([{ content: 'The clinic is in Osu', tags: ['note'], owner: 'ama' }]);
    expect((await post('/v1/memory/search', { query: 'clinic' })).results).toMatchObject([{ content: 'The clinic is in Osu', owner: 'ama' }]);
  });
});
