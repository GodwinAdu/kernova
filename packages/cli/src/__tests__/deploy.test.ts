/**
 * `kernova deploy` for any project: its name, and what's left out of the upload (dependencies,
 * caches, secrets, local data, and .kernovaignore), checked with the system's real tar.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { projectNameOf, tarCommand, uploadExcludes } from '../commands/deploy.js';

const root = mkdtempSync(join(tmpdir(), 'kernova-deploy-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function project(name: string, files: Record<string, string>): string {
  const dir = join(root, name);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

describe('kernova deploy for any project', () => {
  it('names the project from kernova.json, package.json (without an npm scope), or its folder', () => {
    expect(projectNameOf(project('a', { 'kernova.json': '{"name":"from-kernova"}', 'package.json': '{"name":"from-pkg"}' }))).toBe('from-kernova');
    expect(projectNameOf(project('b', { 'package.json': '{"name":"@acme/shop"}' }))).toBe('shop');
    expect(projectNameOf(project('my-flask-app', { 'requirements.txt': 'flask' }))).toBe('my-flask-app');
    expect(projectNameOf(project('c', { 'kernova.config.json': '{"name":"agents"}' }))).toBe('agents');
  });

  it('leaves dependencies, caches, secrets, and local data out of the upload', () => {
    const dir = project('python-site', {
      'app.py': 'x', 'requirements.txt': 'flask', 'static/site.css': 'x', 'dist/index.html': 'kept: may be a prebuilt site',
      '.env': 'SECRET=1', '.env.local': 'SECRET=1', '.venv/lib/x.py': 'x', '__pycache__/app.cpython-312.pyc': 'x',
      'pkg/__pycache__/m.pyc': 'x', 'node_modules/a/index.js': 'x', '.git/HEAD': 'x', 'kernova-data/memory.db': 'x',
      'logs/server.log': 'x', 'drafts/private.md': 'x', 'notes.txt': 'kept',
      '.kernovaignore': '# not for the cloud\n/drafts/\n\n!keep-me\n',
    });
    const archive = join(root, 'upload.tar.gz');
    execFileSync(tarCommand(), ['-czf', archive, ...uploadExcludes(dir).map(p => `--exclude=${p}`), '-C', dir, '.']);
    const files = execFileSync(tarCommand(), ['-tzf', archive], { encoding: 'utf-8' }).split(/\r?\n/).map(f => f.replace(/^\.\//, '')).filter(f => f && !f.endsWith('/'));
    expect(files.sort()).toEqual(['.kernovaignore', 'app.py', 'dist/index.html', 'notes.txt', 'requirements.txt', 'static/site.css']);
  });

  it("leaves Rust's target/ out only for Rust projects", () => {
    expect(uploadExcludes(project('rusty', { 'Cargo.toml': '[package]\nname = "x"\n' }))).toContain('target');
    expect(uploadExcludes(project('noderepo', { 'package.json': '{}' }))).not.toContain('target');
  });
});
