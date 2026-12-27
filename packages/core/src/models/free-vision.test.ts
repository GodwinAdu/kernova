import { describe, expect, it } from 'vitest';
import type { CompletionRequest, CompletionResponse, StreamChunk } from '@kernova/types';
import type { ModelProvider } from './provider.js';
import { ModelRouter } from './model-router.js';
import { CooldownTracker } from './failover.js';
import { FREE_PROFILES, freeChain, parseFreeProfile } from './free-catalog.js';

function provider(id: string): ModelProvider {
  return {
    id,
    name: id,
    isAvailable: () => true,
    async complete(request): Promise<CompletionResponse> {
      return { content: 'seen', provider: id, model: request.model, usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }, metadata: { latencyMs: 1, finishReason: 'stop' } };
    },
    async *stream(request): AsyncGenerator<StreamChunk> {
      yield { content: '', done: true, provider: id, model: request.model };
    },
  } as ModelProvider;
}

const router = (ids: string[]) => new ModelRouter({
  routing: { default: { provider: 'free', model: 'vision' } },
  providers: ids.map(provider),
  cooldowns: new CooldownTracker(() => 1_000_000),
  explore: false,
  recoveryChecks: false,
});

const textOnly: CompletionRequest = { model: '', messages: [{ role: 'user', content: 'What did the last receipt say?' }] };

describe('free:vision', () => {
  it('is a profile', () => {
    expect(FREE_PROFILES).toContain('vision');
    expect(parseFreeProfile('vision')).toBe('vision');
  });

  it('keeps only models that can see, strongest first', () => {
    const chain = freeChain({ profile: 'vision' });
    expect(chain.length).toBeGreaterThan(0);
    expect(chain.every(m => m.vision)).toBe(true);
    const lasting = chain.filter(m => m.tier === 'free');
    expect(lasting.map(m => m.qualityRank)).toEqual([...lasting.map(m => m.qualityRank)].sort((a, b) => a - b));
  });

  it('sends even a turn without an image to a model that can see', async () => {
    const answer = await router(['groq', 'gemini']).complete(textOnly);
    expect(answer.provider).toBe('gemini');
  });

  it('says so when no key the app has gives a model that can see', async () => {
    await expect(router(['groq']).complete(textOnly)).rejects.toThrow(/images/);
  });
});
