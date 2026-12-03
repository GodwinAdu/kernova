// @vitest-environment happy-dom
/**
 * useChat rendered with React: a reply streaming in, stopping it, resuming a thread, and errors.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { KernovaClient, type FetchInit, type FetchLike, type ResponseLike } from '../client.js';
import { KernovaClientProvider } from './provider.js';
import { useChat, type UseChatOptions, type UseChatReturn } from './use-chat.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const delta = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;

/** A streamed reply the test writes to piece by piece; aborting the request errors it, like fetch */
function controlledReply(init: FetchInit) {
  const encoder = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start(c) { controller = c; } });
  init.signal?.addEventListener('abort', () => controller.error(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  return {
    response: { ok: true, status: 200, body, text: async () => '' } satisfies ResponseLike,
    write: (text: string) => controller.enqueue(encoder.encode(text)),
    end: () => controller.close(),
  };
}

const json = (status: number, value: unknown): ResponseLike => ({
  ok: status < 300, status, body: null, text: async () => JSON.stringify(value),
});

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
});

function renderChat(fetch: FetchLike, options?: UseChatOptions) {
  const result: { current: UseChatReturn } = { current: undefined as unknown as UseChatReturn };
  function Probe() {
    result.current = useChat('assistant', options);
    return null;
  }
  const client = new KernovaClient({ baseUrl: 'http://kernova.test', fetch });
  root = createRoot(document.createElement('div'));
  act(() => root!.render(createElement(KernovaClientProvider, { client }, createElement(Probe))));
  return result;
}

/** Lets pending promises and stream reads settle inside act() */
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)); });

describe('useChat', () => {
  it('shows the reply as it streams in, then keeps it in the conversation', async () => {
    let reply!: ReturnType<typeof controlledReply>;
    const sent: FetchInit[] = [];
    const chat = renderChat(async (_url, init) => { sent.push(init); reply = controlledReply(init); return reply.response; });

    let done!: Promise<void>;
    act(() => { done = chat.current.send('  Plan my morning  '); });
    await settle();
    expect(chat.current.isLoading).toBe(true);
    expect(chat.current.messages).toMatchObject([{ role: 'user', content: 'Plan my morning' }]);

    reply.write(delta('Start with '));
    await settle();
    expect(chat.current.streamingText).toBe('Start with ');

    reply.write(delta('deep work.'));
    reply.write('data: [DONE]\n\n');
    reply.end();
    await act(async () => { await done; });

    expect(chat.current.isLoading).toBe(false);
    expect(chat.current.streamingText).toBe('');
    expect(chat.current.messages.map(m => [m.role, m.content])).toEqual([
      ['user', 'Plan my morning'],
      ['assistant', 'Start with deep work.'],
    ]);
    expect(JSON.parse(sent[0].body!)).toMatchObject({ input: 'Plan my morning', threadId: chat.current.threadId });
  });

  it('keeps what arrived when the reply is stopped', async () => {
    let reply!: ReturnType<typeof controlledReply>;
    const chat = renderChat(async (_url, init) => { reply = controlledReply(init); return reply.response; });

    let done!: Promise<void>;
    act(() => { done = chat.current.send('Write a long essay'); });
    await settle();
    reply.write(delta('The first paragraph'));
    await settle();

    act(() => chat.current.stop());
    await act(async () => { await done; });

    expect(chat.current.error).toBeNull();
    expect(chat.current.messages.at(-1)).toMatchObject({ role: 'assistant', content: 'The first paragraph', stopped: true });
  });

  it("loads a resumed thread's earlier messages", async () => {
    const urls: string[] = [];
    const chat = renderChat(async url => {
      urls.push(url);
      return json(200, { messages: [
        { id: 'm1', role: 'user', content: 'Remind me to call mum', createdAt: '2026-11-27T10:00:00Z' },
        { id: 'm2', role: 'assistant', content: 'Done, 6pm today.', createdAt: '2026-11-27T10:00:02Z' },
      ] });
    }, { threadId: 'thread_old' });
    await settle();

    expect(urls[0]).toBe('http://kernova.test/threads/thread_old/messages');
    expect(chat.current.threadId).toBe('thread_old');
    expect(chat.current.messages.map(m => m.content)).toEqual(['Remind me to call mum', 'Done, 6pm today.']);
  });

  it('reports a failed send and keeps the message the user wrote', async () => {
    const errors: Error[] = [];
    const chat = renderChat(async () => json(500, { error: 'No model provider is configured' }), { onError: e => errors.push(e) });

    await act(async () => { await chat.current.send('hello'); });

    expect(chat.current.error?.message).toBe('No model provider is configured');
    expect(errors).toHaveLength(1);
    expect(chat.current.messages.map(m => m.role)).toEqual(['user']);
    expect(chat.current.isLoading).toBe(false);
  });

  it('ignores a second message while a reply is still coming, and starts over on reset', async () => {
    let calls = 0;
    let reply!: ReturnType<typeof controlledReply>;
    const chat = renderChat(async (_url, init) => { calls++; reply = controlledReply(init); return reply.response; });

    act(() => { void chat.current.send('first'); });
    await settle();
    await act(async () => { await chat.current.send('second'); });
    expect(calls).toBe(1);

    const before = chat.current.threadId;
    act(() => chat.current.reset());
    await settle();
    expect(chat.current.messages).toEqual([]);
    expect(chat.current.threadId).not.toBe(before);
    expect(chat.current.isLoading).toBe(false);
  });
});
