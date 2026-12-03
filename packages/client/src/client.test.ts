/**
 * KernovaClient against a fake fetch: what it sends, how it reads streamed replies (with and
 * without a streaming fetch), and the errors it raises.
 */

import { describe, it, expect, vi } from 'vitest';
import { KernovaClient, KernovaError, isAbort, type FetchInit, type FetchLike, type ResponseLike } from './client.js';

function byteStream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

function respond(status: number, text: string, { stream = false } = {}): ResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    body: stream ? byteStream([text]) : null,
    text: async () => text,
  };
}

function fakeFetch(...responses: Array<(init: FetchInit) => ResponseLike | Promise<ResponseLike>>) {
  const calls: Array<{ url: string; init: FetchInit }> = [];
  const fetch: FetchLike = vi.fn(async (url: string, init: FetchInit) => {
    calls.push({ url, init });
    return responses[Math.min(calls.length - 1, responses.length - 1)](init);
  });
  return { fetch, calls };
}

const sse = (...events: string[]) => events.map(e => `data: ${e}\n\n`).join('');
const delta = (content: string) => JSON.stringify({ choices: [{ delta: { content } }] });

async function collect(stream: AsyncGenerator<string>): Promise<string[]> {
  const out: string[] = [];
  for await (const piece of stream) out.push(piece);
  return out;
}

describe('KernovaClient', () => {
  it('sends the message, thread, and the signed-in user token, and returns the reply', async () => {
    const { fetch, calls } = fakeFetch(() => respond(200, JSON.stringify({ content: 'Hi Godwin', threadId: 't1' })));
    const client = new KernovaClient({ baseUrl: 'http://10.0.0.5:4555/', fetch, getToken: async () => 'user-token' });

    const reply = await client.ask('assistant', 'hello', { threadId: 't1' });

    expect(reply).toMatchObject({ content: 'Hi Godwin', threadId: 't1' });
    expect(calls[0].url).toBe('http://10.0.0.5:4555/agents/assistant');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers).toMatchObject({ Authorization: 'Bearer user-token', 'Content-Type': 'application/json' });
    expect(JSON.parse(calls[0].init.body!)).toEqual({ input: 'hello', threadId: 't1' });
  });

  it('sends no Authorization header without a token', async () => {
    const { fetch, calls } = fakeFetch(() => respond(200, '{"content":"ok"}'));
    await new KernovaClient({ baseUrl: 'http://x', fetch, getToken: () => null }).ask('a', 'hi');
    expect(calls[0].init.headers.Authorization).toBeUndefined();
  });

  it('streams the reply piece by piece, skipping heartbeats, until [DONE]', async () => {
    const body = `:ping\n\n${sse(delta('Your '), delta('day '), delta('is clear.'), '[DONE]', delta('ignored'))}`;
    const { fetch, calls } = fakeFetch(() => respond(200, body, { stream: true }));
    const client = new KernovaClient({ baseUrl: 'http://x', fetch });

    expect(await collect(client.stream('assistant', 'my day?'))).toEqual(['Your ', 'day ', 'is clear.']);
    expect(calls[0].url).toBe('http://x/agents/assistant/stream');
    expect(calls[0].init.headers.Accept).toBe('text/event-stream');
  });

  it("reads the whole reply at once when fetch can't stream (React Native's built-in fetch)", async () => {
    const { fetch } = fakeFetch(() => respond(200, sse(delta('All '), delta('at once'), '[DONE]')));
    expect(await collect(new KernovaClient({ baseUrl: 'http://x', fetch }).stream('a', 'hi'))).toEqual(['All ', 'at once']);
  });

  it('raises an error the server sends in the middle of a stream', async () => {
    const { fetch } = fakeFetch(() => respond(200, sse(delta('Partial'), JSON.stringify({ error: 'Model timed out' })), { stream: true }));
    const pieces: string[] = [];
    const run = async () => { for await (const p of new KernovaClient({ baseUrl: 'http://x', fetch }).stream('a', 'hi')) pieces.push(p); };
    await expect(run()).rejects.toMatchObject({ name: 'KernovaError', message: 'Model timed out' });
    expect(pieces).toEqual(['Partial']);
  });

  it("turns an error response into a KernovaError with the server's message and status", async () => {
    const { fetch } = fakeFetch(() => respond(401, '{"error":"Unauthorized. Provide a valid Bearer token."}'));
    const error = await new KernovaClient({ baseUrl: 'http://x', fetch }).ask('a', 'hi').catch(e => e);
    expect(error).toBeInstanceOf(KernovaError);
    expect(error).toMatchObject({ status: 401, message: 'Unauthorized. Provide a valid Bearer token.' });
  });

  it("names the server address when it can't be reached", async () => {
    const fetch: FetchLike = async () => { throw new TypeError('Network request failed'); };
    const error = await new KernovaClient({ baseUrl: 'http://192.168.1.20:4555', fetch }).health().catch(e => e);
    expect(error).toMatchObject({ status: 0 });
    expect(error.message).toContain('http://192.168.1.20:4555');
  });

  it('passes cancellation through as an AbortError', async () => {
    // Like the real fetch: rejects once the signal is aborted, including before the call
    const fetch: FetchLike = (_url, init) => new Promise((_resolve, reject) => {
      const abort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
      if (init.signal!.aborted) abort();
      else init.signal!.addEventListener('abort', abort);
    });
    const controller = new AbortController();
    const pending = new KernovaClient({ baseUrl: 'http://x', fetch }).ask('a', 'hi', { signal: controller.signal });
    controller.abort();
    expect(isAbort(await pending.catch(e => e))).toBe(true);
  });

  it('lists, reads, and deletes threads', async () => {
    const { fetch, calls } = fakeFetch(
      () => respond(200, '{"threads":[{"id":"t1","title":"Plans"}]}'),
      () => respond(200, '{"messages":[{"id":"m1","role":"user","content":"hi"}]}'),
      () => respond(200, '{}'),
    );
    const client = new KernovaClient({ baseUrl: 'http://x', fetch });
    expect(await client.threads.list()).toEqual([{ id: 't1', title: 'Plans' }]);
    expect(await client.threads.messages('t 1', { limit: 20, before: 'm/9' })).toHaveLength(1);
    await client.threads.delete('t1');
    expect(calls.map(c => `${c.init.method} ${c.url}`)).toEqual([
      'GET http://x/threads',
      'GET http://x/threads/t%201/messages?limit=20&before=m%2F9',
      'DELETE http://x/threads/t1',
    ]);
  });
});
