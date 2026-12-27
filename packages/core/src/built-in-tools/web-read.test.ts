import { describe, expect, it } from 'vitest';
import { createWebReadTool, htmlToText } from './web-read.js';

describe('htmlToText', () => {
  it('keeps the readable parts of a page', () => {
    const { title, text } = htmlToText(`<!doctype html><html><head><title>Mobile Money &amp; you</title><style>p{}</style></head>
      <body><nav>Home | About</nav><main><h1>Paying with MoMo</h1><p>Send money in <b>seconds</b>.</p>
      <ul><li>Cheap</li><li>Fast</li></ul><p>See <a href="https://example.com/fees">the fees</a>.</p>
      <script>track()</script></main><footer>© 2026</footer></body></html>`);
    expect(title).toBe('Mobile Money & you');
    expect(text).toBe('# Paying with MoMo\n\nSend money in seconds.\n\n- Cheap\n- Fast\n\nSee the fees (https://example.com/fees).');
  });
});

describe('web-read tool', () => {
  it('refuses private addresses, like http-fetch', async () => {
    const tool = createWebReadTool();
    const result = await tool.execute({ url: 'http://127.0.0.1:9/' }) as { error?: boolean; message?: string };
    expect(result.error).toBe(true);
    expect(result.message).toMatch(/private or internal/);
  });

  it('cuts long pages at maxChars', async () => {
    const server = await import('node:http').then(({ createServer }) => createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(`<html><body><p>${'word '.repeat(5000)}</p></body></html>`);
    }));
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const port = (server.address() as { port: number }).port;
      const tool = createWebReadTool({ allowPrivateNetwork: true });
      const result = await tool.execute({ url: `http://127.0.0.1:${port}/`, maxChars: 100 }) as { text: string; truncated?: boolean; totalChars?: number };
      expect(result.text.length).toBe(101);
      expect(result.truncated).toBe(true);
      expect(result.totalChars).toBeGreaterThan(20_000);
    } finally {
      server.close();
    }
  });
});
