/**
 * Budgets that hold (R1 of docs/runtime-plan.md): counts by the clock, kept across restarts in
 * kernova.db, reserved before an intent, checked between model calls, and charged even when it fails.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompletionRequest, CompletionResponse } from '@kernova/types';
import { EventBus } from '../events/event-bus.js';
import { BudgetManager, SqliteBudgetStore } from '../governance/budget-manager.js';
import { KernovaKernel, estimateIntentTokens, type KernelConfig } from '../kernel.js';
import { defineAgent } from '../define-agent.js';
import type { ModelProvider } from '../models/provider.js';

const dirs: string[] = [];
const kernels: KernovaKernel[] = [];
afterEach(async () => {
  while (kernels.length) await kernels.pop()!.stop();
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'kn-budget-'));
  dirs.push(dir);
  return dir;
};

describe('the budget manager', () => {
  it('starts hourly and daily counts again with the clock, keeping the total', () => {
    let time = Date.parse('2026-12-21T10:30:00Z');
    const budget = new BudgetManager(new EventBus(), { now: () => time });
    budget.setIdentityBudget('user-1', { maxTokensPerHour: 1000, maxTokensPerDay: 1500 });
    budget.record('user-1', 900);
    expect(budget.check('user-1', 200).reason).toContain('Hourly token budget');
    time = Date.parse('2026-12-21T11:00:01Z');
    expect(budget.check('user-1', 200).allowed).toBe(true);
    budget.record('user-1', 500);
    expect(budget.check('user-1', 200).reason).toContain('Daily token budget');
    time = Date.parse('2026-12-22T00:00:01Z');
    expect(budget.check('user-1', 200).allowed).toBe(true);
    expect(budget.getUsage('user-1')).toMatchObject({ totalTokens: 1400, tokensToday: 0, tokensThisHour: 0 });
  });

  it('keeps usage in SQLite: a new manager on the same file sees it', () => {
    const path = join(tempDir(), 'kernova.db');
    const first = new SqliteBudgetStore(path);
    new BudgetManager(new EventBus(), { store: first }).record('user-1', 700, 0.01);
    first.close();
    const second = new SqliteBudgetStore(path);
    const budget = new BudgetManager(new EventBus(), { store: second });
    expect(budget.getUsage('user-1')).toMatchObject({ totalTokens: 700, tokensToday: 700, totalRequests: 1, estimatedCostUsd: 0.01 });
    expect(budget.getGlobalUsage().totalTokens).toBe(700);
    second.close();
  });

  it("doesn't let two intents both take the last of a budget", () => {
    const budget = new BudgetManager(new EventBus());
    budget.setIdentityBudget('user-1', { maxTokensPerDay: 1000 });
    const first = budget.reserve('user-1', 600);
    expect(first.allowed).toBe(true);
    const second = budget.reserve('user-1', 600);
    expect(second.allowed).toBe(false);
    // The first used less than it reserved: the rest is free again
    budget.settle(first.id, { totalTokens: 200 });
    expect(budget.reserve('user-1', 600).allowed).toBe(true);
    expect(budget.getUsage('user-1').tokensToday).toBe(200);
  });

  it('stops an intent between calls once what it used reaches a limit, its own or the per-intent one', () => {
    const budget = new BudgetManager(new EventBus());
    budget.setIdentityBudget('user-1', { maxTokensPerDay: 3000 });
    const reservation = budget.reserve('user-1', 500);
    expect(budget.guard(reservation.id!, 2999).allowed).toBe(true);
    expect(budget.guard(reservation.id!, 3000).reason).toContain('Daily token budget');

    budget.setGlobalBudget({ maxTokensPerIntent: 2000 });
    // The reservation is capped at the per-intent limit, so a large estimate isn't refused for it
    const capped = budget.reserve('user-2', 50_000);
    expect(capped.allowed).toBe(true);
    expect(budget.guard(capped.id!, 2000).reason).toContain('maxTokensPerIntent');
  });

  it('charges a failed intent what it used, and forgets its reservation', () => {
    const budget = new BudgetManager(new EventBus());
    budget.setIdentityBudget('user-1', { maxTokensPerDay: 1000 });
    const reservation = budget.reserve('user-1', 900);
    budget.settle(reservation.id, { totalTokens: 300 });
    budget.settle(reservation.id, { totalTokens: 300 }); // twice: charged once
    expect(budget.getUsage('user-1').tokensToday).toBe(300);
    expect(budget.reserve('user-1', 700).allowed).toBe(true);
  });
});

/** A model that asks for the date-time tool every time, 1,000 tokens a call: a loop that doesn't end by itself */
function loopingProvider() {
  const calls: CompletionRequest[] = [];
  const provider: ModelProvider & { calls: CompletionRequest[] } = {
    calls,
    id: 'loop',
    name: 'Loop',
    defaultModel: 'loop-1',
    isAvailable: () => true,
    async complete(req): Promise<CompletionResponse> {
      calls.push(req);
      const tool = req.tools?.find(t => t.name.endsWith('date-time'));
      return {
        content: tool ? '' : 'done',
        model: req.model,
        provider: 'loop',
        usage: { promptTokens: 900, completionTokens: 100, totalTokens: 1000 },
        metadata: { latencyMs: 1, finishReason: tool ? 'tool_calls' : 'stop' },
        ...(tool && { toolCalls: [{ id: `t${calls.length}`, name: tool.name, arguments: {} }] }),
      };
    },
  };
  return provider;
}

async function startKernel(provider: ModelProvider, config: Partial<KernelConfig>) {
  const kernel = new KernovaKernel({ environment: 'development', providers: [provider], toolPolicy: { allow: ['date-time'] }, ...config });
  kernels.push(kernel);
  await kernel.start();
  const defined = defineAgent({
    name: 'helper',
    description: 'general helper',
    capabilities: [{ id: 'query', name: 'query', description: 'answers', confidence: 0.9 }],
    tools: ['date-time'],
    instructions: 'You are helpful.',
    maxTokens: 100,
  });
  kernel.agentRegistry.register(defined.definition, defined.executor);
  return kernel;
}

describe('a kernel with a budget', () => {
  it('stops a tool loop that would use 3 times the budget at the limit, says why, and charges what it used', async () => {
    const provider = loopingProvider();
    const kernel = await startKernel(provider, { ephemeral: true });
    kernel.budget.setIdentityBudget('user-1', { maxTokensPerDay: 3000 });

    const intent = await kernel.submit({ goal: 'What time is it?', owner: 'user-1' });

    expect(intent.intentStatus).toBe('failed');
    expect(intent.result?.summary).toContain('Budget exceeded: Daily token budget exceeded for "user-1"');
    // Three calls of 1,000 reach the 3,000 limit: the fourth isn't made
    expect(provider.calls).toHaveLength(3);
    expect(kernel.budget.getUsage('user-1').tokensToday).toBe(3000);
    // Nothing is left reserved: the next intent is refused for what was used, before any call
    const next = await kernel.submit({ goal: 'And now?', owner: 'user-1' }).catch((e: Error) => e);
    expect(next instanceof Error ? next.message : next.result?.summary).toContain('Budget exceeded');
    expect(provider.calls).toHaveLength(3);
  });

  it('keeps what was used across a restart, in kernova.db', async () => {
    const dataDir = tempDir();
    const first = await startKernel(loopingProvider(), { dataDir });
    first.budget.setIdentityBudget('user-1', { maxTokensPerDay: 2000 });
    await first.submit({ goal: 'What time is it?', owner: 'user-1' });
    expect(first.budget.getUsage('user-1').tokensToday).toBe(2000);
    await first.stop();
    kernels.splice(kernels.indexOf(first), 1);

    const provider = loopingProvider();
    const second = await startKernel(provider, { dataDir });
    expect(second.budget.getUsage('user-1').tokensToday).toBe(2000);
    second.budget.setIdentityBudget('user-1', { maxTokensPerDay: 2000 });
    const refused = await second.submit({ goal: 'And now?', owner: 'user-1' }).catch((e: Error) => e);
    expect(refused instanceof Error ? refused.message : refused.result?.summary).toContain('Budget exceeded');
    expect(provider.calls).toHaveLength(0);
  });

  it('reserves the goal, the instructions and the answer', () => {
    expect(estimateIntentTokens('x'.repeat(400), 'y'.repeat(400), 500)).toBe(700);
    expect(estimateIntentTokens('hi', undefined, undefined)).toBe(1 + 1024);
  });
});
