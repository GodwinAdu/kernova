/**
 * `app.stream()` goes through an agent like `ask()` (events, budget); `app.streamModel()` asks
 * the model router directly.
 */
import { describe, it, expect, afterEach } from 'vitest';
import type { CompletionRequest, StreamChunk } from '@kernova/types';
import { Kernova } from '../kernova.js';

function streamingProvider(pieces: string[], fail?: Error) {
  const requests: CompletionRequest[] = [];
  return {
    requests,
    id: 'streamer',
    name: 'Streamer',
    defaultModel: 'streamer-1',
    isAvailable: () => true,
    async complete(req: CompletionRequest) {
      requests.push(req);
      if (fail) throw fail;
      return {
        content: pieces.join(''),
        model: req.model,
        provider: 'streamer',
        usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
        metadata: { latencyMs: 1, finishReason: 'stop' as const },
      };
    },
    async *stream(req: CompletionRequest): AsyncGenerator<StreamChunk> {
      requests.push(req);
      if (fail) throw fail;
      for (let i = 0; i < pieces.length; i++) {
        const last = i === pieces.length - 1;
        yield {
          content: pieces[i],
          done: last,
          ...(last && { usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } }),
        } as StreamChunk;
      }
    },
  };
}

let app: Kernova | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function collect(stream: AsyncGenerator<string>) {
  const tokens: string[] = [];
  for await (const token of stream) tokens.push(token);
  return tokens;
}

describe('app.stream()', () => {
  it("streams the agent's answer, with intent events and the owner's budget charged", async () => {
    const provider = streamingProvider(['Once ', 'upon ', 'a time.']);
    app = await Kernova.create({ ephemeral: true, providers: [provider as never] });
    app.agent('writer', { instructions: 'You write short stories.' });
    const kernel = app.getKernel();
    const events: string[] = [];
    kernel.events.subscribe('intent.*', (event) => { events.push(event.eventType); });

    const tokens = await collect(app.stream('Tell me a story', { owner: 'reader-1' }));

    expect(tokens).toEqual(['Once ', 'upon ', 'a time.']);
    expect(events).toContain('intent.created');
    expect(events).toContain('intent.completed');
    expect(kernel.budget.getUsage('reader-1').totalTokens).toBe(15);
    // The agent's instructions reached the model: it went through the agent
    expect(JSON.stringify(provider.requests[0].messages)).toContain('You write short stories.');
  });

  it('throws when the intent fails', async () => {
    const provider = streamingProvider([], Object.assign(new Error('Streamer API error (401)'), { status: 401 }));
    app = await Kernova.create({ ephemeral: true, providers: [provider as never] });
    app.agent('writer', { instructions: 'You write short stories.' });

    await expect(collect(app.stream('Tell me a story'))).rejects.toThrow();
  });
});

describe('app.streamModel()', () => {
  it('streams straight from the model, with no agent or intent', async () => {
    const provider = streamingProvider(['Raw ', 'reply']);
    app = await Kernova.create({ ephemeral: true, providers: [provider as never] });
    app.agent('writer', { instructions: 'You write short stories.' });
    const events: string[] = [];
    app.getKernel().events.subscribe('intent.*', (event) => { events.push(event.eventType); });

    const tokens = await collect(app.streamModel('Hello'));

    expect(tokens).toEqual(['Raw ', 'reply']);
    expect(events).toEqual([]);
    expect(JSON.stringify(provider.requests[0].messages)).not.toContain('You write short stories.');
  });
});
