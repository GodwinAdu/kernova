/**
 * A server that answers at once and then sends only keep-alive comments (AI Horde does while a
 * request waits in its queue) times out like one that never answers, so the next model is tried.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OpenAICompatibleProvider } from './openai-compatible-provider.js';
import { classifyModelError } from './failover.js';

let server: Server;
let url = '';
const timers: NodeJS.Timeout[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    if (req.url?.includes('answers')) {
      res.end('data: {"choices":[{"delta":{"content":"hi"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
      return;
    }
    // Queued: only comments, forever
    const timer = setInterval(() => res.write(': horde queue_position=12 wait_time=388\n\n'), 20);
    timers.push(timer);
    res.on('close', () => clearInterval(timer));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  timers.forEach(clearInterval);
  server.closeAllConnections();
  server.close();
});

describe('streaming timeout', () => {
  it('ends the wait when only keep-alive comments come', async () => {
    const queued = new OpenAICompatibleProvider({ id: 'aihorde', name: 'AI Horde', baseUrl: `${url}/queued`, apiKey: 'k', timeoutMs: 1000, maxRetries: 0 });
    const started = Date.now();
    const read = async () => { for await (const _chunk of queued.stream({ messages: [{ role: 'user', content: 'hi' }] })) { /* nothing comes */ } };
    const error = await read().then(() => null, (err: Error) => err);
    expect(error?.message).toBe('AI Horde sent no answer within 1s (timed out)');
    expect(classifyModelError(error).kind).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('reads a stream that answers as before', async () => {
    const answers = new OpenAICompatibleProvider({ id: 'x', name: 'X', baseUrl: `${url}/answers`, apiKey: 'k', timeoutMs: 10_000, maxRetries: 0 });
    let text = '';
    for await (const chunk of answers.stream({ messages: [{ role: 'user', content: 'hi' }] })) text += chunk.content;
    expect(text).toBe('hi');
  });
});
