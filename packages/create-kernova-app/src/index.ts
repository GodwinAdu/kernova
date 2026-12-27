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

import { resolve, relative, join } from 'node:path';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import * as p from '@clack/prompts';
import pc from 'picocolors';
import { banner } from './banner.js';
import { scaffoldProject, type ScaffoldOptions } from './scaffold.js';
import { KEY_PROVIDERS, checkKey, keyProblem, openInBrowser, setEnvKey, type KeyProvider } from './free-key.js';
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

const DOCS = 'https://docs-app.kernova.site';

const FRAMEWORKS: Array<{ value: Framework; label: string; hint: string }> = [
  { value: 'next', label: 'Next.js', hint: 'full-stack web app with a streaming chat UI' },
  { value: 'react', label: 'React + Vite', hint: 'single-page app, instant reloads' },
  { value: 'expo', label: 'Expo', hint: 'iOS and Android app, agents on your server' },
  { value: 'none', label: 'Agents only', hint: 'an HTTP API, no frontend' },
];

const TEMPLATES: Array<{ value: Template; label: string; hint: string }> = [
  { value: 'default', label: 'Assistant', hint: 'one agent with a tool, a skill and memory' },
  { value: 'multi-agent', label: 'Agent team', hint: 'specialists that hand work to each other' },
  { value: 'minimal', label: 'Minimal', hint: 'a single agent, nothing else' },
];

const PM_HINTS: Record<PackageManager, string> = {
  npm: 'comes with Node.js',
  pnpm: 'fast, saves disk space',
  yarn: 'classic or Berry',
  bun: 'all-in-one, very fast',
};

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

/** A folder name npm accepts as a package name too, for a folder that's new or empty */
function nameProblem(name: string | undefined): string | undefined {
  const value = (name ?? '').trim();
  if (!value) return 'Give the project a name';
  if (value.length > 214) return 'Keep it under 214 characters';
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(value)) return 'Lowercase letters, digits, dots, dashes and underscores, starting with a letter or digit';
  const dir = resolve(process.cwd(), value);
  if (existsSync(dir) && readdirSync(dir).length > 0) return `${value}/ already exists and isn't empty`;
  return undefined;
}

function header(): void {
  console.log('');
  console.log(banner());
  console.log('');
  p.intro(`${pc.bgCyan(pc.black(' create-kernova-app '))}${VERSION ? pc.dim(` v${VERSION}`) : ''}  ${pc.dim('AI agents, full stack. Free models built in.')}`);
}

function help(): void {
  console.log('');
  console.log(banner());
  console.log(`
  ${pc.bold('Usage')}
    npx create-kernova-app ${pc.dim('[name] [options]')}
    pnpm create kernova-app ${pc.dim('[name] [options]')}

  ${pc.bold('Frontend')}
    --next              Next.js ${pc.dim('(default)')}
    --react             React with Vite
    --expo              An Expo app (iOS and Android) with agents on your server
    --no-frontend       Agents only, an HTTP API

  ${pc.bold('Project')}
    -t, --template      default, multi-agent or minimal
    --pm <name>         npm, pnpm, yarn or bun ${pc.dim('(default: the one running this)')}
    --no-install        Don't install dependencies
    --no-git            Don't create a Git repository
    -y, --yes           No questions: the defaults for anything not given

  ${pc.dim(`Docs: ${DOCS}/framework/create-project/`)}
`);
}

/** Ends the run when a prompt is cancelled (Ctrl+C, Esc) */
interface FreeKey {
  provider: KeyProvider;
  key: string;
}

/**
 * A free key from Groq or Gemini, or none. Kernova has no keys to give out, so it opens the
 * provider's key page, takes the key the developer makes there, and checks it before saving it.
 */
async function askForFreeKey(): Promise<FreeKey | null> {
  const ids = Object.keys(KEY_PROVIDERS) as KeyProvider[];
  const inEnv = ids.filter(id => process.env[KEY_PROVIDERS[id].env]?.trim());
  const choice = answer(await p.select<string>({
    message: 'AI models: add a free key?',
    options: [
      ...inEnv.map(id => ({ value: `env:${id}`, label: `Use the ${KEY_PROVIDERS[id].env} you have set`, hint: KEY_PROVIDERS[id].name })),
      { value: 'groq', label: 'Get a free Groq key', hint: `recommended · ${KEY_PROVIDERS.groq.hint}` },
      { value: 'gemini', label: 'Get a free Gemini key', hint: KEY_PROVIDERS.gemini.hint },
      { value: 'skip', label: 'Skip for now', hint: 'keyless free models: slow, shared daily limits, not private' },
    ],
    initialValue: inEnv.length ? `env:${inEnv[0]}` : 'groq',
  }));
  if (choice === 'skip') return null;
  if (choice.startsWith('env:')) {
    const provider = choice.slice(4) as KeyProvider;
    return { provider, key: process.env[KEY_PROVIDERS[provider].env]!.trim() };
  }

  const provider = choice as KeyProvider;
  const info = KEY_PROVIDERS[provider];
  p.note([
    `${pc.dim('1.')} Sign in at ${pc.cyan(info.url)} ${pc.dim('(free, no card)')}`,
    `${pc.dim('2.')} Create an API key`,
    `${pc.dim('3.')} Paste it below ${pc.dim('· it goes in .env.local, which Git ignores')}`,
  ].join('\n'), `A free ${info.name} key`);
  if (await openInBrowser(info.url)) p.log.message(pc.dim(`Opened ${info.url} in your browser`));

  for (let tries = 0; tries < 3; tries++) {
    const key = (answer(await p.password({
      message: `Paste your ${info.name} API key ${pc.dim('(Enter to skip)')}`,
      mask: '•',
      validate: value => keyProblem(provider, value),
    })) ?? '').trim();
    if (!key) break;
    const s = p.spinner();
    s.start(`Checking the key with ${info.name}`);
    const result = await checkKey(provider, key);
    if (result === 'ok') {
      s.stop(`${info.name} accepted the key`);
      return { provider, key };
    }
    if (result === 'unreachable') {
      s.stop(pc.yellow(`Couldn't reach ${info.name} to check the key: saved as it is`));
      return { provider, key };
    }
    s.error(`${info.name} refused that key: copy it again, or press Enter to skip`);
  }
  p.log.warn(`No key added. Add one later in .env.local (${info.env}=…)`);
  return null;
}

function answer<T>(value: T): Exclude<T, symbol> {
  if (p.isCancel(value)) {
    p.cancel('Cancelled. Nothing was created.');
    process.exit(0);
  }
  return value as Exclude<T, symbol>;
}

function gitInit(dir: string): 'committed' | 'created' | 'missing' {
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir, stdio: 'ignore' });
  } catch {
    return 'missing';
  }
  try {
    execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-q', '-m', 'Initial commit from create-kernova-app'], { cwd: dir, stdio: 'ignore' });
    return 'committed';
  } catch {
    // No Git name or email set: the repository is there, without a first commit
    return 'created';
  }
}

/** Label and value rows, the labels padded to one width */
function rows(pairs: Array<[string, string]>): string {
  const width = Math.max(...pairs.map(([label]) => label.length));
  return pairs.map(([label, value]) => `${pc.dim(label.padEnd(width))}   ${value}`).join('\n');
}

function whatYouGet(framework: Framework, template: Template): string {
  const agents = template === 'multi-agent' ? 'support + researcher, as a team' : template === 'minimal' ? 'one agent' : 'an assistant that searches the web, free';
  const ui = { next: 'Next.js app with a chat page', react: 'React app with a chat page', expo: 'Expo app in mobile/', none: 'none, agents only' }[framework];
  return rows([
    ['agents/', agents],
    ['skills/', 'an Agent Skill your agents load when needed'],
    ['memory/', 'conversations kept in SQLite (Postgres with DATABASE_URL)'],
    ['frontend', ui],
  ]);
}

function nextSteps(name: string, framework: Framework, pm: PackageManager, installed: boolean): string {
  const step = (n: number, cmd: string, note = '') => `${pc.dim(`${n}`)}  ${pc.cyan(cmd)}${note ? `  ${pc.dim(note)}` : ''}`;
  const lines: string[] = [];
  let n = 1;
  lines.push(step(n++, `cd ${name}`));
  if (!installed) lines.push(step(n++, installCommand(pm)));
  if (framework === 'expo') {
    lines.push(step(n++, runScript(pm, 'dev'), 'agents, reachable on your Wi-Fi'));
    lines.push(step(n++, runScript(pm, 'mobile'), 'second terminal, scan with Expo Go'));
  } else {
    lines.push(step(n++, runScript(pm, 'dev'), framework === 'none' ? '→ http://localhost:4555' : '→ http://localhost:3000'));
  }
  return lines.join('\n');
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) return help();

  const flags = parseArgs(args);
  // No questions when told so, or when there's no one to answer them (CI, a pipe)
  const quiet = flags.yes === true || !process.stdin.isTTY;
  header();

  const name = flags.name?.trim() ?? (quiet
    ? 'my-kernova-app'
    : answer(await p.text({
        message: 'What is your project called?',
        placeholder: 'my-kernova-app',
        defaultValue: 'my-kernova-app',
        validate: v => nameProblem(v || 'my-kernova-app'),
      })).trim());
  const problem = nameProblem(name);
  if (problem) {
    p.cancel(problem);
    process.exit(1);
  }

  const framework = flags.framework ?? (quiet
    ? 'next'
    : answer(await p.select({ message: 'Which frontend?', options: FRAMEWORKS, initialValue: 'next' as Framework })));

  const template = flags.template ?? (quiet
    ? 'default'
    : answer(await p.select({ message: 'Start from', options: TEMPLATES, initialValue: 'default' as Template })));

  const detected = detectPackageManager();
  const pm = flags.pm ?? (quiet
    ? detected
    : answer(await p.select({
        message: 'Package manager',
        options: PACKAGE_MANAGERS.map(value => ({ value, label: value, hint: value === detected ? `${PM_HINTS[value]} · detected` : PM_HINTS[value] })),
        initialValue: detected,
      })));

  const doInstall = flags.install ?? (quiet ? true : answer(await p.confirm({ message: 'Install dependencies now?', initialValue: true })));
  const doGit = flags.git ?? (quiet ? true : answer(await p.confirm({ message: 'Create a Git repository?', initialValue: true })));
  const freeKey = quiet ? null : await askForFreeKey();

  const dir = resolve(process.cwd(), name);
  const where = `${relative(process.cwd(), dir) || '.'}/`;
  const frameworkLabel = FRAMEWORKS.find(f => f.value === framework)!.label;
  const templateLabel = TEMPLATES.find(t => t.value === template)!.label;

  // The choices, once more, before anything is written
  if (!quiet) {
    p.note(rows([
      ['Project', pc.bold(name)],
      ['Folder', pc.cyan(where)],
      ['Frontend', frameworkLabel],
      ['Start from', templateLabel],
      ['Package manager', pm],
      ['Install', doInstall ? 'yes' : 'no'],
      ['Git', doGit ? 'yes' : 'no'],
      ['AI models', freeKey
        ? `free · ${KEY_PROVIDERS[freeKey.provider].name} ${pc.dim(`(${KEY_PROVIDERS[freeKey.provider].env} in .env.local)`)}`
        : `free · keyless ${pc.dim('(add a key later: npx kernova models free)')}`],
    ]), 'Review');
    if (!answer(await p.confirm({ message: 'Create the project?', initialValue: true }))) {
      p.cancel('Cancelled. Nothing was created.');
      process.exit(0);
    }
  }

  const s = p.spinner();
  s.start('Writing the project files');
  scaffoldProject({ name, directory: dir, template, framework, packageManager: pm });
  if (freeKey) {
    const envPath = join(dir, '.env.local');
    writeFileSync(envPath, setEnvKey(readFileSync(envPath, 'utf8'), KEY_PROVIDERS[freeKey.provider].env, freeKey.key));
  }
  s.stop(`Project files written to ${pc.cyan(where)} ${pc.dim(`· ${frameworkLabel} · ${templateLabel}`)}`);
  p.log.message(whatYouGet(framework, template));

  let installed = false;
  let installFailed = false;
  if (doInstall) {
    const started = Date.now();
    const log = p.taskLog({ title: `Installing dependencies with ${pm}`, limit: 6 });
    const onLine = (line: string) => log.message(pc.dim(line.slice(0, (process.stdout.columns ?? 100) - 8)));
    let result = await install(pm, dir, [], process.env, onLine);
    if (result.ok && framework === 'expo') {
      log.message(pc.dim('The mobile app…'));
      // mobile/ is a project of its own, not part of a pnpm workspace
      result = await install(pm, resolve(dir, 'mobile'), pm === 'pnpm' ? ['--ignore-workspace'] : [], process.env, onLine);
    }
    const secs = Math.round((Date.now() - started) / 1000);
    if (result.ok) {
      installed = true;
      log.success(`Dependencies installed with ${pm} ${pc.dim(`in ${secs}s`)}`);
    } else {
      installFailed = true;
      log.error(`${installCommand(pm)} failed ${pc.dim(`after ${secs}s`)}`, { showLog: true });
      p.log.warn(`Fix the problem above, then run ${pc.cyan(installCommand(pm))} in ${where}${framework === 'expo' ? ' and in mobile/' : ''}.`);
    }
  }

  if (doGit) {
    const git = gitInit(dir);
    if (git === 'committed') p.log.success(`Git repository created ${pc.dim('with a first commit')}`);
    else if (git === 'created') p.log.success(`Git repository created ${pc.dim('(set your Git name and email to commit)')}`);
    else p.log.warn('Git not found: no repository created');
  }

  const title = installFailed ? ` ${pc.yellow('▲')} ${pc.bold(name)} was created ` : ` ${pc.green('✔')} ${pc.bold(name)} is ready `;
  p.box(nextSteps(name, framework, pm, installed), title, { width: 'auto', contentPadding: 2, rounded: true, formatBorder: installFailed ? pc.yellow : pc.cyan });

  const tips = [
    freeKey
      ? `${pc.cyan('◆')} ${pc.dim(`Your agents answer with ${KEY_PROVIDERS[freeKey.provider].name}'s free models; see them all with`)} ${pc.cyan('npx kernova models free')}`
      : `${pc.cyan('◆')} ${pc.dim('Keyless free models answer while you develop (slow, limited); add a free key with')} ${pc.cyan('npx kernova models free')}`,
    `${pc.cyan('◆')} ${pc.dim('Ship it with')} ${pc.cyan(runScript(pm, 'deploy'))}`,
  ];
  if (framework === 'expo') tips.push(`${pc.yellow('◆')} ${pc.dim('The app signs in with a development token: use your own sign-in before you ship')}`);
  p.log.message(tips.join('\n'));
  p.outro(`${pc.dim('Docs')} ${pc.underline(pc.cyan(DOCS))}   ${pc.dim('Happy building!')}`);
}

main().catch((err: Error) => {
  p.cancel(`Error: ${err.message}`);
  process.exit(1);
});
