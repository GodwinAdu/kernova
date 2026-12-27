/**
 * What the free models saved: this month's free requests and tokens, from the app's
 * kernova-data/kernova.db, and what they would have cost on a paid model (Kernova's usual
 * estimate, about $3 per million tokens). Shown by `kernova models free` and the `f` key in
 * `kernova dev`.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { estimateCostUsd, FreeUsageTracker, SqliteFreeUsageStore } from '@kernova/core';

export interface FreeMonth {
  month: string;
  requests: number;
  tokens: number;
  savedUsd: number;
}

/** This month's free-model use, or undefined when the app hasn't run here */
export function readFreeMonth(dataDir: string): FreeMonth | undefined {
  const dbPath = join(dataDir, 'kernova.db');
  if (!existsSync(dbPath)) return undefined;
  const tracker = new FreeUsageTracker({ store: new SqliteFreeUsageStore(dbPath) });
  try {
    const total = tracker.monthTotal();
    return { ...total, savedUsd: estimateCostUsd(total.tokens) };
  } catch {
    return undefined;
  } finally {
    tracker.close();
  }
}

/** "$4.20", "less than a cent" */
export function money(usd: number): string {
  if (usd > 0 && usd < 0.01) return 'less than a cent';
  return `$${usd.toFixed(2)}`;
}

/** 950, 12.4K, 3.1M */
export function compact(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}K`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

/** One line: "1,240 requests, 2.1M tokens this month: about $6.30 saved" */
export function savingsText(m: FreeMonth): string {
  if (!m.requests && !m.tokens) return 'no free-model requests yet this month';
  return `${m.requests.toLocaleString('en-US')} request${m.requests === 1 ? '' : 's'}, ${compact(m.tokens)} tokens this month: about ${money(m.savedUsd)} saved`;
}
