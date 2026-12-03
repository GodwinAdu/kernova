import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createToolStore, fileToolStore, memoryToolStore } from './tool-store.js';
import type { ToolStore } from '../types/tool.js';

const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'kernova-store-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function behavesLikeAStore(store: ToolStore) {
  expect(await store.get('missing')).toBeUndefined();
  await store.set('habits:2026-11-05', { exercise: true });
  await store.set('habits:2026-11-04', { exercise: false });
  await store.set('goals', ['Run a half marathon']);
  expect(await store.get('habits:2026-11-05')).toEqual({ exercise: true });
  expect(await store.list('habits:')).toEqual(['habits:2026-11-04', 'habits:2026-11-05']);
  expect(await store.list()).toEqual(['goals', 'habits:2026-11-04', 'habits:2026-11-05']);

  // Values are copies: changing what get() returned doesn't change the store
  const goals = (await store.get<string[]>('goals'))!;
  goals.push('changed outside');
  expect(await store.get('goals')).toEqual(['Run a half marathon']);

  expect(await store.delete('goals')).toBe(true);
  expect(await store.delete('goals')).toBe(false);
  expect(await store.get('goals')).toBeUndefined();
}

describe('tool stores', () => {
  it('memory store', async () => {
    await behavesLikeAStore(memoryToolStore());
    expect(await memoryToolStore({ seeded: 1 }).get('seeded')).toBe(1);
  });

  it('file store, which keeps values across restarts and never leaves a temporary file behind', async () => {
    const dir = tempDir();
    const path = join(dir, 'kernova-data', 'tool-store.json');
    await behavesLikeAStore(fileToolStore(path));
    expect(await fileToolStore(path).get('habits:2026-11-04')).toEqual({ exercise: false }); // a new instance reads the file
    expect(JSON.parse(readFileSync(path, 'utf8'))).toHaveProperty(['habits:2026-11-05']);
    expect(readdirSync(join(dir, 'kernova-data'))).toEqual(['tool-store.json']);
  });

  it('createToolStore uses the file when there is no database, opened on first use', async () => {
    const dir = tempDir();
    const store = createToolStore({ path: join(dir, 'store.json') });
    expect(readdirSync(dir)).toEqual([]);
    await store.set('k', 'v');
    expect(await fileToolStore(join(dir, 'store.json')).get('k')).toBe('v');
  });

  it("falls back to memory when PostgreSQL can't be reached, and says so", async () => {
    const errors: string[] = [];
    const original = console.error;
    console.error = (message: string) => errors.push(message);
    try {
      const store = createToolStore({ url: 'postgres://nobody:nothing@127.0.0.1:1/none', path: join(tempDir(), 'unused.json') });
      await store.set('k', 1);
      expect(await store.get('k')).toBe(1);
      expect(errors.join('\n')).toContain('PostgreSQL unavailable');
    } finally {
      console.error = original;
    }
  }, 30_000);
});
