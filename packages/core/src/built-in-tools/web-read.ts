/**
 * Built-in Tool: web-read
 *
 * Reads a web page and returns its text: the title, headings, paragraphs, lists and links, without
 * scripts, styles, menus or footers. It runs on the app itself, so it costs nothing and sends the
 * page to no other service. Fetching goes through http-fetch, with its guards: only public
 * addresses, every redirect checked, and a size cap.
 */

import type { ToolDefinition } from '../plugins/plugin-registry.js';
import { createHttpFetchTool, type HttpFetchOptions } from './http-fetch.js';
import { decodeEntities } from './free-search.js';

const DEFAULT_MAX_CHARS = 8_000;
const MAX_CHARS = 40_000;

/** The readable text of an HTML page, with its title */
export function htmlToText(html: string): { title: string; text: string } {
  const title = decodeEntities((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '').replace(/\s+/g, ' ').trim());
  // The main content when the page marks it
  const main = /<(main|article)\b[^>]*>([\s\S]*?)<\/\1>/i.exec(html)?.[2]
    ?? /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html)?.[1]
    ?? html;
  let s = main
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe|nav|footer|header|aside|form|button|select)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, level: string, inner: string) => `\n\n${'#'.repeat(Number(level))} ${inner}\n\n`)
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, inner: string) => {
      const text = inner.replace(/<[^>]+>/g, '').trim();
      return text && /^https?:/i.test(href) && text !== href ? `${text} (${href})` : text;
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|tr|table|ul|ol|blockquote|pre|dd|dt|figcaption)>/gi, '\n\n')
    .replace(/<\/t[dh]>/gi, ' | ')
    .replace(/<[^>]+>/g, '');
  s = decodeEntities(s)
    .replace(/[ \t\f\v\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { title, text: s };
}

export function createWebReadTool(options: HttpFetchOptions = {}): ToolDefinition {
  const fetchTool = createHttpFetchTool({ maxResponseBytes: 3_000_000, ...options });
  return {
    id: 'web-read',
    name: 'Web Read',
    description: 'Read a web page and return its main text (title, headings, paragraphs, links). Use it after web-search to read a result in full.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'The page to read (http or https)' },
        maxChars: { type: 'number', description: `Most characters of text to return (default ${DEFAULT_MAX_CHARS}, at most ${MAX_CHARS})`, default: DEFAULT_MAX_CHARS },
      },
      required: ['url'],
    },
    execute: async (params: Record<string, unknown>): Promise<unknown> => {
      const url = String(params.url ?? '');
      const requested = Number(params.maxChars);
      const maxChars = requested > 0 ? Math.min(requested, MAX_CHARS) : DEFAULT_MAX_CHARS;
      const res = await fetchTool.execute({
        url, method: 'GET',
        headers: { Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5', 'User-Agent': 'Mozilla/5.0 (compatible; Kernova web-read)' },
      }) as { error?: boolean; message?: string; status?: number; headers?: Record<string, string>; body?: string };
      if (res.error) return { error: true, url, message: res.message };
      if (res.status && res.status >= 400) return { error: true, url, status: res.status, message: `The page answered HTTP ${res.status}` };
      const type = res.headers?.['content-type'] ?? '';
      const body = res.body ?? '';
      const page = /html|xml/i.test(type) || /^\s*</.test(body) ? htmlToText(body) : { title: '', text: body.trim() };
      const truncated = page.text.length > maxChars;
      return {
        url,
        ...(page.title && { title: page.title }),
        text: truncated ? `${page.text.slice(0, maxChars)}…` : page.text,
        ...(truncated && { truncated: true, totalChars: page.text.length }),
      };
    },
  };
}
