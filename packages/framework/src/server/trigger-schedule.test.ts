import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { matchesFilter, MISSED_WINDOW_MS, missedCronTimes, readLastCheck, writeLastCheck } from './trigger-schedule.js';

describe('matchesFilter', () => {
  const data = { channelType: 'whatsapp', sender: { id: 'u1', vip: true }, count: 42 };

  it('passes every event when there is no filter', () => {
    expect(matchesFilter(data, undefined)).toBe(true);
    expect(matchesFilter(undefined, {})).toBe(true);
  });

  it('needs every key to match', () => {
    expect(matchesFilter(data, { channelType: 'whatsapp' })).toBe(true);
    expect(matchesFilter(data, { channelType: 'sms' })).toBe(false);
    expect(matchesFilter(data, { channelType: 'whatsapp', count: 41 })).toBe(false);
  });

  it('takes a list as any of its values', () => {
    expect(matchesFilter(data, { channelType: ['sms', 'whatsapp'] })).toBe(true);
    expect(matchesFilter(data, { channelType: ['sms', 'email'] })).toBe(false);
  });

  it('follows paths and compares hand-written primitives loosely', () => {
    expect(matchesFilter(data, { 'sender.id': 'u1' })).toBe(true);
    expect(matchesFilter(data, { 'sender.vip': 'true' })).toBe(true);
    expect(matchesFilter(data, { count: '42' })).toBe(true);
    expect(matchesFilter(data, { 'sender.missing': 'x' })).toBe(false);
    expect(matchesFilter(undefined, { channelType: 'whatsapp' })).toBe(false);
  });
});

describe('missedCronTimes', () => {
  it('finds the times between the last check and now', () => {
    const since = new Date(2026, 11, 20, 8, 30, 15);
    const until = new Date(2026, 11, 22, 10, 0, 0);
    const missed = missedCronTimes('0 9 * * *', since, until);
    expect(missed.map(d => [d.getDate(), d.getHours(), d.getMinutes()])).toEqual([[20, 9, 0], [21, 9, 0], [22, 9, 0]]);
  });

  it('leaves out the minute of the last check, which was already checked', () => {
    const since = new Date(2026, 11, 20, 9, 0, 30);
    const until = new Date(2026, 11, 20, 9, 30, 0);
    expect(missedCronTimes('0 9 * * *', since, until)).toEqual([]);
    expect(missedCronTimes('*/10 * * * *', since, until).length).toBe(2); // 9:10, 9:20
  });

  it('looks back at most a week', () => {
    const until = new Date(2026, 11, 27, 12, 0, 0);
    const since = new Date(until.getTime() - 30 * 24 * 60 * 60_000);
    const missed = missedCronTimes('0 9 * * *', since, until);
    expect(missed.length).toBe(7);
    expect(until.getTime() - missed[0].getTime()).toBeLessThanOrEqual(MISSED_WINDOW_MS);
  });
});

describe('last check file', () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('saves and reads the time, and ignores a broken file', () => {
    dir = mkdtempSync(join(tmpdir(), 'kernova-triggers-'));
    const path = join(dir, 'kernova-data', 'trigger-schedule.json');
    expect(readLastCheck(path)).toBeUndefined();
    const at = new Date(2026, 11, 27, 9, 15);
    writeLastCheck(path, at);
    expect(readLastCheck(path)?.getTime()).toBe(at.getTime());
    writeFileSync(path, 'not json');
    expect(readLastCheck(path)).toBeUndefined();
  });
});
