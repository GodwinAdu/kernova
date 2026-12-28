import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KernovaKernel } from '../kernel.js';
import type { ModelProvider } from '../models/provider.js';
import { describeEvent, StudioApi, studioEvent } from './studio-api.js';

const provider: ModelProvider = {
  id: 'rec',
  name: 'Recorder',
  defaultModel: 'rec-1',
  isAvailable: () => true,
  async complete(req) {
    if (JSON.stringify(req.messages).includes('fail please')) throw new Error('the model is down');
    return {
      content: 'hello', model: 'rec-1', provider: 'rec',
      usage: { promptTokens: 30, completionTokens: 10, totalTokens: 40, estimatedCostUsd: 0.5 },
      metadata: { latencyMs: 200, finishReason: 'stop' },
    };
  },
};

const open: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of open.splice(0)) await close(); });

async function start(dir = mkdtempSync(join(tmpdir(), 'kernova-studio-')), gateway?: { port: number }) {
  const kernel = new KernovaKernel({
    environment: 'testing',
    dataDir: dir,
    providers: [provider],
    models: { default: { provider: 'rec', model: 'rec-1' } },
    ...(gateway && { gateway: { ...gateway, auth: { tokens: ['a-long-gateway-token-9876'] } } }),
  } as any);
  await kernel.start();
  let stopped = false;
  const stop = async () => { if (!stopped) { stopped = true; await kernel.stop(); } };
  open.push(async () => { await stop(); try { rmSync(dir, { recursive: true, force: true }); } catch { /* still open on Windows */ } });
  return { kernel, dir, stop };
}

const get = async (api: StudioApi, url: string) => {
  const [path, query] = url.split('?');
  return api.handle({ method: 'GET', path, query: new URLSearchParams(query) });
};
const post = (api: StudioApi, path: string, body: Record<string, unknown>) =>
  api.handle({ method: 'POST', path, query: new URLSearchParams(), body });
const ask = (kernel: KernovaKernel, content: string) => kernel.models.complete({ messages: [{ role: 'user', content }], model: 'rec-1', provider: 'rec' } as any);

describe('StudioApi', () => {
  it('adds up the last 24 hours of model calls, failures and restarts included', async () => {
    const first = await start();
    await ask(first.kernel, 'hi');
    await ask(first.kernel, 'hi again');
    await expect(ask(first.kernel, 'fail please')).rejects.toThrow('the model is down');
    // The same app, started again
    await first.stop();
    const { kernel } = await start(first.dir);
    await ask(kernel, 'hi after a restart');

    const metrics = (await get(new StudioApi(kernel), '/v1/metrics'))!.body as any;
    expect(metrics.last24h).toMatchObject({
      requests: 3, failed: 1, promptTokens: 90, completionTokens: 30, tokens: 120, costUsd: 1.5, avgLatencyMs: 200, partial: false,
      models: [{ provider: 'rec', model: 'rec-1', requests: 3, failed: 1, tokens: 120, avgLatencyMs: 200 }],
    });
    expect(metrics.errorRate).toBe(0.25);
    expect(metrics.avgLatency).toBe(200);
  });

  it('filters events by kind and level before counting them out, latest first', async () => {
    const { kernel } = await start();
    const publish = (eventType: string, severity: any, at: number) => kernel.events.publish({
      ...studioEvent({ eventType, category: 'agent', severity, subjectId: 'a', source: 'test', data: { agent: 'a', error: eventType } }),
      timestamp: new Date(Date.now() + at).toISOString(),
    });
    publish('agent.request.failed', 'error', 1);
    publish('agent.crashed', 'critical', 2);
    for (let i = 0; i < 20; i++) publish('agent.request.completed', 'info', 10 + i);

    const api = new StudioApi(kernel);
    const events = (await get(api, '/v1/events?category=agent&severity=error&limit=5'))!.body as any;
    expect(events.events.map((e: any) => e.type)).toEqual(['agent.request.failed']);
    const logs = (await get(api, '/v1/logs?level=error&limit=5'))!.body as any;
    expect(logs.logs.map((l: any) => [l.message, l.level])).toEqual([['agent.crashed', 'error'], ['a failed: agent.request.failed', 'error']]);
  });

  it('finds memories by text, by user, and lists the latest without a text', async () => {
    const { kernel } = await start();
    await kernel.memoryEngine.store({ content: 'Ama prefers oat milk', layer: 'longterm', tags: [], owner: 'ama' } as any);
    await kernel.memoryEngine.store({ content: 'The shop closes at eight', layer: 'longterm', tags: [], owner: 'system' } as any);
    const api = new StudioApi(kernel);
    const search = async (body: Record<string, unknown>) => ((await post(api, '/v1/memory/search', body))!.body as any).results;
    expect((await search({ query: '' })).map((m: any) => m.content).sort()).toEqual(['Ama prefers oat milk', 'The shop closes at eight']);
    expect(await search({ query: 'oat' })).toMatchObject([{ content: 'Ama prefers oat milk', owner: 'ama' }]);
    expect((await search({ query: '', owner: 'ama' })).length).toBe(1);
    expect((await post(api, '/v1/memory/search', {}))!.status).toBe(400);
  });

  it('says which pages the app can fill, and leaves identities to apps that use the kernel directly', async () => {
    const { kernel } = await start();
    const bare = (await get(new StudioApi(kernel), '/v1/studio'))!.body as any;
    expect(bare.features).toEqual(expect.arrayContaining(['permissions', 'workflows', 'events']));
    expect(bare.features).not.toContain('conversations');
    expect(bare.packages['@kernova/core']).toMatch(/^\d+\.\d+\.\d+/);

    const framework = new StudioApi(kernel, { kind: 'framework', name: 'shop', conversations: { list: async () => [{ id: 't1' }], messages: async id => (id === 't1' ? [{ content: 'hi' }] : null) } });
    const about = (await get(framework, '/v1/studio'))!.body as any;
    expect(about.name).toBe('shop');
    expect(about.features).toContain('conversations');
    expect(about.features).not.toContain('permissions');
    expect(await post(framework, '/v1/permissions/identities', { name: 'x' })).toBeUndefined();
    expect(await get(framework, '/v1/conversations/t1')).toEqual({ status: 200, body: { messages: [{ content: 'hi' }] } });
    expect((await get(framework, '/v1/conversations/other'))!.status).toBe(404);
  });

  it('lists created keys and gateway tokens without showing either, and revokes keys', async () => {
    const { kernel } = await start();
    const api = new StudioApi(kernel, { tokens: () => ['a-long-gateway-token-9876', 'short'] });
    const identity = (await post(api, '/v1/permissions/identities', { name: 'Ada' }))!.body as any;
    const created = (await post(api, '/v1/permissions/keys', { name: 'CI', ownerId: identity.id }))!.body as any;
    const listed = (await get(api, '/v1/permissions/keys'))!;
    const keys = (listed.body as any).keys;
    expect(keys.map((k: any) => [k.name, k.revocable])).toEqual([['Gateway token 1', false], ['Gateway token 2', false], ['CI', true]]);
    expect(keys[0].prefix).toBe('…9876');
    expect(keys[1].prefix).toBe('…');
    expect(JSON.stringify(listed)).not.toContain(created.key);

    const revoke = () => api.handle({ method: 'DELETE', path: `/v1/permissions/keys/${created.id}`, query: new URLSearchParams() });
    expect((await revoke())!.status).toBe(200);
    expect(((await get(api, '/v1/permissions/keys'))!.body as any).keys).toHaveLength(2);
  });

  it('leaves other paths alone', async () => {
    const { kernel } = await start();
    const api = new StudioApi(kernel);
    for (const path of ['/v1/nothing', '/health', '/v1/deployments', '/v1/context/x']) expect(await get(api, path)).toBeUndefined();
  });

  it('is served by the gateway, with its token, and a request can name its agent', async () => {
    const port = 20000 + Math.floor(Math.random() * 20000);
    const { kernel } = await start(undefined, { port });
    const agent = (name: string) => kernel.agentRegistry.register({
      id: `def_${name}`, type: 'agent_definition', name, description: name, capabilities: [{ name: 'chat' }], models: [], instructions: '', permissions: [], config: {},
      version: '1.0.0', owner: 'system', status: 'active', createdAt: '', updatedAt: '', metadata: {},
    } as any, (async () => ({ success: true, summary: `from ${name}`, evidence: { sources: [], confidence: 1, reasoning: '' }, durationMs: 1 })) as any);
    agent('one');
    agent('two');
    await kernel.gateway.start();
    const call = (path: string, init: RequestInit = {}) =>
      fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers: { Authorization: 'Bearer a-long-gateway-token-9876', ...init.headers } });

    expect((await fetch(`http://127.0.0.1:${port}/v1/studio`)).status).toBe(401);
    expect((await (await call('/v1/studio')).json()).kind).toBe('kernel');
    expect((await call('/v1/deployments')).status).toBe(404);
    for (const name of ['one', 'two', 'def_two']) {
      const answer = await (await call('/v1/intents', { method: 'POST', body: JSON.stringify({ goal: 'hi', agent: name }) })).json();
      expect(answer.result.summary).toBe(`from ${name.replace('def_', '')}`);
    }
    expect((await call('/v1/intents', { method: 'POST', body: JSON.stringify({ goal: 'hi', agent: 'nobody' }) })).status).toBe(404);
  });
});

describe('describeEvent', () => {
  it('names tools as agents list them, and keeps long texts to a line', () => {
    const line = (eventType: string, data: Record<string, unknown>) => describeEvent({ eventType, data });
    expect(line('tool.executed', { toolId: 'fw_opening-hours_opening-hours', durationMs: 12 })).toBe('Tool opening-hours ran in 12 ms');
    expect(line('tool.executed', { toolId: '_kernova_built-in-tools_web-search', durationMs: 1500 })).toBe('Tool web-search ran in 1.5 s');
    expect(line('intent.created', { goal: `${'a'.repeat(300)}\nmemory` })).toHaveLength('New request: '.length + 160);
    expect(line('something.new', {})).toBe('something.new');
  });
});
