/**
 * The model API on an app's agent server (gateway.models), and agents calling built-in tools by the
 * short names they list them by.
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

async function app(gateway: Record<string, unknown>, apiKey?: string) {
  const root = mkdtempSync(join(tmpdir(), 'kernova-models-'));
  mkdirSync(join(root, 'agents'));
  writeFileSync(join(root, 'package.json'), '{"type":"module"}');
  writeFileSync(join(root, 'kernova.config.js'), `export default ${JSON.stringify({
    name: 'models-app',
    model: { provider: 'ollama', model: 'llama3', baseUrl: 'http://127.0.0.1:9' },
    gateway,
  })};`);
  writeFileSync(join(root, 'agents', 'sums.agent.js'), `export default {
    name: 'Sums', instructions: '', middleware: [], tools: ['math-eval'],
    handler: async (ctx) => JSON.stringify(await ctx.useTool('math-eval', { expression: ctx.input })),
  };`);
  const port = await freePort();
  const server = await createServer({ projectRoot: root, port, host: '127.0.0.1', ...(apiKey && { apiKey }) });
  if (!server.server.listening) await once(server.server, 'listening');
  return {
    base: `http://127.0.0.1:${port}`,
    close: async () => {
      await server.close();
      try { rmSync(root, { recursive: true, force: true }); } catch { /* Windows can hold files a moment longer */ }
    },
  };
}

describe('model API on the agent server', () => {
  const apps: Array<{ close: () => Promise<void> }> = [];

  beforeAll(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    for (const key of ['DATABASE_URL', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'GROQ_API_KEY', 'GROQ_API_KEYS', 'KERNOVA_API_KEY', 'CLOUDFLARE_AI_API_TOKEN']) vi.stubEnv(key, '');
  });
  afterAll(async () => {
    for (const a of apps) await a.close();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('is off unless gateway.models turns it on', async () => {
    const off = await app({});
    apps.push(off);
    expect((await fetch(`${off.base}/models/v1/models`)).status).toBe(404);
  }, 30_000);

  it('serves the model list, and says 501 for speech no provider here offers', async () => {
    const on = await app({ models: true });
    apps.push(on);
    const list = await fetch(`${on.base}/models/v1/models`);
    expect(list.status).toBe(200);
    expect((await list.json()).data.map((m: { id: string }) => m.id)).toContain('default');
    const speech = await fetch(`${on.base}/models/v1/audio/speech`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ input: 'hello' }) });
    expect(speech.status).toBe(501);
    expect((await speech.json()).error.message).toMatch(/No provider here can speak/);
  }, 30_000);

  it("needs the app's key when it has one", async () => {
    const keyed = await app({ models: true }, 'server-key');
    apps.push(keyed);
    expect((await fetch(`${keyed.base}/models/v1/models`)).status).toBe(401);
    expect((await fetch(`${keyed.base}/models/v1/models`, { headers: { authorization: 'Bearer server-key' } })).status).toBe(200);
  }, 30_000);

  it('lets an agent call a built-in tool by its short name', async () => {
    const sums = await app({});
    apps.push(sums);
    const res = await fetch(`${sums.base}/agents/sums`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ input: '2 * 21' }) });
    const { content } = await res.json();
    expect(JSON.parse(content)).toMatchObject({ result: 42 });
  }, 30_000);
});
