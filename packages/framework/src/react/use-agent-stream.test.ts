// @vitest-environment happy-dom
/**
 * useAgentStream reads replies whose events arrive split across network chunks (it used to
 * paste the raw JSON of a split event into the reply), and keeps a stopped reply's text.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { KernovaProvider } from './provider.js';
import { useAgentStream, type UseAgentStreamReturn } from './use-agent-stream.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  vi.unstubAllGlobals();
});

function render() {
  const result: { current: UseAgentStreamReturn } = { current: undefined as unknown as UseAgentStreamReturn };
  function Probe() {
    result.current = useAgentStream('assistant');
    return null;
  }
  root = createRoot(document.createElement('div'));
  act(() => root!.render(createElement(KernovaProvider, { baseUrl: 'http://kernova.test', children: createElement(Probe) })));
  return result;
}

function streamOf(chunks: string[]): Response {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

describe('useAgentStream', () => {
  it('joins events that arrive split across chunks', async () => {
    const event = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
    const whole = `:ping\n\n${event('Your 9am ')}${event('moved to 10.')}data: [DONE]\n\n`;
    // Cut in the middle of the JSON of each event
    vi.stubGlobal('fetch', vi.fn(async () => streamOf([whole.slice(0, 25), whole.slice(25, 70), whole.slice(70)])));

    const chat = render();
    await act(async () => { await chat.current.send('what changed?'); });

    expect(chat.current.messages.map(m => m.content)).toEqual(['what changed?', 'Your 9am moved to 10.']);
    expect(chat.current.error).toBeNull();
  });

  it('says what the agent is doing until its answer continues', async () => {
    const encoder = new TextEncoder();
    let push!: (event: unknown) => void;
    let end!: () => void;
    const body = new ReadableStream({
      start(controller) {
        push = event => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        end = () => controller.close();
      },
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status: 200 })));
    const tick = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });

    const chat = render();
    let sending!: Promise<void>;
    act(() => { sending = chat.current.send('what is new?'); });
    push({ status: 'Searching the web…', tool: { id: '1', name: 'web-search', state: 'running' } });
    await tick();
    expect(chat.current.status).toBe('Searching the web…');
    expect(chat.current.streamingContent).toBe('');

    push({ choices: [{ delta: { content: 'Quite a lot.' } }] });
    await tick();
    expect(chat.current.status).toBeNull();
    end();
    await act(async () => { await sending; });
    expect(chat.current.messages.at(-1)?.content).toBe('Quite a lot.');
  });

  it('reports an error the server sends in the stream', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => streamOf([`data: ${JSON.stringify({ error: 'Model timed out' })}\n\n`])));

    const chat = render();
    await act(async () => { await chat.current.send('hello'); });

    expect(chat.current.error?.message).toBe('Model timed out');
  });
});
