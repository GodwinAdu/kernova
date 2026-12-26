import { describe, expect, it } from 'vitest';
import type { CompletionRequest, CompletionResponse, StreamChunk } from '@kernova/types';
import type { ModelProvider } from './provider.js';
import { ModelRouter } from './model-router.js';
import { CooldownTracker } from './failover.js';

const isJudge = (r: CompletionRequest) => String(r.messages.at(-1)?.content ?? '').includes('<answer 1>');

/** A free provider: answers "<id> says ...", merges as the judge, or fails with `fail` */
function provider(id: string, fail?: (r: CompletionRequest) => Error | undefined) {
  const requests: CompletionRequest[] = [];
  const p: ModelProvider & { requests: CompletionRequest[] } = {
    id,
    name: id,
    requests,
    isAvailable: () => true,
    async complete(request): Promise<CompletionResponse> {
      requests.push(request);
      const error = fail?.(request);
      if (error) throw error;
      return {
        content: isJudge(request) ? `merged by ${id}` : `${id} says hi`,
        provider: id,
        model: request.model,
        usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
        metadata: { latencyMs: 1, finishReason: 'stop' },
      };
    },
    async *stream(): AsyncGenerator<StreamChunk> {
      throw new Error('fusion should not stream from the models');
    },
  };
  return p;
}

const down = () => Object.assign(new Error('down (503)'), { status: 503 });

function router(providers: ModelProvider[], model = 'fusion') {
  return new ModelRouter({
    routing: { default: { provider: 'free', model } },
    providers,
    cooldowns: new CooldownTracker(() => 1_000_000),
    explore: false,
    recoveryChecks: false,
  });
}

const hi: CompletionRequest = { model: '', messages: [{ role: 'user', content: 'Write a haiku about Accra.' }] };

describe('free:fusion', () => {
  it('asks three free models from different providers, and a judge merges their answers', async () => {
    const ps = ['groq', 'gemini', 'cerebras', 'openrouter'].map(id => provider(id));
    const r = router(ps);
    const out = await r.complete(hi);
    const answered = ps.filter(p => p.requests.some(q => !isJudge(q)));
    expect(answered).toHaveLength(3);
    expect(new Set(answered.map(p => p.id)).size).toBe(3);
    const judges = ps.flatMap(p => p.requests.filter(isJudge));
    expect(judges).toHaveLength(1);
    // The judge sees the conversation, then each answer
    const judgeAsk = String(judges[0].messages.at(-1)!.content);
    for (const p of answered) expect(judgeAsk).toContain(`${p.id} says hi`);
    expect(judges[0].messages[0]).toEqual(hi.messages[0]);
    expect(judges[0].temperature).toBeLessThanOrEqual(0.2);

    expect(out.content).toMatch(/^merged by /);
    expect(out.metadata.fusion!.answers).toHaveLength(3);
    expect(out.metadata.fusion!.judge).toMatch(/\//);
    // Usage adds up all four calls
    expect(out.usage.totalTokens).toBe(60);
  });

  it('also works named on the request, and streams the merged answer in one piece', async () => {
    const ps = ['groq', 'gemini', 'cerebras'].map(id => provider(id));
    const r = router(ps, '');
    const chunks: StreamChunk[] = [];
    for await (const c of r.stream({ ...hi, provider: 'free', model: 'fusion' })) chunks.push(c);
    expect(chunks.map(c => c.content).join('')).toMatch(/^merged by /);
    expect(chunks.at(-1)).toMatchObject({ done: true, finishReason: 'stop' });
  });

  it('keeps going when some models fail, and needs no judge for one answer', async () => {
    const ps = [provider('groq', down), provider('gemini', down), provider('cerebras')];
    const r = router(ps);
    const out = await r.complete(hi);
    expect(out.content).toBe('cerebras says hi');
    expect(out.metadata.fusion).toEqual({ answers: [expect.stringMatching(/^cerebras\//)] });
    expect(ps.flatMap(p => p.requests).filter(isJudge)).toHaveLength(0);
  });

  it('lets the strongest answer stand when no judge answers', async () => {
    const ps = ['groq', 'gemini', 'cerebras'].map(id => provider(id, r => (isJudge(r) ? down() : undefined)));
    const out = await router(ps).complete(hi);
    expect(out.content).toMatch(/ says hi$/);
    expect(out.metadata.fusion!.judge).toBeUndefined();
    expect(out.metadata.fusion!.answers).toHaveLength(3);
  });

  it("doesn't fuse requests with tools: the free chain answers", async () => {
    const ps = ['groq', 'gemini', 'cerebras'].map(id => provider(id));
    const out = await router(ps).complete({ ...hi, tools: [{ name: 'lookup', description: 'Looks up', parameters: { type: 'object', properties: {} } }] });
    expect(ps.flatMap(p => p.requests)).toHaveLength(1);
    expect(out.metadata.fusion).toBeUndefined();
  });

  it('is the smart chain when it comes as a fallback', async () => {
    const main = provider('openai', down);
    const ps = [main, provider('groq')];
    const r = new ModelRouter({
      routing: { default: { provider: 'openai', model: 'gpt' }, fallbacks: [{ provider: 'free', model: 'fusion' }] },
      providers: ps,
      cooldowns: new CooldownTracker(() => 1_000_000),
      explore: false,
      recoveryChecks: false,
    });
    await expect(r.complete(hi)).resolves.toMatchObject({ content: 'groq says hi' });
  });
});
