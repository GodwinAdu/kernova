/**
 * Kernova Budget Manager
 *
 * Pillar 7: Governance — "Who is accountable?"
 *
 * Enforces token budgets, rate limits, and cost caps to prevent
 * runaway spending and abuse.
 *
 * Enforcement levels:
 * - Global: total budget for the entire runtime instance
 * - Per-identity: budget per user or agent
 * - Per-intent: maximum tokens for a single intent execution
 * - Rate: requests per time window (sliding window)
 *
 * Usage is counted by the clock: this hour and today (UTC) are their own periods, so hourly and
 * daily limits start again on their own. With a store (SqliteBudgetStore, the kernel's kernova.db)
 * the counts survive a restart. An intent reserves its likely cost before it runs (reserve), is
 * stopped between model calls once the limit is reached (guard), and is charged what it really
 * used afterwards, failed or not (settle).
 */

import Database from 'better-sqlite3';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { KernovaId, TokenUsage } from '@kernova/types';
import { EventBus } from '../events/event-bus.js';
import { generateId, now } from '../utils.js';

export interface BudgetConfig {
  /** Maximum total tokens (all identities combined) */
  maxTokens?: number;

  /** Maximum cost in USD (estimated) */
  maxCostUsd?: number;

  /** Maximum tokens per single intent */
  maxTokensPerIntent?: number;

  /** Maximum requests per minute (global) */
  requestsPerMinute?: number;
}

export interface IdentityBudget {
  /** Maximum tokens per day for this identity */
  maxTokensPerDay?: number;

  /** Maximum tokens per hour */
  maxTokensPerHour?: number;

  /** Maximum requests per minute */
  requestsPerMinute?: number;

  /** Maximum cost per day in USD */
  maxCostPerDayUsd?: number;
}

export interface UsageRecord {
  /** Total tokens consumed */
  totalTokens: number;

  /** Tokens consumed in current hour */
  tokensThisHour: number;

  /** Tokens consumed today */
  tokensToday: number;

  /** Estimated cost in USD: today for an identity, all time for the global record */
  estimatedCostUsd: number;

  /** Requests in current minute */
  requestsThisMinute: number;

  /** Total requests */
  totalRequests: number;

  /** When the last request was made (this process) */
  lastRequestAt?: string;
}

export interface BudgetCheckResult {
  allowed: boolean;
  reason?: string;
  remainingTokens?: number;
  remainingCostUsd?: number;
}

/** What reserve() answers: when allowed, the reservation to guard() and settle() */
export interface BudgetReservation extends BudgetCheckResult {
  id?: string;
}

/** An intent stopped by its budget: before it starts, or between two model calls */
export class BudgetExceededError extends Error {
  constructor(reason: string) {
    super(`Budget exceeded: ${reason}`);
    this.name = 'BudgetExceededError';
  }
}

/** Tokens, cost and requests of one identity in one period */
export interface BudgetTotals {
  tokens: number;
  costUsd: number;
  requests: number;
}

/**
 * Where usage is kept. Periods are "all", "d:<YYYY-MM-DD>" and "h:<YYYY-MM-DDTHH>" (UTC); the
 * identity GLOBAL holds everyone's together.
 */
export interface BudgetStore {
  get(identity: string, period: string): BudgetTotals;
  add(identity: string, periods: string[], totals: BudgetTotals): void;
  /** Forgets a period (resetHourly, resetDaily) */
  clear(period: string): void;
  /** Forgets hours and days before these */
  prune(hourBefore: string, dayBefore: string): void;
}

/** The identity under which everyone's usage is kept together */
export const GLOBAL = '*';

/** Average cost per 1M tokens (rough estimate for budgeting) */
const DEFAULT_COST_PER_MILLION_TOKENS = 3.00; // $3/1M tokens average

/** The cost of a call whose provider gave none: about $3 per million tokens */
export function estimateCostUsd(tokens: number): number {
  return (tokens / 1_000_000) * DEFAULT_COST_PER_MILLION_TOKENS;
}

const ZERO: BudgetTotals = { tokens: 0, costUsd: 0, requests: 0 };

export class InMemoryBudgetStore implements BudgetStore {
  private readonly rows = new Map<string, BudgetTotals>();

  get(identity: string, period: string): BudgetTotals {
    return { ...(this.rows.get(`${identity}\n${period}`) ?? ZERO) };
  }

  add(identity: string, periods: string[], totals: BudgetTotals): void {
    for (const period of periods) {
      const key = `${identity}\n${period}`;
      const row = this.rows.get(key) ?? { ...ZERO };
      row.tokens += totals.tokens;
      row.costUsd += totals.costUsd;
      row.requests += totals.requests;
      this.rows.set(key, row);
    }
  }

  clear(period: string): void {
    for (const key of [...this.rows.keys()]) if (key.endsWith(`\n${period}`)) this.rows.delete(key);
  }

  prune(hourBefore: string, dayBefore: string): void {
    for (const key of [...this.rows.keys()]) {
      const period = key.slice(key.indexOf('\n') + 1);
      if ((period.startsWith('h:') && period < hourBefore) || (period.startsWith('d:') && period < dayBefore)) this.rows.delete(key);
    }
  }
}

/**
 * Usage in SQLite (the kernel's kernova.db). Every check reads it, so processes sharing the file
 * see each other's usage.
 */
export class SqliteBudgetStore implements BudgetStore {
  private readonly db: Database.Database;

  constructor(path: string) {
    const dir = dirname(path);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    this.db = new Database(path);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS budget_usage (
        identity TEXT NOT NULL,
        period TEXT NOT NULL,
        tokens INTEGER NOT NULL DEFAULT 0,
        cost_usd REAL NOT NULL DEFAULT 0,
        requests INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (identity, period)
      );
    `);
  }

  get(identity: string, period: string): BudgetTotals {
    const row = this.db.prepare('SELECT tokens, cost_usd, requests FROM budget_usage WHERE identity = ? AND period = ?').get(identity, period) as
      | { tokens: number; cost_usd: number; requests: number }
      | undefined;
    return row ? { tokens: row.tokens, costUsd: row.cost_usd, requests: row.requests } : { ...ZERO };
  }

  add(identity: string, periods: string[], totals: BudgetTotals): void {
    const upsert = this.db.prepare(`
      INSERT INTO budget_usage (identity, period, tokens, cost_usd, requests) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (identity, period) DO UPDATE SET
        tokens = tokens + excluded.tokens, cost_usd = cost_usd + excluded.cost_usd, requests = requests + excluded.requests
    `);
    this.db.transaction(() => {
      for (const period of periods) upsert.run(identity, period, totals.tokens, totals.costUsd, totals.requests);
    })();
  }

  clear(period: string): void {
    this.db.prepare('DELETE FROM budget_usage WHERE period = ?').run(period);
  }

  prune(hourBefore: string, dayBefore: string): void {
    this.db.prepare("DELETE FROM budget_usage WHERE (period LIKE 'h:%' AND period < ?) OR (period LIKE 'd:%' AND period < ?)").run(hourBefore, dayBefore);
  }

  close(): void {
    this.db.close();
  }
}

/** This hour's and today's periods (UTC) */
function periodsAt(time: number): { hour: string; day: string } {
  const iso = new Date(time).toISOString();
  return { hour: `h:${iso.slice(0, 13)}`, day: `d:${iso.slice(0, 10)}` };
}

interface Reservation {
  identity: KernovaId;
  tokens: number;
}

export interface BudgetManagerOptions {
  /** Where usage is kept (default: in memory, lost on restart) */
  store?: BudgetStore;
  /** The clock (tests) */
  now?: () => number;
}

export class BudgetManager {
  private globalConfig: BudgetConfig = {};
  private identityBudgets: Map<KernovaId, IdentityBudget> = new Map();
  private requestTimestamps: Map<KernovaId, number[]> = new Map(); // identity → timestamps
  private globalRequestTimestamps: number[] = [];
  private lastRequestAt = new Map<KernovaId, string>();
  private readonly reservations = new Map<string, Reservation>();
  private readonly store: BudgetStore;
  private readonly clock: () => number;
  private prunedDay = '';
  private eventBus: EventBus;

  constructor(eventBus: EventBus, options: BudgetManagerOptions = {}) {
    this.eventBus = eventBus;
    this.store = options.store ?? new InMemoryBudgetStore();
    this.clock = options.now ?? Date.now;
  }

  /**
   * Set the global budget for the runtime
   */
  setGlobalBudget(config: BudgetConfig): void {
    this.globalConfig = config;
  }

  /**
   * Set budget for a specific identity
   */
  setIdentityBudget(identityId: KernovaId, budget: IdentityBudget): void {
    this.identityBudgets.set(identityId, budget);
  }

  /**
   * Check if a request is allowed within budget constraints.
   * Call this BEFORE making an LLM call. Tokens reserved by running intents count as used.
   */
  check(identityId: KernovaId, estimatedTokens = 0): BudgetCheckResult {
    // Per-intent token limit: the estimate alone
    if (this.globalConfig.maxTokensPerIntent && estimatedTokens > this.globalConfig.maxTokensPerIntent) {
      return this.deny(`Intent exceeds max token limit (${this.globalConfig.maxTokensPerIntent})`, identityId);
    }
    const reason = this.overLimit(identityId, estimatedTokens, { strict: false, rates: true });
    return reason ? this.deny(reason, identityId) : { allowed: true };
  }

  /**
   * Reserves an intent's likely cost before it runs: allowed only if it fits beside what's used
   * and what running intents reserved. A per-intent limit caps the reservation (guard() enforces it).
   */
  reserve(identityId: KernovaId, estimatedTokens: number): BudgetReservation {
    const tokens = Math.max(0, Math.min(estimatedTokens, this.globalConfig.maxTokensPerIntent ?? Infinity));
    const reason = this.overLimit(identityId, tokens, { strict: false, rates: true });
    if (reason) return this.deny(reason, identityId);
    const id = generateId('bud');
    this.reservations.set(id, { identity: identityId, tokens });
    return { allowed: true, id };
  }

  /**
   * Between two model calls of an intent: whether it may make another, having used `spentTokens`.
   * Its own reservation is replaced by what it has really used; it is stopped once that reaches a limit.
   */
  guard(reservationId: string, spentTokens: number): BudgetCheckResult {
    const reservation = this.reservations.get(reservationId);
    if (!reservation) return { allowed: true };
    const perIntent = this.globalConfig.maxTokensPerIntent;
    if (perIntent && spentTokens >= perIntent) {
      return this.deny(`this intent used ${spentTokens} tokens, its limit is ${perIntent} (maxTokensPerIntent)`, reservation.identity);
    }
    const reason = this.overLimit(reservation.identity, spentTokens, { strict: true, rates: false, except: reservationId });
    return reason ? this.deny(reason, reservation.identity) : { allowed: true };
  }

  /** After an intent, succeeded or failed: its reservation goes, and what it really used is charged */
  settle(reservationId: string | undefined, usage: Pick<TokenUsage, 'totalTokens' | 'estimatedCostUsd'>): void {
    const reservation = reservationId ? this.reservations.get(reservationId) : undefined;
    if (!reservation) return;
    this.reservations.delete(reservationId!);
    if (usage.totalTokens > 0 || (usage.estimatedCostUsd ?? 0) > 0) this.record(reservation.identity, usage.totalTokens, usage.estimatedCostUsd);
  }

  /**
   * Record usage after an LLM call completes.
   * Call this AFTER the model responds. Without a cost, it is estimated from the tokens; a cost of
   * 0 (free models) is kept as 0.
   */
  record(identityId: KernovaId, tokens: number, costUsd?: number): void {
    const timestamp = this.clock();
    const cost = costUsd !== undefined && costUsd >= 0 ? costUsd : estimateCostUsd(tokens);
    const { hour, day } = periodsAt(timestamp);
    this.pruneOnce(timestamp);
    const totals = { tokens, costUsd: cost, requests: 1 };
    this.store.add(GLOBAL, ['all', day, hour], totals);
    this.store.add(identityId, ['all', day, hour], totals);

    this.globalRequestTimestamps.push(timestamp);
    const timestamps = this.requestTimestamps.get(identityId) || [];
    timestamps.push(timestamp);
    this.requestTimestamps.set(identityId, timestamps);
    this.lastRequestAt.set(identityId, now());
    this.lastRequestAt.set(GLOBAL, now());

    // Clean old timestamps (keep last 5 minutes)
    this.cleanTimestamps();
  }

  /**
   * Get usage for a specific identity
   */
  getUsage(identityId: KernovaId): UsageRecord {
    return this.usageOf(identityId, false);
  }

  /**
   * Get global usage
   */
  getGlobalUsage(): UsageRecord {
    return this.usageOf(GLOBAL, true);
  }

  /**
   * Get the current budget configuration
   */
  getConfig(): BudgetConfig {
    return { ...this.globalConfig };
  }

  /**
   * Start this hour's counts again (they also start again on their own each hour)
   */
  resetHourly(): void {
    this.store.clear(periodsAt(this.clock()).hour);
    this.requestTimestamps.clear();
    this.globalRequestTimestamps = [];
  }

  /** Start today's counts again (they also start again on their own each day, UTC) */
  resetDaily(): void {
    this.store.clear(periodsAt(this.clock()).day);
  }

  /** Why `identityId` can't use `extra` more tokens now, or undefined when it can */
  private overLimit(identityId: KernovaId, extra: number, options: { strict: boolean; rates: boolean; except?: string }): string | undefined {
    const { hour, day } = periodsAt(this.clock());
    // strict (guard): stop once a limit is reached; otherwise (check, reserve): refuse what would pass it
    const over = (used: number, limit: number) => (options.strict ? used >= limit : used > limit);
    const extraCost = (tokens: number) => (tokens / 1_000_000) * DEFAULT_COST_PER_MILLION_TOKENS;
    const reservedGlobal = this.reserved(undefined, options.except);

    if (this.globalConfig.maxTokens) {
      if (over(this.store.get(GLOBAL, 'all').tokens + reservedGlobal + extra, this.globalConfig.maxTokens)) return 'Global token budget exceeded';
    }
    if (this.globalConfig.maxCostUsd) {
      if (over(this.store.get(GLOBAL, 'all').costUsd + extraCost(reservedGlobal + extra), this.globalConfig.maxCostUsd)) return 'Global cost budget exceeded';
    }
    if (options.rates && this.globalConfig.requestsPerMinute) {
      if (this.getRecentRequests(this.globalRequestTimestamps) >= this.globalConfig.requestsPerMinute) return 'Global rate limit exceeded (requests per minute)';
    }

    const identityBudget = this.identityBudgets.get(identityId);
    if (identityBudget) {
      const reserved = this.reserved(identityId, options.except);
      if (identityBudget.maxTokensPerDay && over(this.store.get(identityId, day).tokens + reserved + extra, identityBudget.maxTokensPerDay)) {
        return `Daily token budget exceeded for "${identityId}"`;
      }
      if (identityBudget.maxTokensPerHour && over(this.store.get(identityId, hour).tokens + reserved + extra, identityBudget.maxTokensPerHour)) {
        return `Hourly token budget exceeded for "${identityId}"`;
      }
      if (options.rates && identityBudget.requestsPerMinute) {
        if (this.getRecentRequests(this.requestTimestamps.get(identityId) || []) >= identityBudget.requestsPerMinute) return `Rate limit exceeded for "${identityId}"`;
      }
      if (identityBudget.maxCostPerDayUsd) {
        if (over(this.store.get(identityId, day).costUsd + extraCost(reserved + extra), identityBudget.maxCostPerDayUsd)) {
          return `Daily cost budget exceeded for "${identityId}"`;
        }
      }
    }
    return undefined;
  }

  /** Tokens reserved by running intents: of one identity, or of everyone; without one reservation */
  private reserved(identityId: KernovaId | undefined, except?: string): number {
    let total = 0;
    for (const [id, reservation] of this.reservations) {
      if (id !== except && (identityId === undefined || reservation.identity === identityId)) total += reservation.tokens;
    }
    return total;
  }

  private usageOf(identity: string, global: boolean): UsageRecord {
    const { hour, day } = periodsAt(this.clock());
    const all = this.store.get(identity, 'all');
    const timestamps = global ? this.globalRequestTimestamps : this.requestTimestamps.get(identity) || [];
    const lastRequestAt = this.lastRequestAt.get(identity);
    return {
      totalTokens: all.tokens,
      tokensThisHour: this.store.get(identity, hour).tokens,
      tokensToday: this.store.get(identity, day).tokens,
      estimatedCostUsd: global ? all.costUsd : this.store.get(identity, day).costUsd,
      requestsThisMinute: this.getRecentRequests(timestamps),
      totalRequests: all.requests,
      ...(lastRequestAt && { lastRequestAt }),
    };
  }

  /** Once a day: hours and days older than yesterday go */
  private pruneOnce(time: number): void {
    const { day } = periodsAt(time);
    if (day === this.prunedDay) return;
    this.prunedDay = day;
    const yesterday = periodsAt(time - 86_400_000);
    this.store.prune(yesterday.hour, yesterday.day);
  }

  private deny(reason: string, identityId: KernovaId): BudgetCheckResult {
    this.eventBus.publish({
      id: generateId('evt'),
      eventType: 'governance.budget.exceeded',
      category: 'governance',
      severity: 'warn',
      timestamp: now(),
      subjectId: identityId,
      subjectType: 'identity',
      actorId: 'budget-manager',
      correlationId: generateId('cor'),
      data: { identityId, reason },
      metadata: { schemaVersion: '1.0.0', source: 'budget-manager', environment: 'development' },
    });

    return { allowed: false, reason };
  }

  /**
   * Count requests in the last 60 seconds (sliding window)
   */
  private getRecentRequests(timestamps: number[]): number {
    const oneMinuteAgo = this.clock() - 60_000;
    return timestamps.filter(t => t > oneMinuteAgo).length;
  }

  /**
   * Clean up old timestamps to prevent memory growth
   */
  private cleanTimestamps(): void {
    const fiveMinutesAgo = this.clock() - 300_000;

    // Clean global
    this.globalRequestTimestamps = this.globalRequestTimestamps.filter(t => t > fiveMinutesAgo);

    // Clean per-identity
    for (const [id, timestamps] of this.requestTimestamps.entries()) {
      this.requestTimestamps.set(id, timestamps.filter(t => t > fiveMinutesAgo));
    }
  }
}
