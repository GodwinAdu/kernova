/**
 * `kernova start`: the agent backend gets the project's env files, as `next start` gives them to
 * the app, without overriding what the environment already sets (a server's own settings).
 */

import { describe, it, expect, afterAll } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agentEnv, appCommand } from '../commands/start.js';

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

  it('gives tools the address of the server they run in, unless the project sets one', () => {
    expect(agentEnv(project('url', {}), 4600, {}).KERNOVA_URL).toBe('http://localhost:4600');
    expect(agentEnv(project('own-url', { '.env': 'KERNOVA_URL=https://agents.example.com\n' }), 4600, {}).KERNOVA_URL).toBe('https://agents.example.com');
  });

  it('works without any env files, and leaves the given environment untouched', () => {
    const base = { PATH: '/usr/bin' };
    const env = agentEnv(project('none', {}), 4555, base);
    expect(env.PATH).toBe('/usr/bin');
    expect(base).toEqual({ PATH: '/usr/bin' });
  });
});

describe('kernova start: the web app', () => {
  it('runs next start for an ordinary build, on the port, with the agents\' address', () => {
    const app = appCommand(project('ordinary', {}), { hasApp: true }, 3000, 4555, { PATH: '/usr/bin' });
    expect([app.command, ...app.args]).toEqual(['npx', 'next', 'start', '--port', '3000']);
    expect(app.env).toMatchObject({ PATH: '/usr/bin', NODE_ENV: 'production', PORT: '3000', KERNOVA_URL: 'http://localhost:4555' });
  });

  it("runs Next.js's server.js for a standalone build, listening on every address", () => {
    const dir = project('standalone', { 'server.js': '' });
    const app = appCommand(dir, { hasApp: true, standalone: true }, 8080, 4600, { HOSTNAME: 'a1b2c3d4e5f6' });
    expect(app.command).toBe(process.execPath);
    expect(app.args).toEqual(['server.js']);
    expect(app.shell).toBe(false);
    expect(app.env).toMatchObject({ PORT: '8080', HOSTNAME: '0.0.0.0', KERNOVA_URL: 'http://localhost:4600', NODE_ENV: 'production' });
  });

  it('falls back to next start when the manifest says standalone but server.js is missing', () => {
    const app = appCommand(project('no-server', {}), { hasApp: true, standalone: true }, 3000, 4555, {});
    expect(app.args).toEqual(['next', 'start', '--port', '3000']);
  });

  it('lets KERNOVA_APP_HOSTNAME choose the address server.js listens on', () => {
    const app = appCommand(project('hostname', { 'server.js': '' }), { standalone: true }, 3000, 4555, { KERNOVA_APP_HOSTNAME: '127.0.0.1' });
    expect(app.env.HOSTNAME).toBe('127.0.0.1');
  });
});
