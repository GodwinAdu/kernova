/**
 * Reading and updating a project's .env.local / .env.
 */

import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** Parses KEY=value lines (comments, blank lines, and lines without "=" are skipped; quotes removed) */
export function parseEnv(content: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex === -1) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    let value = trimmed.slice(eqIndex + 1).trim();
    // Accept quoted values: KEY="value" or KEY='value'
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.endsWith(value[0])) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
}

/** The files `next start` reads, the first one winning: the same set for a production agent backend */
export const PRODUCTION_ENV_FILES = ['.env.production.local', '.env.local', '.env.production', '.env'];

/**
 * Loads env files into `env` (process.env by default) without replacing what's already set.
 * Earlier files win: .env.local, then .env, unless `files` says otherwise.
 */
export function loadEnvFiles(
  projectRoot: string,
  env: NodeJS.ProcessEnv = process.env,
  files: string[] = ['.env.local', '.env'],
): void {
  for (const file of files) {
    const path = resolve(projectRoot, file);
    if (!existsSync(path)) continue;
    for (const [key, value] of Object.entries(parseEnv(readFileSync(path, 'utf-8')))) {
      if (!env[key]) env[key] = value;
    }
  }
}

/**
 * Sets values in an env file: replaces each key's existing line, or appends it (under `comment`
 * when given). Other lines and comments are kept. `undefined` removes a key. Creates the file.
 */
export function setEnvValues(
  path: string,
  values: Record<string, string | undefined>,
  comment?: string,
): void {
  const existed = existsSync(path);
  const lines = existed ? readFileSync(path, 'utf-8').split(/\r?\n/) : [];
  const pending = new Map(Object.entries(values));

  const updated: string[] = [];
  for (const line of lines) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (match && pending.has(match[1])) {
      const value = pending.get(match[1]);
      pending.delete(match[1]);
      if (value !== undefined) updated.push(`${match[1]}=${formatValue(value)}`);
      continue;
    }
    updated.push(line);
  }

  const additions = [...pending.entries()].filter(([, v]) => v !== undefined) as Array<[string, string]>;
  if (additions.length) {
    while (updated.length && updated[updated.length - 1].trim() === '') updated.pop();
    if (updated.length) updated.push('');
    if (comment) updated.push(...comment.split('\n').map(l => `# ${l}`));
    for (const [key, value] of additions) updated.push(`${key}=${formatValue(value)}`);
  }

  writeFileSync(path, `${updated.join('\n').replace(/\n*$/, '')}\n`);
  // Keys live here: keep a new file readable only by its owner
  if (!existed) {
    try { chmodSync(path, 0o600); } catch { /* not supported on this filesystem */ }
  }
}

function formatValue(value: string): string {
  return /[\s#"']/.test(value) ? JSON.stringify(value) : value;
}
