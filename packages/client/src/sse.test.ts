/**
 * SSE parsing: events split across network chunks, several in one chunk, heartbeats, CRLF,
 * and UTF-8 characters cut in half, with and without TextDecoder (some React Native engines).
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { createUtf8Decoder, parseEventData, readEventData } from './sse.js';

afterEach(() => vi.unstubAllGlobals());

/** A body that delivers exactly these chunks */
function byteStream(chunks: Array<string | Uint8Array>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(typeof chunk === 'string' ? encoder.encode(chunk) : chunk);
      controller.close();
    },
  });
}

async function collect(chunks: Array<string | Uint8Array>): Promise<string[]> {
  const out: string[] = [];
  for await (const data of readEventData(byteStream(chunks))) out.push(data);
  return out;
}

describe('readEventData', () => {
  it('joins events split across chunks and separates several in one chunk', async () => {
    expect(await collect(['data: {"a":', '1}\n', '\ndata: two\n\ndata: thr', 'ee\n\n'])).toEqual(['{"a":1}', 'two', 'three']);
  });

  it('skips heartbeats and comments', async () => {
    expect(await collect([':ping\n\n', 'data: hello\n\n', ': comment\n\n', 'data: [DONE]\n\n'])).toEqual(['hello', '[DONE]']);
  });

  it('reads CRLF line endings, even when \\r and \\n arrive in different chunks', async () => {
    expect(await collect(['data: one\r\n\r', '\ndata: two\r\n\r\n'])).toEqual(['one', 'two']);
  });

  it('joins multi-line data and keeps a last event that has no closing blank line', async () => {
    expect(await collect(['data: line 1\ndata: line 2\n\n', 'data: tail'])).toEqual(['line 1\nline 2', 'tail']);
  });

  it('keeps a character whose bytes are split between chunks', async () => {
    const bytes = new TextEncoder().encode('data: café 👋\n\n');
    const cut = bytes.indexOf(0xf0) + 2; // inside the emoji
    expect(await collect([bytes.slice(0, 4), bytes.slice(4, cut), bytes.slice(cut)])).toEqual(['café 👋']);
  });

  it('decodes UTF-8 without TextDecoder', async () => {
    vi.stubGlobal('TextDecoder', undefined);
    const bytes = new TextEncoder().encode('data: Ɛte sɛn? 你好 👋🏽\n\n');
    const chunks = Array.from(bytes, b => new Uint8Array([b])); // one byte at a time
    expect(await collect(chunks)).toEqual(['Ɛte sɛn? 你好 👋🏽']);
  });
});

describe('createUtf8Decoder fallback', () => {
  it('turns a truncated character at the end into a replacement character', () => {
    vi.stubGlobal('TextDecoder', undefined);
    const decoder = createUtf8Decoder();
    const bytes = new TextEncoder().encode('ok €');
    expect(decoder.decode(bytes.slice(0, -1))).toBe('ok ');
    expect(decoder.flush()).toBe('�');
  });
});

describe('parseEventData', () => {
  it('reads every event from a complete body', () => {
    expect(parseEventData(':ping\n\ndata: a\n\ndata: b\n\ndata: [DONE]\n\n')).toEqual(['a', 'b', '[DONE]']);
  });
});
