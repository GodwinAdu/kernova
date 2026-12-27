import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FreeUsageTracker, SqliteFreeUsageStore, FREE_MODELS } from '@kernova/core';
import { compact, money, readFreeMonth, savingsText } from '../free-savings.js';

describe('free savings', () => {
  it('reads this month from the app\'s database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kernova-savings-'));
    try {
      expect(readFreeMonth(dir)).toBeUndefined();
      const tracker = new FreeUsageTracker({ store: new SqliteFreeUsageStore(join(dir, 'kernova.db')) });
      const [a, b] = FREE_MODELS.filter(m => !m.limits.sharedAcrossModels);
      tracker.recordRequest(a);
      tracker.recordTokens(a, 600_000);
      tracker.recordRequest(b);
      tracker.recordTokens(b, 400_000);
      tracker.close();
      const month = readFreeMonth(dir)!;
      expect(month).toMatchObject({ requests: 2, tokens: 1_000_000 });
      expect(month.savedUsd).toBeCloseTo(3);
      expect(savingsText(month)).toBe('2 requests, 1.0M tokens this month: about $3.00 saved');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('writes small amounts plainly', () => {
    expect(money(0.004)).toBe('less than a cent');
    expect(compact(950)).toBe('950');
    expect(compact(12_400)).toBe('12K');
    expect(compact(1_500)).toBe('1.5K');
    expect(savingsText({ month: '2026-12', requests: 0, tokens: 0, savedUsd: 0 })).toBe('no free-model requests yet this month');
  });
});
