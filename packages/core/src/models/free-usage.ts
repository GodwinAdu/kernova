/**
 * Counting free-tier use before sending (F2 of docs/free-models-plan.md).
 *
 * Each free model's requests and tokens are counted per minute, per day and per month, against
 * the limits in free-catalog.ts. A model whose allowance is used up is skipped until it starts
 * again, instead of being sent a request the provider will refuse. What the provider says about
 * its own limits (x-ratelimit-* headers) is learned too: a model the provider says has no
 * requests left is skipped until the reset the provider gave.
 *
 * With a SQLite store (the kernel's kernova.db), counts survive a restart, and processes sharing
 * the file see each other's use.
 */

import Database from 'better-sqlite3';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { FreeLimits, FreeModel } from './free-catalog.js';

export interface UsageCount {
  requests: number;
  tokens: number;
}

/** What a provider's headers said is left, and when each starts again (epoch ms) */
export interface LearnedLimits {
  remainingRequests?: number;
  requestsResetAt?: number;
  remainingTokens?: number;
  tokensResetAt?: number;
  /** When the headers were read */
  seenAt: number;
}

export interface FreeUsageStore {
  get(key: string, window: string): UsageCount;
  add(key: string, windows: string[], count: UsageCount): void;
  getLearned(key: string): LearnedLimits | undefined;
  setLearned(key: string, learned: LearnedLimits): void;
  /** The sum of every model's use in a window (for the month's totals) */
  total?(window: string): UsageCount;
  /** Deletes windows older than these (minute, day and month windows) */
  prune(before: { minute: string; day: string; month: string }): void;
  close?(): void;
}

const ZERO: UsageCount = { requests: 0, tokens: 0 };

export class InMemoryFreeUsageStore implements FreeUsageStore {
  private readonly counts = new Map<string, UsageCount>();
  private readonly learned = new Map<string, LearnedLimits>();

  get(key: string, window: string): UsageCount {
    return { ...(this.counts.get(`${key}\n${window}`) ?? ZERO) };
  }

  add(key: string, windows: string[], count: UsageCount): void {
    for (const window of windows) {
      const id = `${key}\n${window}`;
      const row = this.counts.get(id) ?? { ...ZERO };
      row.requests += count.requests;
      row.tokens += count.tokens;
      this.counts.set(id, row);
    }
  }

  getLearned(key: string): LearnedLimits | undefined {
    const found = this.learned.get(key);
    return found && { ...found };
  }

  setLearned(key: string, learned: LearnedLimits): void {
    this.learned.set(key, { ...learned });
  }

  total(window: string): UsageCount {
    const sum = { ...ZERO };
    for (const [id, row] of this.counts) {
      if (id.slice(id.indexOf('\n') + 1) !== window) continue;
      sum.requests += row.requests;
      sum.tokens += row.tokens;
    }
    return sum;
  }

  prune(before: { minute: string; day: string; month: string }): void {
    for (const id of [...this.counts.keys()]) {
      if (isOld(id.slice(id.indexOf('\n') + 1), before)) this.counts.delete(id);
    }
  }
}

function isOld(window: string, before: { minute: string; day: string; month: string }): boolean {
  if (window.startsWith('m:')) return window < before.minute;
  if (window.startsWith('d:')) return window.slice(window.indexOf(':', 2) + 1) < before.day.slice(2);
  if (window.startsWith('mo:')) return window < before.month;
  return false;
}

/** Free-tier use in SQLite (the kernel's kernova.db) */
export class SqliteFreeUsageStore implements FreeUsageStore {
  private readonly db: Database.Database;

  constructor(path: string) {
    const dir = dirname(path);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    this.db = new Database(path);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS free_model_usage (
        model_key TEXT NOT NULL,
        window TEXT NOT NULL,
        requests INTEGER NOT NULL DEFAULT 0,
        tokens INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (model_key, window)
      );
      CREATE TABLE IF NOT EXISTS free_model_limits (
        model_key TEXT PRIMARY KEY,
        learned TEXT NOT NULL
      );
    `);
  }

  get(key: string, window: string): UsageCount {
    const row = this.db.prepare('SELECT requests, tokens FROM free_model_usage WHERE model_key = ? AND window = ?').get(key, window) as
      | UsageCount
      | undefined;
    return row ? { requests: row.requests, tokens: row.tokens } : { ...ZERO };
  }

  add(key: string, windows: string[], count: UsageCount): void {
    const upsert = this.db.prepare(`
      INSERT INTO free_model_usage (model_key, window, requests, tokens) VALUES (?, ?, ?, ?)
      ON CONFLICT (model_key, window) DO UPDATE SET
        requests = requests + excluded.requests, tokens = tokens + excluded.tokens
    `);
    this.db.transaction(() => {
      for (const window of windows) upsert.run(key, window, count.requests, count.tokens);
    })();
  }

  total(window: string): UsageCount {
    const row = this.db.prepare('SELECT COALESCE(SUM(requests), 0) AS requests, COALESCE(SUM(tokens), 0) AS tokens FROM free_model_usage WHERE window = ?')
      .get(window) as UsageCount;
    return { requests: row.requests, tokens: row.tokens };
  }

  getLearned(key: string): LearnedLimits | undefined {
    const row = this.db.prepare('SELECT learned FROM free_model_limits WHERE model_key = ?').get(key) as { learned: string } | undefined;
    if (!row) return undefined;
    try {
      return JSON.parse(row.learned) as LearnedLimits;
    } catch {
      return undefined;
    }
  }

  setLearned(key: string, learned: LearnedLimits): void {
    this.db.prepare(`
      INSERT INTO free_model_limits (model_key, learned) VALUES (?, ?)
      ON CONFLICT (model_key) DO UPDATE SET learned = excluded.learned
    `).run(key, JSON.stringify(learned));
  }

  prune(before: { minute: string; day: string; month: string }): void {
    const rows = this.db.prepare('SELECT model_key, window FROM free_model_usage').all() as Array<{ model_key: string; window: string }>;
    const remove = this.db.prepare('DELETE FROM free_model_usage WHERE model_key = ? AND window = ?');
    this.db.transaction(() => {
      for (const row of rows) if (isOld(row.window, before)) remove.run(row.model_key, row.window);
    })();
  }

  close(): void {
    this.db.close();
  }
}

/** Why a model is skipped, and when it can be tried again */
export interface FreeLimitReached {
  reason: string;
  /** When the allowance starts again (epoch ms) */
  untilMs: number;
}

export interface FreeUsageTrackerOptions {
  store?: FreeUsageStore;
  now?: () => number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** The time in a time zone, as "YYYY-MM-DD" */
function dateIn(time: number, timeZone: string): string {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    formatters.set(timeZone, format);
  }
  return format.format(time);
}

const midnights = new Map<string, number>();

/** The next midnight in a time zone after `time` (epoch ms) */
function nextMidnight(time: number, timeZone: string): number {
  if (timeZone === 'UTC') {
    const d = new Date(time);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  }
  const today = dateIn(time, timeZone);
  const cacheKey = `${timeZone}\n${today}`;
  const cachedAt = midnights.get(cacheKey);
  if (cachedAt !== undefined) return cachedAt;
  // Step forward an hour at a time into the next day, then back a minute at a time (DST-safe)
  let t = time - (time % 60_000);
  for (let hour = 0; hour < 26 && dateIn(t, timeZone) === today; hour++) t += 3_600_000;
  while (dateIn(t - 60_000, timeZone) !== today) t -= 60_000;
  if (midnights.size > 32) midnights.clear();
  midnights.set(cacheKey, t);
  return t;
}

export class FreeUsageTracker {
  private readonly store: FreeUsageStore;
  private readonly clock: () => number;
  private prunedDay = '';

  constructor(options: FreeUsageTrackerOptions = {}) {
    this.store = options.store ?? new InMemoryFreeUsageStore();
    this.clock = options.now ?? Date.now;
  }

  /** The key a model's use is counted under: the provider's when its limits are shared */
  static keyOf(model: FreeModel): string {
    return model.limits.sharedAcrossModels ? `${model.provider}:*` : `${model.provider}:${model.model}`;
  }

  /**
   * Why `model` can't take a request now, or undefined when it can. `keys` is how many keys the
   * provider has (each key has its own allowance); `promptTokens` the request's rough size.
   */
  check(model: FreeModel, options: { keys?: number; promptTokens?: number } = {}): FreeLimitReached | undefined {
    const now = this.clock();
    const keys = Math.max(1, options.keys ?? 1);
    const prompt = options.promptTokens ?? 0;
    const key = FreeUsageTracker.keyOf(model);
    const w = this.windows(now, model.limits.reset);
    const limits = model.limits;
    const minute = this.store.get(key, w.minute);
    const day = this.store.get(key, w.day);
    const month = this.store.get(key, w.month);
    const scaled = (n: number | undefined) => (n === undefined ? undefined : n * keys);

    const checks: Array<[number | undefined, number, string, number]> = [
      [scaled(limits.requestsPerMinute), minute.requests + 1, `${limits.requestsPerMinute} requests a minute`, w.minuteEnds],
      [scaled(limits.tokensPerMinute), minute.tokens + prompt, `${limits.tokensPerMinute} tokens a minute`, w.minuteEnds],
      [scaled(limits.requestsPerDay), day.requests + 1, `${limits.requestsPerDay} requests a day`, w.dayEnds],
      [scaled(limits.tokensPerDay), day.tokens + prompt, `${limits.tokensPerDay} tokens a day`, w.dayEnds],
      [scaled(limits.requestsPerMonth), month.requests + 1, `${limits.requestsPerMonth} requests a month`, w.monthEnds],
    ];
    for (const [limit, wouldBe, label, untilMs] of checks) {
      if (limit !== undefined && wouldBe > limit) {
        return { reason: `free limit reached: ${label}${keys > 1 ? ` per key, ${keys} keys` : ''}`, untilMs };
      }
    }

    // What the provider said, for a single key (with several, the headers are one key's)
    if (keys === 1) {
      const learned = this.store.getLearned(key);
      if (learned?.remainingRequests === 0 && learned.requestsResetAt && learned.requestsResetAt > now) {
        return { reason: `${model.provider} says no requests are left`, untilMs: learned.requestsResetAt };
      }
      if (learned?.remainingTokens !== undefined && learned.tokensResetAt && learned.tokensResetAt > now && learned.remainingTokens < prompt) {
        return { reason: `${model.provider} says ${learned.remainingTokens} tokens are left`, untilMs: learned.tokensResetAt };
      }
    }
    return undefined;
  }

  /**
   * How much of its tightest limit `model` has used, from 0 (idle) to 1 (used up), or null when
   * it has no limits Kernova knows. `keys` multiplies the allowance, as in check()
   */
  usedFraction(model: FreeModel, keys = 1): number | null {
    const limits = model.limits;
    const w = this.windows(this.clock(), limits.reset);
    const key = FreeUsageTracker.keyOf(model);
    const minute = this.store.get(key, w.minute);
    const day = this.store.get(key, w.day);
    const month = this.store.get(key, w.month);
    const pairs: Array<[number, number | undefined]> = [
      [minute.requests, limits.requestsPerMinute],
      [minute.tokens, limits.tokensPerMinute],
      [day.requests, limits.requestsPerDay],
      [day.tokens, limits.tokensPerDay],
      [month.requests, limits.requestsPerMonth],
    ];
    let used: number | null = null;
    for (const [count, limit] of pairs) {
      if (!limit) continue;
      used = Math.max(used ?? 0, Math.min(1, count / (limit * Math.max(1, keys))));
    }
    return used;
  }

  /** Counts a request sent to `model` (before its answer, as providers count it) */
  recordRequest(model: FreeModel): void {
    this.add(model, { requests: 1, tokens: 0 });
  }

  /** Counts the tokens a request to `model` used */
  recordTokens(model: FreeModel, tokens: number): void {
    if (tokens > 0) this.add(model, { requests: 0, tokens });
  }

  /** Learns what the provider's x-ratelimit headers say is left */
  learn(model: FreeModel, headers: Headers): void {
    const learned = parseRateLimitHeaders(headers, this.clock());
    if (learned) this.store.setLearned(FreeUsageTracker.keyOf(model), learned);
  }

  /** What the counts are now, for a model (dashboards, `kernova models free`) */
  usage(model: FreeModel): { minute: UsageCount; day: UsageCount; month: UsageCount; learned?: LearnedLimits } {
    const w = this.windows(this.clock(), model.limits.reset);
    const key = FreeUsageTracker.keyOf(model);
    const learned = this.store.getLearned(key);
    return {
      minute: this.store.get(key, w.minute),
      day: this.store.get(key, w.day),
      month: this.store.get(key, w.month),
      ...(learned && { learned }),
    };
  }

  /** Every free model's use this month (UTC), together: what "money saved" counts */
  monthTotal(): UsageCount & { month: string } {
    const month = new Date(this.clock()).toISOString().slice(0, 7);
    return { month, ...(this.store.total?.(`mo:${month}`) ?? { ...ZERO }) };
  }

  close(): void {
    this.store.close?.();
  }

  private add(model: FreeModel, count: UsageCount): void {
    const now = this.clock();
    const w = this.windows(now, model.limits.reset);
    this.store.add(FreeUsageTracker.keyOf(model), [w.minute, w.day, w.month], count);
    this.pruneOnce(now);
  }

  private pruneOnce(now: number): void {
    const day = new Date(now).toISOString().slice(0, 10);
    if (day === this.prunedDay) return;
    this.prunedDay = day;
    const iso = (t: number) => new Date(t).toISOString();
    this.store.prune({
      minute: `m:${iso(now - 5 * 60_000).slice(0, 16)}`,
      day: `d:${iso(now - 3 * 86_400_000).slice(0, 10)}`,
      month: `mo:${iso(now - 62 * 86_400_000).slice(0, 7)}`,
    });
  }

  /** The minute, day and month a request at `now` counts in, and when each ends */
  private windows(now: number, reset: FreeLimits['reset']) {
    const iso = new Date(now).toISOString();
    const pacific = reset === 'daily-pacific';
    const zone = pacific ? 'America/Los_Angeles' : 'UTC';
    const d = new Date(now);
    return {
      minute: `m:${iso.slice(0, 16)}`,
      minuteEnds: now - (now % 60_000) + 60_000,
      // Days are named by the zone they reset in, so a Pacific day and a UTC day don't mix
      day: `d:${pacific ? 'pt' : 'utc'}:${dateIn(now, zone)}`,
      dayEnds: nextMidnight(now, zone),
      month: `mo:${iso.slice(0, 7)}`,
      monthEnds: Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1),
    };
  }
}

/**
 * Reads a provider's rate-limit headers:
 * - OpenAI style (Groq, Cerebras, …): x-ratelimit-remaining-requests, x-ratelimit-reset-requests
 *   ("2m59.56s", "7.66s", "250ms"), and the same for tokens; Cerebras adds "-day" and "-minute"
 *   variants whose reset is in seconds
 * - OpenRouter style: x-ratelimit-remaining and x-ratelimit-reset (epoch ms)
 * Undefined when there are none.
 */
export function parseRateLimitHeaders(headers: Headers, now: number): LearnedLimits | undefined {
  const get = (...names: string[]) => {
    for (const name of names) {
      const value = headers.get(name);
      if (value !== null && value.trim() !== '') return value.trim();
    }
    return undefined;
  };
  const remainingRequests = toCount(get('x-ratelimit-remaining-requests', 'x-ratelimit-remaining-requests-day', 'x-ratelimit-remaining'));
  const requestsReset = toResetAt(get('x-ratelimit-reset-requests', 'x-ratelimit-reset-requests-day', 'x-ratelimit-reset'), now);
  const remainingTokens = toCount(get('x-ratelimit-remaining-tokens', 'x-ratelimit-remaining-tokens-minute'));
  const tokensReset = toResetAt(get('x-ratelimit-reset-tokens', 'x-ratelimit-reset-tokens-minute'), now);
  if (remainingRequests === undefined && remainingTokens === undefined) return undefined;
  return {
    seenAt: now,
    ...(remainingRequests !== undefined && { remainingRequests }),
    ...(requestsReset !== undefined && { requestsResetAt: requestsReset }),
    ...(remainingTokens !== undefined && { remainingTokens }),
    ...(tokensReset !== undefined && { tokensResetAt: tokensReset }),
  };
}

function toCount(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : undefined;
}

/** "2m59.56s", "1h2m", "250ms", "7.66" (seconds), or an epoch time → when it resets (epoch ms) */
export function toResetAt(value: string | undefined, now: number): number | undefined {
  if (value === undefined) return undefined;
  if (/^\d+(\.\d+)?$/.test(value)) {
    const n = Number(value);
    if (n > 1e12) return n;          // epoch ms
    if (n > 1e9) return n * 1000;    // epoch seconds
    return now + n * 1000;           // seconds from now
  }
  const parts = [...value.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)];
  if (!parts.length || parts.map(p => p[0]).join('') !== value.replace(/\s+/g, '')) return undefined;
  const unit = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 } as const;
  return now + parts.reduce((sum, [, n, u]) => sum + Number(n) * unit[u as keyof typeof unit], 0);
}
