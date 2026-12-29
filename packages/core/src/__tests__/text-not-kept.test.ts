/** `store: false`: what people and agents write isn't in the saved event history */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { defineAgent } from '../define-agent.js';
import { KernovaKernel } from '../kernel.js';
import type { ModelProvider } from '../models/provider.js';

const cleanups: Array<() => unknown> = [];
afterEach(async () => { while (cleanups.length) await cleanups.pop()!(); });

/** A model that calls the `post` tool with the address, then answers */
const model: ModelProvider = {
  id: 'rec', name: 'Recorder', defaultModel: 'rec-1', isAvailable: () => true,
  async complete(req) {
    const asked = req.messages.some(m => m.role === 'tool');
    const tool = req.tools?.[0]?.name;
    return {
      content: asked || !tool ? 'Done' : '',
      ...(!asked && tool && { toolCalls: [{ id: 'c1', name: tool, arguments: { address: '12 Secret Street' } }] }),
      model: 'rec-1', provider: 'rec', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
      metadata: { latencyMs: 1, finishReason: 'stop' },
    };
  },
};

async function start() {
  const dataDir = mkdtempSync(join(tmpdir(), 'kernova-text-'));
  const kernel = new KernovaKernel({ environment: 'development', dataDir, providers: [model] });
  cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }), () => kernel.stop());
  await kernel.start();
  await kernel.plugins.register({
    id: 'post', name: 'Post', version: '1.0.0', capabilities: ['tool'],
    tools: [{ id: 'post', name: 'post', description: 'Sends a parcel', parameters: { type: 'object', properties: { address: { type: 'string' } } }, execute: async () => 'sent' }],
  } as any);
  const agent = defineAgent({
    name: 'helper', description: 'general helper', tools: ['post'], instructions: 'Help.',
    capabilities: [{ id: 'query', name: 'query', description: 'answers', confidence: 0.9 }],
  });
  kernel.agentRegistry.register(agent.definition, agent.executor);
  const saved = () => JSON.stringify(kernel.events.query({ limit: 1000 }));
  return { kernel, saved };
}

it('keeps the request and tool arguments by default', async () => {
  const { kernel, saved } = await start();
  await kernel.submit({ goal: 'Send it to 12 Secret Street' });
  expect(saved()).toContain('Send it to 12 Secret Street');
  expect(saved()).toContain('"arguments":{"address":"12 Secret Street"}');
});

it('keeps neither with store: false, while live subscribers and the agent get everything', async () => {
  const { kernel, saved } = await start();
  const live: string[] = [];
  kernel.events.subscribe('*', event => { live.push(JSON.stringify(event.data)); });
  const intent = await kernel.submit({ goal: 'Send it to 12 Secret Street' }, { store: false });
  expect(intent.result?.summary).toBe('Done');
  expect(saved()).toContain('agent.tool_call');
  expect(saved()).toContain('"textNotKept":true');
  expect(saved()).not.toContain('Secret Street');
  expect(live.join()).toContain('Send it to 12 Secret Street');
});

it('two requests at once: each keeps its own choice', async () => {
  const { kernel, saved } = await start();
  await Promise.all([kernel.submit({ goal: 'keep this one' }), kernel.submit({ goal: 'forget this one' }, { store: false })]);
  expect(saved()).toContain('keep this one');
  expect(saved()).not.toContain('forget this one');
});
