/**
 * `kernova start`: the agent backend gets the project's env files, as `next start` gives them to
 * the app, without overriding what the environment already sets (a server's own settings).
 */

import { describe, it, expect, afterAll } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agentEnv } from '../commands/start.js';

const root = mkdtempSync(join(tmpdir(), 'kernova-start-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function project(name: string, files: Record<string, string>): string {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  for (const [file, content] of Object.entries(files)) writeFileSync(join(dir, file), content);
  return dir;
}

describe('kernova start: the agent backend environment', () => {
  it('reads keys from .env.local (CRLF and quoted values too)', () => {
    const dir = project('local', { '.env.local': 'OPENAI_API_KEY="sk-test"\r\nAURA_MODEL_PROVIDER=openai\r\n' });
    const env = agentEnv(dir, 4555, {});
    expect(env.OPENAI_API_KEY).toBe('sk-test');
    expect(env.AURA_MODEL_PROVIDER).toBe('openai');
  });

  it('lets variables already in the environment win over the files', () => {
    const dir = project('server', { '.env.local': 'OPENAI_API_KEY=from-file\nDEBUG=1\n' });
    const env = agentEnv(dir, 4555, { OPENAI_API_KEY: 'from-server' });
    expect(env.OPENAI_API_KEY).toBe('from-server');
    expect(env.DEBUG).toBe('1');
  });

  it('reads the files in the order next start does: .env.production.local, .env.local, .env.production, .env', () => {
    const dir = project('order', {
      '.env': 'A=env\nB=env\nC=env\nD=env\n',
      '.env.production': 'A=production\nB=production\nC=production\n',
      '.env.local': 'A=local\nB=local\n',
      '.env.production.local': 'A=production-local\n',
    });
    const env = agentEnv(dir, 4555, {});
    expect([env.A, env.B, env.C, env.D]).toEqual(['production-local', 'local', 'production', 'env']);
  });

  it('always runs in production on the agent port, whatever the files say', () => {
    const dir = project('mode', { '.env': 'NODE_ENV=development\nKERNOVA_PORT=1\n' });
    const env = agentEnv(dir, 4600, {});
    expect(env.NODE_ENV).toBe('production');
    expect(env.KERNOVA_PORT).toBe('4600');
  });

  it('works without any env files, and leaves the given environment untouched', () => {
    const base = { PATH: '/usr/bin' };
    const env = agentEnv(project('none', {}), 4555, base);
    expect(env.PATH).toBe('/usr/bin');
    expect(base).toEqual({ PATH: '/usr/bin' });
  });
});
