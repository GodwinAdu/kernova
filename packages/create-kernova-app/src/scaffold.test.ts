import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scaffoldProject, type ScaffoldOptions } from './scaffold.js';

const dirs: string[] = [];

function scaffold(template: ScaffoldOptions['template'], framework: ScaffoldOptions['framework'] = 'next', packageManager?: ScaffoldOptions['packageManager']) {
  const directory = join(mkdtempSync(join(tmpdir(), 'kernova-scaffold-')), 'app');
  dirs.push(directory);
  scaffoldProject({ name: 'my-app', directory, template, framework, packageManager });
  const read = (path: string) => readFileSync(join(directory, path), 'utf8');
  return { directory, read };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(join(dir, '..'), { recursive: true, force: true });
});

describe('new projects start on free models', () => {
  it.each(['default', 'minimal', 'multi-agent'] as const)('%s: the config uses free models', template => {
    const { read } = scaffold(template);
    const config = read('kernova.config.ts');
    expect(config).toMatch(/model: \{\s*provider: 'free',\s*model: 'smart'/);
    expect(config).not.toContain("provider: 'openai'\n");
  });

  it('.env.local has no AI key placeholder', () => {
    const env = scaffold('default').read('.env.local');
    // Keys are only suggested, in comments, so no provider looks set up with a fake key
    const set = env.split('\n').filter(line => /^[A-Z_]+=/.test(line)).map(line => line.split('=')[0]);
    expect(set).not.toContain('OPENAI_API_KEY');
    expect(env).not.toContain('your-openai-key-here');
    expect(env).toContain('# GROQ_API_KEY=');
  });

  it("agents use the project's model instead of naming an OpenAI one", () => {
    const { directory, read } = scaffold('multi-agent');
    const agents = readdirSync(join(directory, 'agents')).filter(file => file.endsWith('.ts'));
    expect(agents.length).toBeGreaterThan(1);
    for (const file of agents) expect(read(join('agents', file))).not.toContain('gpt-4o');
  });

  it('new projects depend on the 2.5 packages, which have free models', () => {
    const pkg = JSON.parse(scaffold('default').read('package.json'));
    expect(pkg.dependencies['@kernova/framework']).toBe('^2.8.1');
    expect(pkg.dependencies['@kernova/core']).toBe('^2.8.1');
  });
});

describe('the package manager the project is made with', () => {
  it('pnpm: approves the install scripts, so pnpm 11+ finishes the install', () => {
    const { directory, read } = scaffold('default', 'next', 'pnpm');
    expect(read('pnpm-workspace.yaml')).toContain('esbuild: true');
    expect(readdirSync(directory)).toContain('pnpm-workspace.yaml');
  });

  it('npm: installs from the lockfile without compiling better-sqlite3, which comes ready-made', () => {
    const allowScripts = (pm: 'npm' | 'pnpm') => JSON.parse(scaffold('default', 'next', pm).read('package.json')).allowScripts;
    expect(allowScripts('npm')).toEqual({ 'better-sqlite3': false, esbuild: true, sharp: true, 'unrs-resolver': true });
    expect(allowScripts('pnpm')).toBeUndefined();
  });

  it('npm: no pnpm settings; Expo: the mobile script and the app say the right commands', () => {
    expect(readdirSync(scaffold('default').directory)).not.toContain('pnpm-workspace.yaml');
    const { read } = scaffold('default', 'expo', 'pnpm');
    expect(JSON.parse(read('package.json')).scripts.mobile).toBe('cd mobile && pnpm start');
    expect(read('mobile/App.tsx')).toContain('Start them with: pnpm dev');
    expect(JSON.parse(scaffold('default', 'expo').read('package.json')).scripts.mobile).toBe('npm --prefix mobile start');
  });

  it('Yarn: ready-made better-sqlite3 binaries (Yarn 1 and 2+ would compile it), node_modules, its own lockfile', () => {
    const { directory, read } = scaffold('default', 'next', 'yarn');
    expect(read('.yarnrc')).toContain('ignore-scripts true');
    expect(read('.yarnrc.yml')).toBe('nodeLinker: node-modules\n');
    expect(readdirSync(directory)).toContain('yarn.lock');
    expect(JSON.parse(read('package.json')).dependenciesMeta).toEqual({ 'better-sqlite3': { built: false } });
    expect(JSON.parse(scaffold('default').read('package.json')).dependenciesMeta).toBeUndefined();
  });

  it('Next.js: the dev proxy waits 2 minutes for an answer', () => {
    expect(scaffold('default').read('next.config.ts')).toContain('experimental: { proxyTimeout: 120_000 }');
  });
});

