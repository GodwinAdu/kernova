/**
 * A free tier's answer costs nothing, so budgets count it as $0. A paid model's answer without
 * a cost from its provider is still estimated from its tokens.
 */
import { describe, expect, it } from 'vitest';
import type { CompletionRequest, CompletionResponse, StreamChunk } from '@kernova/types';
import type { ModelProvider } from './provider.js';
import { ModelRouter } from './model-router.js';
import { CooldownTracker } from './failover.js';
import { BudgetManager, estimateCostUsd } from '../governance/budget-manager.js';
import { EventBus } from '../events/event-bus.js';

const usage = { promptTokens: 600_000, completionTokens: 400_000, totalTokens: 1_000_000 };

function provider(id: string): ModelProvider {
  return {
    id,
    name: id,
    isAvailable: () => true,
    async complete(request): Promise<CompletionResponse> {
      return { content: 'hi', provider: id, model: request.model, usage: { ...usage }, metadata: { latencyMs: 1, finishReason: 'stop' } };
    },
    async *stream(request): AsyncGenerator<StreamChunk> {
      yield { content: 'hi', done: false, provider: id, model: request.model };
      yield { content: '', done: true, provider: id, model: request.model, usage: { ...usage } };
    },
  } as ModelProvider;
}

const router = (routing: ConstructorParameters<typeof ModelRouter>[0]['routing']) => new ModelRouter({
  routing,
  providers: [provider('groq'), provider('openai')],
  cooldowns: new CooldownTracker(() => 1_000_000),
  explore: false,
  recoveryChecks: false,
});

const hi: CompletionRequest = { model: '', messages: [{ role: 'user', content: 'hi' }] };

describe('the cost of free models', () => {
  it('is $0 for a free answer, streamed or not, and estimated for a paid one', async () => {
    const free = router({ default: { provider: 'free', model: 'fast' } });
    const answered = await free.measureUsage(() => free.complete(hi));
    expect(answered.result.usage.estimatedCostUsd).toBe(0);
    expect(answered.usage.estimatedCostUsd).toBe(0);

    const streamed = await free.measureUsage(async () => { for await (const _ of free.stream(hi)) { /* read it all */ } });
    expect(streamed.usage.estimatedCostUsd).toBe(0);

    const paid = router({ default: { provider: 'openai', model: 'gpt' } });
    const bill = await paid.measureUsage(() => paid.complete(hi));
    expect(bill.usage.estimatedCostUsd).toBeCloseTo(estimateCostUsd(1_000_000));
  });

  it('adds up free and paid calls each at its own cost', async () => {
    const mixed = router({ default: { provider: 'openai', model: 'gpt' } });
    const both = await mixed.measureUsage(async () => {
      await mixed.complete(hi);
      await mixed.complete({ ...hi, provider: 'free', model: 'fast' });
    });
    expect(both.usage.totalTokens).toBe(2_000_000);
    expect(both.usage.estimatedCostUsd).toBeCloseTo(3);
  });

  it('keeps a budget at $0 for free calls', () => {
    const budgets = new BudgetManager(new EventBus());
    budgets.setGlobalBudget({ maxCostUsd: 1 });
    budgets.record('user-1', 1_000_000, 0);
    expect(budgets.check('user-1').allowed).toBe(true);
    budgets.record('user-1', 1_000_000);
    expect(budgets.check('user-1').allowed).toBe(false);
  });
});

describe('what the free models saved', () => {
  it('reports this month\'s free use and its value on a paid model', async () => {
    const free = router({ default: { provider: 'free', model: 'fast' } });
    await free.complete(hi);
    await free.complete(hi);
    // A paid answer isn't counted
    await free.complete({ ...hi, provider: 'openai', model: 'gpt' });

    const report = free.freeReport();
    expect(report.month).toBe(new Date().toISOString().slice(0, 7));
    expect(report.requests).toBe(2);
    expect(report.tokens).toBe(2_000_000);
    expect(report.savedUsd).toBeCloseTo(estimateCostUsd(2_000_000));
    expect(report.costPerMillionTokens).toBeCloseTo(estimateCostUsd(1_000_000));
    // Only models this app can use, Groq's here, with their own counts
    expect(report.models.length).toBeGreaterThan(0);
    expect(report.models.every(m => m.provider === 'groq')).toBe(true);
    expect(report.models.reduce((sum, m) => sum + (m.sharedLimits ? 0 : m.month.requests), 0)).toBeLessThanOrEqual(2);
  });

  it('the report gives the order models are tried in, and which are paused', async () => {
    const r = router({ default: { provider: 'free', model: '' } });
    const [first, second] = r.freeReport('smart').models;
    expect(first.paused).toBeUndefined();
    r.cooldowns.record({ provider: first.provider, model: first.model }, { kind: 'rate_limit', message: 'busy' } as never);
    const after = r.freeReport('smart').models;
    expect(after.find(m => m.model === first.model)!.paused).toMatchObject({ until: expect.any(Number), reason: expect.any(String) });
    expect(after.find(m => m.model === second.model)!.paused).toBeUndefined();
    expect(after.map(m => m.model).sort()).toEqual(r.freeReport().models.map(m => m.model).sort());
  });
});
