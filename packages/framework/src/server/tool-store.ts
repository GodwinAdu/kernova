/**
 * `ctx.store`: persistent key-value storage for tools. PostgreSQL when the app has a database,
 * otherwise a JSON file in kernova-data/, and in memory for tests.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import type { ToolStore } from '../types/tool.js';

const sortedKeys = (keys: Iterable<string>, prefix = '') => [...keys].filter(k => k.startsWith(prefix)).sort();
/** Values are stored as JSON, so callers get copies (and non-JSON values fail at set) */
const copy = <T>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)));

/** A store that lives only as long as the process (tests, and the fallback when storage fails) */
export function memoryToolStore(initial: Record<string, unknown> = {}): ToolStore {
  const data = new Map(Object.entries(copy(initial)));
  return {
    async get<T>(key: string) { return copy(data.get(key)) as T | undefined; },
    async set(key, value) { data.set(key, copy(value)); },
    async delete(key) { return data.delete(key); },
    async list(prefix) { return sortedKeys(data.keys(), prefix); },
  };
}

/**
 * A store in one JSON file, for apps without a database. Loaded once; every change is written
 * to a temporary file and renamed over the old one, so a crash never leaves it half-written.
 */
export function fileToolStore(path: string): ToolStore {
  let data: Record<string, unknown> | null = null;
  let writing: Promise<void> = Promise.resolve();
  const load = () => {
    if (!data) data = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown> : {};
    return data;
  };
  const save = () => {
    writing = writing.then(() => {
      mkdirSync(dirname(path), { recursive: true });
      const temp = `${path}.${process.pid}.tmp`;
      writeFileSync(temp, JSON.stringify(load(), null, 2));
      renameSync(temp, path);
    });
    return writing;
  };
  return {
    async get<T>(key: string) { return copy(load()[key]) as T | undefined; },
    async set(key, value) { load()[key] = copy(value); await save(); },
    async delete(key) {
      if (!(key in load())) return false;
      delete load()[key];
      await save();
      return true;
    },
    async list(prefix) { return sortedKeys(Object.keys(load()), prefix); },
  };
}

/** A store in PostgreSQL (table kernova_tool_store), using the app's own `pg` package */
export async function postgresToolStore(url: string): Promise<ToolStore> {
  let pg: any;
  try {
    pg = createRequire(join(process.cwd(), 'package.json'))('pg');
  } catch {
    pg = await import('pg' as string);
  }
  const Pool = pg.default?.Pool ?? pg.Pool;
  const pool = new Pool({ connectionString: url });
  await pool.query(`CREATE TABLE IF NOT EXISTS kernova_tool_store (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  return {
    async get<T>(key: string) {
      const { rows } = await pool.query('SELECT value FROM kernova_tool_store WHERE key = $1', [key]);
      return rows[0]?.value as T | undefined;
    },
    async set(key, value) {
      await pool.query(
        `INSERT INTO kernova_tool_store (key, value, updated_at) VALUES ($1, $2, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [key, JSON.stringify(value === undefined ? null : value)],
      );
    },
    async delete(key) {
      const { rowCount } = await pool.query('DELETE FROM kernova_tool_store WHERE key = $1', [key]);
      return rowCount > 0;
    },
    async list(prefix = '') {
      const pattern = `${prefix.replace(/[\\%_]/g, c => `\\${c}`)}%`;
      const { rows } = await pool.query('SELECT key FROM kernova_tool_store WHERE key LIKE $1 ORDER BY key', [pattern]);
      return rows.map((r: { key: string }) => r.key);
    },
  };
}

/**
 * The app's tool store, opened on first use: PostgreSQL when `url` is set, otherwise the JSON
 * file at `path`. If PostgreSQL can't be reached, it logs why and keeps values in memory.
 */
export function createToolStore(options: { url?: string; path: string }): ToolStore {
  let opened: Promise<ToolStore> | null = null;
  const open = () => {
    opened ??= options.url
      ? postgresToolStore(options.url).catch(err => {
        console.error(`  ✗ Tool store: PostgreSQL unavailable (${(err as Error).message}); values are kept in memory until restart`);
        return memoryToolStore();
      })
      : Promise.resolve(fileToolStore(options.path));
    return opened;
  };
  return {
    async get<T>(key: string) { return (await open()).get<T>(key); },
    async set(key, value) { return (await open()).set(key, value); },
    async delete(key) { return (await open()).delete(key); },
    async list(prefix) { return (await open()).list(prefix); },
  };
}
