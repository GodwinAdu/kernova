import { describe, expect, it } from 'vitest';
import { createFreeSearch, FreeSearch } from './free-search.js';

type Call = { url: string; init?: RequestInit };

/** A fetch that answers each service from `answers`, keyed by host */
function fakeFetch(answers: Record<string, () => Response>, calls: Call[] = []): typeof fetch {
  return (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const host = new URL(url).host;
    const answer = answers[host];
    if (!answer) throw new Error(`unexpected ${url}`);
    return answer();
  }) as typeof fetch;
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

describe('FreeSearch', () => {
  it('uses the services the app has keys for first, then the keyless ones', () => {
    const search = new FreeSearch({ env: { TAVILY_API_KEY: 'tvly-1', BRAVE_API_KEY: 'b' } });
    expect(search.providers).toEqual(['tavily', 'brave', 'keenable', 'parallel']);
  });

  it('ignores placeholder keys and leaves restricted keyless services out of production', () => {
    const search = new FreeSearch({ env: { TAVILY_API_KEY: 'your-tavily-key-here' }, production: true });
    expect(search.providers).toEqual(['keenable']);
    expect(new FreeSearch({ env: {}, production: true, allow: ['parallel'] }).providers).toEqual(['keenable', 'parallel']);
  });

  it('answers from the first service, with its results and name', async () => {
    const calls: Call[] = [];
    const search = new FreeSearch({
      env: { TAVILY_API_KEY: 'tvly-1' },
      fetch: fakeFetch({
        'api.tavily.com': () => json({ results: [{ title: 'Accra &amp; Kumasi', url: 'https://a.example', content: 'Ghana' }] }),
      }, calls),
    });
    const results = await search.search('ghana cities', 5);
    expect(results).toEqual([{ title: 'Accra & Kumasi', url: 'https://a.example', snippet: 'Ghana' }]);
    expect(search.lastSource).toBe('Tavily');
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer tvly-1');
  });

  it('moves on when a service is out of credits, and pauses it', async () => {
    const calls: Call[] = [];
    const search = new FreeSearch({
      env: { TAVILY_API_KEY: 'tvly-1' },
      fetch: fakeFetch({
        'api.tavily.com': () => json({ detail: 'usage limit: out of credits' }, 432),
        'api.keenable.ai': () => json({ results: [{ title: 'K', url: 'https://k.example', snippet: 'from keenable' }] }),
      }, calls),
    });
    expect((await search.search('q', 3))[0].snippet).toBe('from keenable');
    expect(search.lastSource).toBe('Keenable');
    expect(calls.map(c => new URL(c.url).host)).toEqual(['api.tavily.com', 'api.keenable.ai']);
    // Keenable's keyless endpoint, with the app's name
    expect(calls[1].url).toBe('https://api.keenable.ai/v1/search/public');
    expect((calls[1].init?.headers as Record<string, string>)['X-Keenable-Title']).toBe('kernova');

    // Tavily is paused now: the next search goes straight to Keenable
    await search.search('again', 3);
    expect(calls.slice(2).map(c => new URL(c.url).host)).toEqual(['api.keenable.ai']);
  });

  it('reads Parallel\'s keyless MCP answer', async () => {
    const search = new FreeSearch({
      env: {},
      only: ['parallel'],
      fetch: fakeFetch({
        'search.parallel.ai': () => new Response(
          `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ results: [{ title: 'P', url: 'https://p.example', excerpts: ['one', 'two'] }] }) }] } })}\n\n`,
          { headers: { 'content-type': 'text/event-stream' } },
        ),
      }),
    });
    expect(await search.search('q', 5)).toEqual([{ title: 'P', url: 'https://p.example', snippet: 'one … two' }]);
  });

  it('returns no results when every service found nothing, and an error when all failed', async () => {
    const empty = new FreeSearch({ env: {}, fetch: fakeFetch({ 'api.keenable.ai': () => json({ results: [] }), 'search.parallel.ai': () => json({ result: { content: [{ type: 'text', text: '{"results":[]}' }] } }) }) });
    expect(await empty.search('nothing', 5)).toEqual([]);

    const down = new FreeSearch({ env: {}, only: ['keenable'], fetch: fakeFetch({ 'api.keenable.ai': () => json({ error: 'busy' }, 503) }) });
    await expect(down.search('q', 5)).rejects.toThrow(/Keenable: HTTP 503/);
  });

  it('uses a SearXNG server\'s JSON results', async () => {
    const calls: Call[] = [];
    const search = new FreeSearch({
      env: { SEARXNG_URL: 'http://search.local:8080' },
      only: ['searxng'],
      fetch: fakeFetch({ 'search.local:8080': () => json({ results: [{ title: 'S', url: 'https://s.example', content: 'x' }] }) }, calls),
    });
    expect((await search.search('q', 5))[0].url).toBe('https://s.example');
    expect(calls[0].url).toBe('http://search.local:8080/search?q=q&format=json');
  });
});

describe('createFreeSearch', () => {
  it('follows KERNOVA_SEARCH: off, or the services to use', () => {
    expect(createFreeSearch({ env: { KERNOVA_SEARCH: 'off' } })).toBeUndefined();
    expect(createFreeSearch({ env: { KERNOVA_SEARCH: 'keenable' } })?.providers).toEqual(['keenable']);
    expect(createFreeSearch({ env: { KERNOVA_SEARCH: 'tavily' } })).toBeUndefined(); // no key for it
    expect(createFreeSearch({ env: { KERNOVA_FREE_ALLOW: 'parallel' }, production: true })?.providers).toEqual(['keenable', 'parallel']);
  });
});
