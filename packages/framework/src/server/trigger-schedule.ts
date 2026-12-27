/**
 * What the framework's trigger scheduler needs beyond firing: a trigger's `filter` on the event's
 * data, and the scheduled times that passed while the app was stopped.
 *
 * The scheduler checks cron triggers once a minute and notes the time in
 * kernova-data/trigger-schedule.json. At start, the times between that note and now are the ones
 * missed: each is reported (a log line and a `scheduler.job.missed` event), and a trigger with
 * `catchUp: true` runs once for them.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { cronMatches } from './cron.js';

/**
 * Whether an event's data matches a trigger's filter: every key in the filter must match. A value
 * matches when it's equal; a list matches any of its values. Keys may be paths ("sender.id").
 */
export function matchesFilter(data: unknown, filter: Record<string, unknown> | undefined): boolean {
  if (!filter) return true;
  return Object.entries(filter).every(([key, expected]) => {
    const actual = key.split('.').reduce<unknown>(
      (value, part) => (value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[part] : undefined),
      data,
    );
    return Array.isArray(expected) ? expected.some(e => same(e, actual)) : same(expected, actual);
  });
}

function same(expected: unknown, actual: unknown): boolean {
  if (expected === actual) return true;
  // A filter written by hand may say 42 for "42", or true for "true"
  return actual !== undefined && actual !== null && typeof expected !== 'object' && String(expected) === String(actual);
}

/** How far back missed times are looked for: a week */
export const MISSED_WINDOW_MS = 7 * 24 * 60 * 60_000;

/** The times a cron expression matched after `since` and before `until`, oldest first (at most `limit`) */
export function missedCronTimes(expression: string, since: Date, until: Date, limit = 1000): Date[] {
  const start = new Date(Math.max(since.getTime(), until.getTime() - MISSED_WINDOW_MS));
  // The first whole minute after the last check
  start.setSeconds(0, 0);
  start.setTime(start.getTime() + 60_000);
  const missed: Date[] = [];
  for (let t = start.getTime(); t < until.getTime() && missed.length < limit; t += 60_000) {
    const at = new Date(t);
    if (cronMatches(expression, at)) missed.push(at);
  }
  return missed;
}

/** When the scheduler last checked its cron triggers, as saved in `path` */
export function readLastCheck(path: string): Date | undefined {
  try {
    if (!existsSync(path)) return undefined;
    const saved = JSON.parse(readFileSync(path, 'utf-8')) as { lastCheck?: string };
    const at = saved.lastCheck ? new Date(saved.lastCheck) : undefined;
    return at && !Number.isNaN(at.getTime()) ? at : undefined;
  } catch {
    return undefined;
  }
}

export function writeLastCheck(path: string, at: Date): void {
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ lastCheck: at.toISOString() }) + '\n');
  } catch {
    // A read-only disk: missed times can't be found after the next restart, nothing worse
  }
}
