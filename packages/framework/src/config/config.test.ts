/**
 * defineConfig warns about settings that do nothing, and the docs' config reference lists
 * exactly the options the config type has.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, unusedSettings } from './index.js';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..', '..', '..', '..');

afterEach(() => vi.restoreAllMocks());

describe('unused settings', () => {
  it('names each deploy setting that does nothing, and where to set it instead', () => {
    const lines = unusedSettings({
      name: 'shop',
      deploy: { region: 'eu-west-1', scale: { min: 1, max: 3 }, domain: 'shop.example.com', env: { A: '1' } },
    } as never);

    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(/deploy\.region is not used/);
    expect(lines[1]).toMatch(/Settings > Scaling/);
    expect(lines[2]).toMatch(/Domains tab/);
    expect(lines[3]).toMatch(/Environment tab/);
  });

  it('flags the memory provider "cloud", which does not exist', () => {
    expect(unusedSettings({ name: 'shop', memory: { provider: 'cloud' } } as never)).toEqual([
      expect.stringMatching(/memory\.provider "cloud" does not exist/),
    ]);
  });

  it('says nothing about a config without them', () => {
    expect(unusedSettings({ name: 'shop', memory: { provider: 'local' } } as never)).toEqual([]);
  });

  it('defineConfig warns once per unused setting and still returns the config with its defaults', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const config = { name: 'shop', deploy: { region: 'us-east-1' } } as never;

    expect(defineConfig(config)).toMatchObject({ name: 'shop', memory: { provider: 'local' } });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(/^\[kernova\] deploy\.region/);
  });
});

describe('the config reference', () => {
  it('documents every top-level option of KernovaFrameworkConfig, and no others', () => {
    const source = readFileSync(join(here, '..', 'types', 'config.ts'), 'utf8');
    const body = source.split('export interface KernovaFrameworkConfig {')[1].split('\n}')[0];
    const typed = [...body.matchAll(/^ {2}([a-zA-Z]+)\??:/gm)].map((m) => m[1]).sort();

    const docs = readFileSync(join(repo, 'website', 'src', 'content', 'docs', 'framework', 'config-reference.md'), 'utf8');
    const documented = [...docs.matchAll(/^### `([a-zA-Z]+)`/gm)].map((m) => m[1]).sort();

    expect(typed.length).toBeGreaterThan(5);
    expect(documented).toEqual(typed);
  });
});
