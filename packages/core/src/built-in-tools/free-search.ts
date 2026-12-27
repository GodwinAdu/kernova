/**
 * Free web search: the `web-search` tool's default backend.
 *
 * Tries the search services the app has a key for (Tavily, Exa, Linkup, Brave, a SearXNG server),
 * then the ones that need no key (Keenable, and Parallel while developing). A service that's out
 * of credits, rate limited or down is paused and the next one answers, as with free models.
 *
 * The request and response shapes follow FreeLLMAPI's search adapters (MIT, see
 * THIRD_PARTY_NOTICES.md). Each service's free tier was checked on its own pages on 27 December
 * 2026; FreeLLMAPI bundles no list of them.
 */

import type { SearchResult, WebSearchProvider } from './web-search.js';

export interface FreeSearchProviderInfo {
  id: string;
  name: string;
  /** Environment variables that hold its key (the first one set is used); none for keyless */
  keyEnv?: string[];
  /** Its free tier, as its own pages state it */
  freeTier: string;
  /** Where to get a key, or read about it */
  url: string;
  /** Answers with no key */
  keyless?: boolean;
  /** Keyless, but its terms aim it at hobby use: used while developing, in production only when named */
  restricted?: boolean;
}

/** In the order they're tried: keys first (higher limits), keyless last */
export const FREE_SEARCH_PROVIDERS: readonly FreeSearchProviderInfo[] = [
  { id: 'tavily', name: 'Tavily', keyEnv: ['TAVILY_API_KEY'], freeTier: '1,000 credits a month, no card', url: 'https://app.tavily.com' },
  { id: 'exa', name: 'Exa', keyEnv: ['EXA_API_KEY'], freeTier: 'about $10 of credit a month, no card', url: 'https://dashboard.exa.ai' },
  { id: 'linkup', name: 'Linkup', keyEnv: ['LINKUP_API_KEY'], freeTier: 'a free credit top-up each month', url: 'https://app.linkup.so' },
  { id: 'brave', name: 'Brave Search', keyEnv: ['BRAVE_SEARCH_API_KEY', 'BRAVE_API_KEY'], freeTier: '$5 of credit a month (about 1,000 searches; needs a card)', url: 'https://api-dashboard.search.brave.com' },
  { id: 'searxng', name: 'SearXNG', keyEnv: ['SEARXNG_URL'], freeTier: 'your own server: no limits but its own', url: 'https://docs.searxng.org' },
  { id: 'keenable', name: 'Keenable', keyless: true, freeTier: 'no key: limited per IP address (a free key, KEENABLE_API_KEY, raises it)', url: 'https://docs.keenable.ai' },
  { id: 'parallel', name: 'Parallel', keyless: true, restricted: true, freeTier: 'no key: low, unpublished limits, meant for personal use (a key, PARALLEL_API_KEY, raises them)', url: 'https://parallel.ai' },
];

export interface FreeSearchOptions {
  /** Where keys are read (default: process.env) */
  env?: Record<string, string | undefined>;
  /** In production, restricted keyless services are used only when named in `allow` */
  production?: boolean;
  /** Services allowed in production although restricted (KERNOVA_FREE_ALLOW) */
  allow?: string[];
  /** Only these services, in this order (KERNOVA_SEARCH=tavily,keenable) */
  only?: string[];
  /** The app's name, sent to Keenable, whose keyless API asks for one */
  appName?: string;
  /** For tests */
  fetch?: typeof fetch;
  /** How long one service may take (default 20 s) */
  timeoutMs?: number;
}

interface Hit { title: string; url: string; content: string }

class SearchFailure extends Error {
  constructor(message: string, readonly status: number, readonly retryAfterMs?: number) {
    super(message);
  }
}

const CONTENT_CHARS = 600;
const PAUSE = { rateLimit: 60_000, badKey: 60 * 60_000, noCredit: 12 * 60 * 60_000, down: 2 * 60_000 };

/** A web search that goes through the free services in turn */
export class FreeSearch implements WebSearchProvider {
  /** The service that answered the last search */
  lastSource?: string;
  private readonly fetchFn: typeof fetch;
  private readonly pausedUntil = new Map<string, number>();
  private readonly order: Array<{ info: FreeSearchProviderInfo; key?: string }>;

  constructor(private readonly options: FreeSearchOptions = {}) {
    this.fetchFn = options.fetch ?? fetch;
    const env = options.env ?? process.env;
    const allow = new Set((options.allow ?? []).map(a => a.toLowerCase()));
    const only = options.only?.map(o => o.toLowerCase()).filter(Boolean);
    const candidates = only?.length
      ? only.map(id => FREE_SEARCH_PROVIDERS.find(p => p.id === id)).filter((p): p is FreeSearchProviderInfo => !!p)
      : FREE_SEARCH_PROVIDERS;
    this.order = [];
    for (const info of candidates) {
      if (info.keyless) {
        if (info.restricted && options.production && !allow.has(info.id)) continue;
        const key = info.id === 'keenable' ? env.KEENABLE_API_KEY : info.id === 'parallel' ? env.PARALLEL_API_KEY : undefined;
        this.order.push({ info, key: key?.trim() || undefined });
        continue;
      }
      const key = info.keyEnv?.map(name => env[name]?.trim()).find(v => v && !/^your[-_]/i.test(v));
      if (key) this.order.push({ info, key });
    }
  }

  /** The services this search will try, in order */
  get providers(): string[] {
    return this.order.map(o => o.info.id);
  }

  async search(query: string, maxResults: number): Promise<SearchResult[]> {
    const n = Math.max(1, Math.min(20, Math.floor(maxResults) || 5));
    const failures: string[] = [];
    let tried = 0;
    for (const { info, key } of this.order) {
      if ((this.pausedUntil.get(info.id) ?? 0) > Date.now()) continue;
      tried++;
      try {
        const hits = await this.run(info.id, key, query, n);
        if (hits.length > 0) {
          this.lastSource = info.name;
          return hits.slice(0, n).map(h => ({ title: h.title || h.url, url: h.url, snippet: clip(h.content) }));
        }
        // Another service may know more
        failures.push(`${info.name}: no results`);
      } catch (err) {
        const status = err instanceof SearchFailure ? err.status : 0;
        const pause = status === 401 || status === 403 ? PAUSE.badKey
          : status === 402 ? PAUSE.noCredit
          : status === 429 ? Math.max(err instanceof SearchFailure && err.retryAfterMs ? err.retryAfterMs : 0, PAUSE.rateLimit)
          : PAUSE.down;
        this.pausedUntil.set(info.id, Date.now() + pause);
        failures.push(`${info.name}: ${(err as Error).message}`);
      }
    }
    this.lastSource = undefined;
    if (tried === 0) throw new Error('Every search service is paused after errors; try again in a minute.');
    if (failures.every(f => f.endsWith('no results'))) return [];
    throw new Error(`Web search failed. ${failures.join('; ')}`);
  }

  private async request(id: string, url: string, init: RequestInit): Promise<unknown> {
    const res = await this.fetchFn(url, { ...init, signal: AbortSignal.timeout(this.options.timeoutMs ?? 20_000) });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const retry = Number(res.headers.get('retry-after'));
      // Several services say "out of credits" with a 429 or a 432/433
      const status = res.status === 429 && /credit|quota|balance|plan/i.test(body) ? 402
        : res.status === 432 || res.status === 433 ? 402 : res.status;
      throw new SearchFailure(`HTTP ${res.status}${body ? ` ${body.slice(0, 160)}` : ''}`, status, retry > 0 ? retry * 1000 : undefined);
    }
    const type = res.headers.get('content-type') ?? '';
    if (type.includes('text/event-stream')) {
      const data = (await res.text()).split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).filter(Boolean);
      if (!data.length) throw new SearchFailure(`${id} sent an empty event stream`, 502);
      return JSON.parse(data[data.length - 1]);
    }
    return res.json();
  }

  private async run(id: string, key: string | undefined, query: string, n: number): Promise<Hit[]> {
    const json = { 'Content-Type': 'application/json' };
    switch (id) {
      case 'tavily': {
        const data = await this.request(id, 'https://api.tavily.com/search', {
          method: 'POST', headers: { ...json, Authorization: `Bearer ${key}` }, body: JSON.stringify({ query, max_results: n }),
        }) as { results?: Array<Record<string, unknown>> };
        return rows(data?.results).map(r => ({ title: str(r.title), url: str(r.url), content: str(r.content) }));
      }
      case 'exa': {
        const data = await this.request(id, 'https://api.exa.ai/search', {
          method: 'POST', headers: { ...json, 'x-api-key': key! },
          body: JSON.stringify({ query, numResults: n, type: 'auto', contents: { text: { maxCharacters: CONTENT_CHARS } } }),
        }) as { results?: Array<Record<string, unknown>> };
        return rows(data?.results).map(r => ({ title: str(r.title), url: str(r.url), content: str(r.text) || str(r.summary) }));
      }
      case 'linkup': {
        const data = await this.request(id, 'https://api.linkup.so/v1/search', {
          method: 'POST', headers: { ...json, Authorization: `Bearer ${key}` },
          body: JSON.stringify({ q: query, depth: 'standard', outputType: 'searchResults', maxResults: n }),
        }) as { results?: Array<Record<string, unknown>> };
        return rows(data?.results).filter(r => r.type === undefined || r.type === 'text')
          .map(r => ({ title: str(r.name), url: str(r.url), content: str(r.content) }));
      }
      case 'brave': {
        const url = new URL('https://api.search.brave.com/res/v1/web/search');
        url.searchParams.set('q', query);
        url.searchParams.set('count', String(n));
        url.searchParams.set('text_decorations', 'false');
        const data = await this.request(id, url.toString(), {
          headers: { 'X-Subscription-Token': key!, Accept: 'application/json' },
        }) as { web?: { results?: Array<Record<string, unknown>> } };
        return rows(data?.web?.results).map(r => ({ title: str(r.title), url: str(r.url), content: str(r.description) }));
      }
      case 'searxng': {
        // The server must allow the JSON format (search.formats in its settings.yml)
        const url = new URL('search', key!.endsWith('/') ? key : `${key}/`);
        url.searchParams.set('q', query);
        url.searchParams.set('format', 'json');
        const data = await this.request(id, url.toString(), { headers: { Accept: 'application/json' } }) as { results?: Array<Record<string, unknown>> };
        return rows(data?.results).map(r => ({ title: str(r.title), url: str(r.url), content: str(r.content) }));
      }
      case 'keenable': {
        const data = await this.request(id, `https://api.keenable.ai/v1/search${key ? '' : '/public'}`, {
          method: 'POST',
          headers: { ...json, 'X-Keenable-Title': this.options.appName || 'kernova', ...(key ? { 'X-API-Key': key } : {}) },
          body: JSON.stringify({ query, max_results: n }),
        }) as { results?: Array<Record<string, unknown>> };
        return rows(data?.results).map(r => ({ title: str(r.title), url: str(r.url), content: str(r.snippet) || str(r.description) }));
      }
      case 'parallel': {
        const args = { objective: query, search_queries: [query] };
        const data = key
          ? await this.request(id, 'https://api.parallel.ai/v1/search', {
              method: 'POST', headers: { ...json, 'x-api-key': key },
              body: JSON.stringify({ ...args, mode: 'fast', advanced_settings: { max_results: n } }),
            }) as { results?: Array<Record<string, unknown>> }
          : parallelPayload(await this.request(id, 'https://search.parallel.ai/mcp', {
              method: 'POST', headers: { ...json, Accept: 'application/json, text/event-stream' },
              body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'web_search', arguments: args } }),
            }));
        return rows(data?.results).map(r => ({
          title: str(r.title), url: str(r.url),
          content: Array.isArray(r.excerpts) ? r.excerpts.filter(e => typeof e === 'string').join(' … ') : '',
        }));
      }
      default:
        throw new SearchFailure(`unknown search service "${id}"`, 400);
    }
  }
}

/** Parallel's keyless search answers as an MCP tool call; its text holds the REST-shaped results */
function parallelPayload(rpc: unknown): { results?: Array<Record<string, unknown>> } {
  const r = rpc as { error?: { message?: unknown }; result?: { isError?: boolean; content?: Array<{ type?: string; text?: unknown }> } };
  const text = r?.result?.content?.find(c => c?.type === 'text' && typeof c.text === 'string')?.text as string | undefined;
  const failure = typeof r?.error?.message === 'string' ? r.error.message : r?.result?.isError ? (text ?? 'tool error') : null;
  if (failure !== null) throw new SearchFailure(failure.slice(0, 160), /rate.?limit|too many|quota/i.test(failure) ? 429 : 502);
  if (!text) throw new SearchFailure('no results text', 502);
  try {
    return JSON.parse(text);
  } catch {
    throw new SearchFailure('results were not JSON', 502);
  }
}

function rows(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.filter((r): r is Record<string, unknown> => !!r && typeof r === 'object' && typeof r.url === 'string' && !!r.url) : [];
}

const str = (v: unknown): string => (typeof v === 'string' ? decodeEntities(v) : '');

function clip(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > CONTENT_CHARS ? `${t.slice(0, CONTENT_CHARS)}…` : t;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export function decodeEntities(v: string): string {
  if (!v.includes('&')) return v;
  return v.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/**
 * The free search for an app: services from its keys, plus the keyless ones. `KERNOVA_SEARCH`
 * picks services and their order, or `off` turns search off (undefined then).
 */
export function createFreeSearch(options: FreeSearchOptions = {}): FreeSearch | undefined {
  const env = options.env ?? process.env;
  const choice = env.KERNOVA_SEARCH?.trim().toLowerCase();
  if (choice === 'off' || choice === 'none') return undefined;
  const search = new FreeSearch({
    ...options,
    env,
    only: options.only ?? (choice ? choice.split(',').map(s => s.trim()) : undefined),
    allow: options.allow ?? (env.KERNOVA_FREE_ALLOW ?? '').split(',').map(s => s.trim()).filter(Boolean),
  });
  return search.providers.length ? search : undefined;
}
