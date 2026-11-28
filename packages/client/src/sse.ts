/**
 * Server-Sent Events parsing that works in browsers, Node, and React Native.
 *
 * Events may arrive split across network chunks, or several in one chunk, so text is buffered
 * until an event's closing blank line. Comment lines (":ping" heartbeats) are skipped.
 */

/** The minimum of a ReadableStream this needs (browser, Node, and expo/fetch bodies all have it) */
export interface ByteStream {
  getReader(): {
    read(): Promise<{ done: boolean; value?: Uint8Array }>;
    releaseLock(): void;
    cancel?(reason?: unknown): Promise<void>;
  };
}

/** Yields the data of each event in an SSE body, as it arrives */
export async function* readEventData(body: ByteStream): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = createUtf8Decoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      buffer += decoder.decode(value);
      const { events, rest } = splitEvents(buffer);
      buffer = rest;
      for (const data of events) yield data;
    }
    buffer += decoder.flush();
    // The last event may end without its blank line
    const last = eventData(buffer);
    if (last !== undefined) yield last;
  } finally {
    reader.releaseLock();
  }
}

/** The data of each event in a complete SSE text (for fetch implementations that can't stream) */
export function parseEventData(text: string): string[] {
  const { events, rest } = splitEvents(text);
  const last = eventData(rest);
  return last === undefined ? events : [...events, last];
}

/** Splits complete events (ended by a blank line) from the unfinished text after them */
function splitEvents(text: string): { events: string[]; rest: string } {
  // A "\r" at the very end may be the first half of a "\r\n" still on its way
  const held = text.endsWith('\r') ? '\r' : '';
  const normalized = (held ? text.slice(0, -1) : text).replace(/\r\n?/g, '\n');
  const parts = normalized.split('\n\n');
  const rest = (parts.pop() ?? '') + held;
  const events: string[] = [];
  for (const part of parts) {
    const data = eventData(part);
    if (data !== undefined) events.push(data);
  }
  return { events, rest };
}

/** An event's data (its `data:` lines joined), or undefined when it has none (comments, heartbeats) */
function eventData(block: string): string | undefined {
  const lines: string[] = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('data:')) lines.push(line.slice(line.startsWith('data: ') ? 6 : 5));
  }
  return lines.length > 0 ? lines.join('\n') : undefined;
}

interface Utf8Decoder {
  decode(bytes: Uint8Array): string;
  flush(): string;
}

/**
 * A streaming UTF-8 decoder: TextDecoder where it exists, otherwise a small fallback (some React
 * Native engines lack TextDecoder). Characters split across chunks are held until complete.
 */
export function createUtf8Decoder(): Utf8Decoder {
  if (typeof TextDecoder !== 'undefined') {
    const decoder = new TextDecoder();
    return {
      decode: bytes => decoder.decode(bytes, { stream: true }),
      flush: () => decoder.decode(),
    };
  }

  let pending: number[] = [];
  return {
    decode(bytes) {
      const all = pending.length ? [...pending, ...bytes] : Array.from(bytes);
      // Hold back an incomplete character at the end
      let end = all.length;
      for (let back = 1; back <= Math.min(3, all.length); back++) {
        const byte = all[all.length - back];
        if ((byte & 0xc0) === 0x80) continue; // continuation byte: keep looking for the lead byte
        const size = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
        if (size > back) end = all.length - back;
        break;
      }
      pending = all.slice(end);
      return decodeUtf8(all, end);
    },
    flush() {
      const rest = pending;
      pending = [];
      return rest.length ? decodeUtf8(rest, rest.length) : '';
    },
  };
}

function decodeUtf8(bytes: number[], end: number): string {
  let out = '';
  for (let i = 0; i < end;) {
    const byte = bytes[i];
    let code: number;
    let size: number;
    if (byte < 0x80) { code = byte; size = 1; }
    else if (byte >= 0xf0) { code = byte & 0x07; size = 4; }
    else if (byte >= 0xe0) { code = byte & 0x0f; size = 3; }
    else if (byte >= 0xc0) { code = byte & 0x1f; size = 2; }
    else { out += '�'; i++; continue; }
    if (i + size > end) { out += '�'; break; }
    for (let k = 1; k < size; k++) code = (code << 6) | (bytes[i + k] & 0x3f);
    out += String.fromCodePoint(code);
    i += size;
  }
  return out;
}
