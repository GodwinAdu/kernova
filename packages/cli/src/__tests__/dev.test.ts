/**
 * `kernova dev` starts tsx and Next.js without `npx` and a shell: with pnpm, tsx (the CLI's own
 * dependency) isn't in the project's node_modules/.bin, and the agent backend never started.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createServer, type AddressInfo } from 'node:net';
import { findAgentPort, nextDevCommand, tsxWatchArgs } from '../commands/dev.js';

const root = mkdtempSync(join(tmpdir(), 'kernova-dev-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('kernova dev', () => {
  it('moves its agents off a port another app has, or says it is taken when they cannot move', async () => {
    const other = createServer();
    await new Promise<void>(done => other.listen(0, '127.0.0.1', done));
    const { port } = other.address() as AddressInfo;
    try {
      expect(await findAgentPort(port, true)).toBeGreaterThan(port);
      expect(await findAgentPort(port, false)).toBeNull();
      expect(await findAgentPort(port, true, port + 1)).toBeGreaterThan(port + 1); // the page's port
    } finally {
      await new Promise(done => other.close(done));
    }
    expect(await findAgentPort(port, false)).toBe(port);
  });

  it("runs the CLI's own tsx with this Node, watching the agents but not their data", () => {
    const [cli, command, ...rest] = tsxWatchArgs('agents/index.ts');
    expect(existsSync(cli)).toBe(true);
    expect(cli).toMatch(/tsx[\\/]dist[\\/]cli\.mjs$/);
    expect(command).toBe('watch');
    expect(rest).toEqual(['--exclude', 'kernova-data/**', '--exclude', '.next/**', '--exclude', 'node_modules/**', 'agents/index.ts']);
  });

  it("runs the project's own Next.js with this Node, or npx when it isn't installed", () => {
    const project = join(root, 'app');
    mkdirSync(join(project, 'node_modules', 'next', 'dist', 'bin'), { recursive: true });
    writeFileSync(join(project, 'package.json'), '{}');
    writeFileSync(join(project, 'node_modules', 'next', 'package.json'), JSON.stringify({ name: 'next', version: '16.0.0' }));
    writeFileSync(join(project, 'node_modules', 'next', 'dist', 'bin', 'next'), '');
    expect(nextDevCommand(project, 3001)).toEqual({
      command: process.execPath,
      args: [join(project, 'node_modules', 'next', 'dist', 'bin', 'next'), 'dev', '--port', '3001'],
      shell: false,
    });
    const bare = join(root, 'bare');
    mkdirSync(bare);
    writeFileSync(join(bare, 'package.json'), '{}');
    expect(nextDevCommand(bare, 3000)).toEqual({ command: 'npx next dev --port 3000', args: [], shell: true });
  });
});
