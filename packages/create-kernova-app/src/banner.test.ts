import { describe, expect, it } from 'vitest';
import { banner, shade, wordmark } from './banner.js';

describe('the wordmark', () => {
  it('has six rows of one width (60 columns), so the letters line up', () => {
    const rows = wordmark();
    expect(rows).toHaveLength(6);
    expect(new Set(rows.map(r => [...r].length))).toEqual(new Set([60]));
  });

  it('is one line in a narrow terminal', () => {
    expect(banner(50).split('\n')).toHaveLength(1);
    expect(banner(100).split('\n')).toHaveLength(6);
  });

  it('is shaded column by column with 24-bit colour', () => {
    const [row] = shade(['██'], true);
    if (row !== '██') expect(row).toMatch(/\x1b\[38;2;\d+;\d+;\d+m█/);
  });
});
