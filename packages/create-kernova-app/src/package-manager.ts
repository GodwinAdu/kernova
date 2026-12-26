/**
 * The package manager the project is made with: the one that ran create-kernova-app
 * (`pnpm create kernova-app`, `yarn create kernova-app`, `bun create kernova-app`, `npx …`), or
 * the one given with --pm. It installs the dependencies, and the commands printed and written into
 * the project (scripts, messages) are its own.
 */
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';

export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun';
export const PACKAGE_MANAGERS: readonly PackageManager[] = ['npm', 'pnpm', 'yarn', 'bun'];

/** From npm_config_user_agent ("pnpm/10.4.1 npm/? node/v24…"), which each of them sets */
export function detectPackageManager(env: NodeJS.ProcessEnv = process.env): PackageManager {
  const agent = env.npm_config_user_agent ?? '';
  return PACKAGE_MANAGERS.find(pm => agent.startsWith(`${pm}/`)) ?? 'npm';
}

/**
 * Running one of the project's scripts: `npm run dev`, `pnpm dev`, `yarn dev`, `bun dev`. Others
 * get `run` with every package manager: `pnpm deploy` and `bun build` are their own commands.
 */
export function runScript(pm: PackageManager, script: string): string {
  return pm !== 'npm' && SHORT_SCRIPTS.has(script) ? `${pm} ${script}` : `${pm} run ${script}`;
}
const SHORT_SCRIPTS = new Set(['dev', 'start', 'mobile']);

/** Running a script of the project in a subfolder (Expo's mobile/), from the project's top */
export function runScriptIn(pm: PackageManager, folder: string, script: string): string {
  return pm === 'npm' ? `npm --prefix ${folder} ${script}` : `cd ${folder} && ${runScript(pm, script)}`;
}

/** The install command, as shown */
export function installCommand(pm: PackageManager): string {
  return pm === 'yarn' ? 'yarn' : `${pm} install`;
}

/**
 * Dependencies whose install scripts must run: better-sqlite3 (the CLI's local store, a native
 * module), esbuild (tsx, which runs the agents), sharp (Next.js images), unrs-resolver. pnpm 10 and
 * later run none unless they are approved, and pnpm 11 and later stop the install
 * (ERR_PNPM_IGNORED_BUILDS), so `pnpm dev` then found nothing to run.
 */
export const BUILT_DEPENDENCIES = ['better-sqlite3', 'esbuild', 'sharp', 'unrs-resolver'];

/**
 * pnpm-workspace.yaml for a pnpm project: the approvals in both forms, `allowBuilds` (pnpm 11 and
 * later) and `onlyBuiltDependencies` (pnpm 10). It holds settings only; the project stays one package.
 */
export function pnpmWorkspaceYaml(): string {
  return [
    '# Packages whose install scripts pnpm may run (pnpm 10 and later run none it was not told about)',
    'allowBuilds:',
    ...BUILT_DEPENDENCIES.map(name => `  ${name}: true`),
    'onlyBuiltDependencies:',
    ...BUILT_DEPENDENCIES.map(name => `  - ${name}`),
    '',
  ].join('\n');
}

/**
 * Runs the install in `cwd`, output kept (shown when it fails) and each line given to `onLine`. When pnpm, Yarn or Bun started
 * create-kernova-app, npm_execpath is its own program: that one runs, so a package manager that
 * isn't on PATH (Corepack, `pnpm dlx`) still works.
 */
export function install(pm: PackageManager, cwd: string, extraArgs: string[] = [], env: NodeJS.ProcessEnv = process.env, onLine?: (line: string) => void): Promise<{ ok: boolean; output: string }> {
  const args = pm === 'yarn' ? [...extraArgs] : ['install', ...extraArgs];
  const execPath = env.npm_execpath;
  const own = execPath && existsSync(execPath) && detectPackageManager(env) === pm ? execPath : undefined;
  const [command, commandArgs, shell] = own
    ? /\.[cm]?js$/.test(own)
      ? [process.execPath, [own, ...args], false]
      : [own, args, false]
    // On Windows, npm, pnpm and yarn are .cmd files: a shell finds them (one command line, so no DEP0190)
    : [[pm, ...args].join(' '), [], true];
  return new Promise(resolve => {
    let output = '';
    const child = spawn(command as string, commandArgs as string[], { cwd, shell: shell as boolean, env, windowsHide: true });
    const take = (d: Buffer) => {
      const text = d.toString();
      output += text;
      // Each line as it comes (progress lines end in \r), for the installer's live log
      if (onLine) for (const line of text.split(/\r?\n|\r/)) if (line.trim()) onLine(line.trimEnd());
    };
    child.stdout?.on('data', take);
    child.stderr?.on('data', take);
    child.on('error', err => resolve({ ok: false, output: `${output}${err.message}` }));
    child.on('close', code => resolve({ ok: code === 0, output }));
  });
}
