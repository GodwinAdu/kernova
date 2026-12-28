/**
 * Agent limits: an agent's `timeoutMs` and `retries` are enforced, and `submit()` can stream
 * an answer's tokens through `onToken`.
 */

import { describe, it, expect, afterEach } from 'vitest';
import type { CompletionRequest, CompletionResponse, StreamChunk } from '@kernova/types';
import { KernovaKernel } from '../kernel.js';
import { defineAgent, type AgentSpec } from '../define-agent.js';
import type { ModelProvider } from '../models/provider.js';
import {
  agentTimeoutMs,
  isPassingModelFailure,
  retryPolicy,
  StreamInterruptedError,
  withAgentTimeout,
  withModelRetries,
  AgentTimeoutError,
  DEFAULT_AGENT_TIMEOUT_MS,
} from '../agents/agent-limits.js';
import { ModelFailoverError } from '../models/failover.js';
import { BudgetExceededError } from '../governance/budget-manager.js';

function apiError(status: number, message = `Provider API error (${status})`) {
  return Object.assign(new Error(message), { status });
}

/** A provider whose `reply` decides each call: return a response, or throw */
function scriptedProvider(reply: (call: number) => Partial<CompletionResponse> | Promise<Partial<CompletionResponse>>) {
  let calls = 0;
  const provider: ModelProvider & { calls: () => number } = {
    calls: () => calls,
    id: 'scripted',
    name: 'Scripted',
    defaultModel: 'scripted-1',
    isAvailable: () => true,
    async complete(req: CompletionRequest) {
      calls++;
      const response = await reply(calls);
      return {
        content: '',
        model: req.model,
        provider: 'scripted',
        usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
        metadata: { latencyMs: 1, finishReason: 'stop' },
        ...response,
      };
    },
  };
  return provider;
}

const kernels: KernovaKernel[] = [];
afterEach(async () => {
  while (kernels.length) await kernels.pop()!.stop();
});

async function startKernel(provider: ModelProvider, agent: Partial<AgentSpec> = {}, backoffMs = 5) {
  const kernel = new KernovaKernel({ environment: 'development', ephemeral: true, providers: [provider] });
  kernels.push(kernel);
  await kernel.start();
  const defined = defineAgent({
    name: 'helper',
    description: 'general helper',
    capabilities: [{ id: 'query', name: 'query', description: 'answers', confidence: 0.9 }],
    tools: [],
    instructions: 'You are helpful.',
    ...agent,
  });
  // Keep the tests fast: the real backoff starts at 1 s
  defined.definition.config.retries = { ...defined.definition.config.retries!, backoffMs };
  kernel.agentRegistry.register(defined.definition, defined.executor);
  return kernel;
}

describe('agent limit helpers', () => {
  it('fills in the defaults and makes bad values safe', () => {
    expect(retryPolicy(undefined)).toEqual({ maxAttempts: 2, backoffMs: 1000 });
    expect(retryPolicy({ maxAttempts: 0, backoffMs: -1 })).toEqual({ maxAttempts: 2, backoffMs: 1000 });
    expect(retryPolicy({ maxAttempts: 4, backoffMs: 0 })).toEqual({ maxAttempts: 4, backoffMs: 0 });
    expect(agentTimeoutMs(undefined)).toBe(DEFAULT_AGENT_TIMEOUT_MS);
    expect(agentTimeoutMs(0)).toBe(0);
    expect(agentTimeoutMs(-5)).toBe(0);
    expect(agentTimeoutMs(500)).toBe(500);
  });

  it('retries only failures that pass', () => {
    for (const status of [429, 500, 503, 408]) expect(isPassingModelFailure(apiError(status))).toBe(true);
    for (const status of [400, 401, 403, 402, 404]) expect(isPassingModelFailure(apiError(status))).toBe(false);
    expect(isPassingModelFailure(apiError(429, 'insufficient_quota (429)'))).toBe(false);
    expect(isPassingModelFailure(new Error('fetch failed'))).toBe(true);
    expect(isPassingModelFailure(new StreamInterruptedError(apiError(503)))).toBe(false);
    expect(isPassingModelFailure(new ModelFailoverError([
      { provider: 'a', model: 'm', kind: 'server', message: 'x' },
      { provider: 'b', model: 'm', kind: 'rate_limit', message: 'y' },
    ] as never))).toBe(true);
    expect(isPassingModelFailure(new ModelFailoverError([
      { provider: 'a', model: 'm', kind: 'server', message: 'x' },
      { provider: 'b', model: 'm', kind: 'auth', message: 'y' },
    ] as never))).toBe(false);
  });

  it('waits twice as long before each retry, then gives up with the last error', async () => {
    const waits: number[] = [];
    let calls = 0;
    await expect(withModelRetries(
      async () => { calls++; throw apiError(503); },
      { maxAttempts: 3, backoffMs: 100 },
      undefined,
      async (ms) => { waits.push(ms); },
    )).rejects.toMatchObject({ status: 503 });
    expect(calls).toBe(3);
    expect(waits).toEqual([100, 200]);
  });

  it('times out slow work, and leaves work alone with 0', async () => {
    const slow = new Promise<string>((resolve) => setTimeout(() => resolve('late'), 200));
    await expect(withAgentTimeout(slow, 20, 'slow')).rejects.toBeInstanceOf(AgentTimeoutError);
    await expect(withAgentTimeout(Promise.resolve('fine'), 0, 'any')).resolves.toBe('fine');
  });
});

describe('agent limits in the kernel', () => {
  it('defineAgent sets a 120 s limit and one retry, and no concurrency', () => {
    const { definition } = defineAgent({ name: 'plain', instructions: 'Hi.' } as AgentSpec);
    expect(definition.config.timeoutMs).toBe(120_000);
    expect(definition.config.retries).toEqual({ maxAttempts: 2, backoffMs: 1000 });
    expect(definition.config).not.toHaveProperty('concurrency');
    const custom = defineAgent({ name: 'custom', instructions: 'Hi.', timeoutMs: 5_000, retries: 0 } as AgentSpec);
    expect(custom.definition.config.timeoutMs).toBe(5_000);
    expect(custom.definition.config.retries?.maxAttempts).toBe(1);
  });

  it('fails an intent that takes longer than the agent allows', async () => {
    const provider = scriptedProvider(() => new Promise((resolve) => setTimeout(() => resolve({ content: 'late' }), 2_000)));
    const kernel = await startKernel(provider, { timeoutMs: 100 });
    const started = Date.now();

    const intent = await kernel.submit({ goal: 'Take your time' });

    expect(intent.result?.success).toBe(false);
    expect(intent.result?.summary).toMatch(/timed out after 100 ms/);
    expect(Date.now() - started).toBeLessThan(1_500);
  });

  it('retries a model call that failed with 503 and succeeds', async () => {
    const provider = scriptedProvider((call) => {
      if (call === 1) throw apiError(503);
      return { content: 'Second time lucky.' };
    });
    const kernel = await startKernel(provider);
    const retries: unknown[] = [];
    kernel.events.subscribe('agent.model_retry', (event) => { retries.push(event.data); });

    const intent = await kernel.submit({ goal: 'Hello?' });

    expect(intent.result?.success).toBe(true);
    expect(intent.result?.summary).toBe('Second time lucky.');
    expect(provider.calls()).toBe(2);
    expect(retries).toHaveLength(1);
  });

  it('does not retry a rejected key', async () => {
    const provider = scriptedProvider(() => { throw apiError(401); });
    const kernel = await startKernel(provider, { retries: 3 });

    const intent = await kernel.submit({ goal: 'Hello?' });

    expect(intent.result?.success).toBe(false);
    expect(provider.calls()).toBe(1);
  });

  it('tries as often as the agent says', async () => {
    const provider = scriptedProvider(() => { throw apiError(429); });
    const kernel = await startKernel(provider, { retries: 2 });

    const intent = await kernel.submit({ goal: 'Hello?' });

    expect(intent.result?.success).toBe(false);
    expect(provider.calls()).toBe(3);
  });

  it('streams the answer through onToken, with the usual intent events', async () => {
    const provider = scriptedProvider(() => ({ content: 'unused' }));
    provider.stream = async function* (req: CompletionRequest): AsyncGenerator<StreamChunk> {
      for (const piece of ['Hel', 'lo', '!']) yield { content: piece, model: req.model, provider: 'scripted' } as StreamChunk;
    };
    const kernel = await startKernel(provider);
    const events: string[] = [];
    kernel.events.subscribe('intent.*', (event) => { events.push(event.eventType); });
    const tokens: string[] = [];

    const intent = await kernel.submit({ goal: 'Say hello' }, { onToken: (t) => tokens.push(t) });

    expect(tokens).toEqual(['Hel', 'lo', '!']);
    expect(intent.result?.success).toBe(true);
    expect(intent.result?.summary).toBe('Hello!');
    expect(events).toContain('intent.created');
    expect(events).toContain('intent.completed');
  });

  it('streams every turn of a tool-calling answer, with a blank line between turns', async () => {
    const provider = scriptedProvider(() => ({ content: 'unused' }));
    const requests: CompletionRequest[] = [];
    provider.stream = async function* (req: CompletionRequest): AsyncGenerator<StreamChunk> {
      requests.push(req);
      if (requests.length === 1) {
        const tool = req.tools!.find((t) => t.name.endsWith('date-time'))!;
        yield { content: 'Let me check.', done: false } as StreamChunk;
        yield { content: '', done: true, toolCalls: [{ id: 't1', name: tool.name, arguments: {} }] } as StreamChunk;
        return;
      }
      yield { content: 'It is ', done: false } as StreamChunk;
      yield { content: 'now.', done: true } as StreamChunk;
    };
    const kernel = await startKernel(provider);
    const tokens: string[] = [];

    const intent = await kernel.submit({ goal: 'What time is it?' }, { onToken: (t) => tokens.push(t) });

    expect(tokens.join('')).toBe('Let me check.\n\nIt is now.');
    expect(intent.result?.summary).toBe('It is now.');
    expect(requests).toHaveLength(2);
    expect(requests[1].messages.some((m) => m.role === 'tool')).toBe(true);
  });

  it("tries an agent's own model turn again when nobody was reading along", async () => {
    let streams = 0;
    const provider = scriptedProvider((call) => { if (call === 1) throw apiError(503); return { content: 'whole' }; });
    provider.stream = async function* (): AsyncGenerator<StreamChunk> {
      streams++;
      yield { content: 'Half', done: false } as StreamChunk;
      throw apiError(503);
    };
    const kernel = await startKernel(provider, { retries: 1 });
    const { definition } = defineAgent({ name: 'helper', instructions: 'Hi.' } as AgentSpec);
    const id = kernel.agentRegistry.list()[0].id;
    kernel.agentRegistry.register(
      { ...kernel.agentRegistry.list()[0], id, config: { ...definition.config, retries: { maxAttempts: 2, backoffMs: 5 } } },
      async (_intent, _context, tools) => {
        const { content } = await tools.turn({ messages: [{ role: 'user', content: 'hi' }] });
        return { success: true, summary: content, data: content, evidence: { sources: [], confidence: 1, reasoning: '' }, durationMs: 1 };
      },
    );

    const intent = await kernel.submit({ goal: 'Hello?' });
    expect(intent.result?.summary).toBe('whole');
    expect([provider.calls(), streams]).toEqual([2, 0]);
  });

  it('reports a budget that ran out on the last answer, not "too many tools"', async () => {
    const provider = scriptedProvider(() => ({ content: '' }));
    const complete = provider.complete;
    provider.complete = async (req) => {
      const tool = req.tools?.find((t) => t.name.endsWith('date-time'));
      if (!tool) throw new BudgetExceededError('no budget left');
      return { ...(await complete(req)), toolCalls: [{ id: 't', name: tool.name, arguments: {} }] };
    };
    const kernel = await startKernel(provider);

    const intent = await kernel.submit({ goal: 'What time is it?' });
    expect(intent.result?.success).toBe(false);
    expect(JSON.stringify(intent.result)).toContain('no budget left');
  });

  it('does not retry a stream that already sent text', async () => {
    let streams = 0;
    const provider = scriptedProvider(() => ({ content: 'unused' }));
    provider.stream = async function* (): AsyncGenerator<StreamChunk> {
      streams++;
      yield { content: 'Half an ans', done: false } as StreamChunk;
      throw apiError(503);
    };
    const kernel = await startKernel(provider, { retries: 3 });

    const intent = await kernel.submit({ goal: 'Hello?' }, { onToken: () => {} });

    expect(intent.result?.success).toBe(false);
    expect(streams).toBe(1);
  });
});
