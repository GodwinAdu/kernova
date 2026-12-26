#!/usr/bin/env node
/**
 * create-kernova-app
 *
 * Scaffolds a new full-stack Kernova AI agent project, with the package manager that started it.
 *
 * Usage:
 *   npx create-kernova-app
 *   pnpm create kernova-app my-app
 *   npx create-kernova-app my-app --template multi-agent --react --yes
 */

import { resolve, relative } from 'node:path';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import * as p from '@clack/prompts';
import pc from 'picocolors';
import { scaffoldProject, type ScaffoldOptions } from './scaffold.js';
import { detectPackageManager, install, installCommand, runScript, PACKAGE_MANAGERS, type PackageManager } from './package-manager.js';

type Template = ScaffoldOptions['template'];
type Framework = ScaffoldOptions['framework'];

interface CliOptions {
  name?: string;
  template?: Template;
  framework?: Framework;
  pm?: PackageManager;
  install?: boolean;
  git?: boolean;
  yes?: boolean;
}

const VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version as string;
  } catch {
    return '';
  }
})();

const FRAMEWORKS: Array<{ value: Framework; label: string; hint: string }> = [
  { value: 'next', label: 'Next.js', hint: 'full-stack web app with a chat UI · recommended' },
  { value: 'react', label: 'React (Vite)', hint: 'single-page app, fast builds' },
  { value: 'expo', label: 'Expo', hint: 'iOS and Android app, agents on a Kernova server' },
  { value: 'none', label: 'Agents only', hint: 'an API, no frontend' },
];

const TEMPLATES: Array<{ value: Template; label: string; hint: string }> = [
  { value: 'default', label: 'Assistant', hint: 'one agent with tools, a skill and memory' },
  { value: 'multi-agent', label: 'Team', hint: 'specialist agents that hand work to each other' },
  { value: 'minimal', label: 'Minimal', hint: 'just an agent' },
];

function parseArgs(args: string[]): CliOptions {
  const options: CliOptions = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--template' || arg === '-t') {
      const val = args[++i];
      if (val === 'minimal' || val === 'multi-agent' || val === 'default') options.template = val;
      else if (val === 'expo') {
        // `--template expo`: the default agent with an Expo mobile app
        options.template = 'default';
        options.framework = 'expo';
      }
    } else if (arg === '--pm' || arg === '--package-manager') {
      const val = args[++i] as PackageManager;
      if (PACKAGE_MANAGERS.includes(val)) options.pm = val;
    } else if (arg.startsWith('--use-')) {
      const val = arg.slice('--use-'.length) as PackageManager;
      if (PACKAGE_MANAGERS.includes(val)) options.pm = val;
    } else if (arg === '--no-frontend') options.framework = 'none';
    else if (arg === '--react') options.framework = 'react';
    else if (arg === '--expo') options.framework = 'expo';
    else if (arg === '--next') options.framework = 'next';
    else if (arg === '--no-install') options.install = false;
    else if (arg === '--no-git') options.git = false;
    else if (arg === '--yes' || arg === '-y') options.yes = true;
    else if (!arg.startsWith('-') && !options.name) options.name = arg;
  }
  return options;
}

/** A folder name npm accepts as a package name too */
function nameProblem(name: string | undefined): string | undefined {
  const value = (name ?? '').trim();
  if (!value) return 'Give the project a name';
  if (value.length > 214) return 'Keep it under 214 characters';
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(value)) return 'Use lowercase letters, digits, dots, dashes and underscores, starting with a letter or digit';
  const dir = resolve(process.cwd(), value);
  if (existsSync(dir) && readdirSync(dir).length > 0) return `${value}/ already exists and isn't empty`;
  return undefined;
}

function banner(): void {
  const mark = pc.bold(pc.cyan('◆'));
  const title = `${pc.bold('Kernova')}${VERSION ? pc.dim(`  create-kernova-app v${VERSION}`) : ''}`;
  console.log('');
  p.intro(`${mark} ${title}`);
  p.log.message(pc.dim('Full-stack AI agents. Free models included, no API key needed to start.'));
}

function help(): void {
  console.log(`
  ${pc.bold(pc.cyan('◆ create-kernova-app'))}${VERSION ? pc.dim(` v${VERSION}`) : ''}

  ${pc.bold('Usage')}
    npx create-kernova-app ${pc.dim('[name] [options]')}
    pnpm create kernova-app ${pc.dim('[name] [options]')}

  ${pc.bold('Options')}
    --next              Next.js ${pc.dim('(default)')}
    --react             React with Vite
    --expo              An Expo app (iOS and Android) with agents on a Kernova server
    --no-frontend       Agents only, no UI
    -t, --template      default, multi-agent or minimal
    --pm <name>         npm, pnpm, yarn or bun ${pc.dim('(default: the one running this)')}
    --no-install        Don't install dependencies
    --no-git            Don't create a Git repository
    -y, --yes           Use the defaults for anything not given
`);
}

/** Ends the run when a prompt is cancelled (Ctrl+C, Esc) */
function answer<T>(value: T): Exclude<T, symbol> {
  if (p.isCancel(value)) {
    p.cancel('Cancelled: nothing was created.');
    process.exit(0);
  }
  return value as Exclude<T, symbol>;
}

function gitInit(dir: string): boolean {
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
    try {
      execFileSync('git', ['commit', '-q', '-m', 'Initial commit from create-kernova-app'], { cwd: dir, stdio: 'ignore' });
    } catch {
      // No Git name or email set: the repository is there, without a first commit
    }
    return true;
  } catch {
    return false;
  }
}

function nextSteps(name: string, framework: Framework, pm: PackageManager, installed: boolean): string {
  const step = (cmd: string, note = '') => `${pc.cyan(cmd)}${note ? `  ${pc.dim(note)}` : ''}`;
  const lines = [step(`cd ${name}`)];
  if (!installed) lines.push(step(installCommand(pm)));
  if (framework === 'expo') {
    lines.push(step(runScript(pm, 'dev'), 'the agents, reachable from your phone on this Wi-Fi'));
    lines.push(step(runScript(pm, 'mobile'), 'in a second terminal: scan the QR code with Expo Go'));
  } else {
    lines.push(step(runScript(pm, 'dev'), framework === 'none' ? 'agents at http://localhost:4555' : 'open http://localhost:3000'));
  }
  return lines.join('\n');
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) return help();

  const flags = parseArgs(args);
  // No questions when told so, or when there's no one to answer them (CI, a pipe)
  const quiet = flags.yes === true || !process.stdin.isTTY;
  banner();

  const name = flags.name?.trim() ?? (quiet
    ? 'my-kernova-app'
    : answer(await p.text({ message: 'Project name', placeholder: 'my-kernova-app', defaultValue: 'my-kernova-app', validate: v => nameProblem(v || 'my-kernova-app') })).trim());
  const problem = nameProblem(name);
  if (problem) {
    p.cancel(problem);
    process.exit(1);
  }

  const framework = flags.framework ?? (quiet
    ? 'next'
    : answer(await p.select({ message: 'Frontend', options: FRAMEWORKS, initialValue: 'next' as Framework })));

  const template = flags.template ?? (quiet
    ? 'default'
    : answer(await p.select({ message: 'Starting point', options: TEMPLATES, initialValue: 'default' as Template })));

  const pm = flags.pm ?? detectPackageManager();
  const doInstall = flags.install ?? (quiet ? true : answer(await p.confirm({ message: `Install dependencies with ${pm}?`, initialValue: true })));
  const doGit = flags.git ?? true;

  const dir = resolve(process.cwd(), name);
  const where = relative(process.cwd(), dir) || '.';

  const s = p.spinner();
  s.start('Creating the project');
  scaffoldProject({ name, directory: dir, template, framework, packageManager: pm });
  s.stop(`Created ${pc.cyan(where + '/')} ${pc.dim(`· ${FRAMEWORKS.find(f => f.value === framework)!.label} · ${TEMPLATES.find(t => t.value === template)!.label}`)}`);

  let installed = false;
  if (doInstall) {
    const started = Date.now();
    s.start(`Installing dependencies with ${pm}`);
    const timer = setInterval(() => s.message(`Installing dependencies with ${pm} ${pc.dim(`${Math.round((Date.now() - started) / 1000)}s`)}`), 1000);
    let result = await install(pm, dir);
    if (result.ok && framework === 'expo') {
      s.message('Installing the mobile app');
      // mobile/ is a project of its own, not part of a pnpm workspace
      result = await install(pm, resolve(dir, 'mobile'), pm === 'pnpm' ? ['--ignore-workspace'] : []);
    }
    clearInterval(timer);
    const secs = Math.round((Date.now() - started) / 1000);
    if (result.ok) {
      installed = true;
      s.stop(`Dependencies installed ${pc.dim(`in ${secs}s`)}`);
    } else {
      s.error(`${installCommand(pm)} failed ${pc.dim(`after ${secs}s`)}`);
      const tail = result.output.trim().split(/\r?\n/).slice(-15).join('\n');
      if (tail) p.log.error(pc.dim(tail));
      p.log.warn(`Run ${pc.cyan(installCommand(pm))} in ${where}/${framework === 'expo' ? ' and in mobile/' : ''} once the problem is fixed.`);
    }
  }

  if (doGit) {
    if (gitInit(dir)) p.log.success('Git repository created');
    else p.log.warn('Git not found: no repository created');
  }

  p.note(nextSteps(name, framework, pm, installed), 'Next steps');
  const tips = [
    `${pc.dim('Free models answer while you develop. For better ones, add a free key to .env.local')}`,
    `${pc.dim('(')}${pc.cyan('npx kernova models free')}${pc.dim(' lists them). Deploy with ')}${pc.cyan(runScript(pm, 'deploy'))}${pc.dim('.')}`,
  ];
  if (framework === 'expo') tips.push(pc.dim('The app signs in with a development token: replace it with your own sign-in before you ship.'));
  p.log.message(tips.join('\n'));
  p.outro(`${pc.green('Ready.')} Docs: ${pc.underline(pc.cyan('https://docs-app.kernova.site'))}`);
}

main().catch((err: Error) => {
  p.cancel(`Error: ${err.message}`);
  process.exit(1);
});
