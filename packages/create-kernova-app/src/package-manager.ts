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
 * `allowScripts` in package.json for npm. better-sqlite3 ships ready-made binaries and says
 * `"gypfile": false`, but npm doesn't write that in the lockfile: installing from it (a teammate's
 * copy, CI, `npm ci`) compiled the package, which fails without a C++ compiler. npm 11.16 and later
 * read this; npm 12 runs only the scripts approved here. Earlier ones need `--ignore-scripts`.
 */
export function npmAllowScripts(): Record<string, boolean> {
  return Object.fromEntries(BUILT_DEPENDENCIES.map(name => [name, name !== 'better-sqlite3']));
}

/**
 * .yarnrc for Yarn 1: no install scripts. Yarn 1 ignores `"gypfile": false` and compiles
 * better-sqlite3 from source (node-gyp, which needs Visual Studio on Windows and a compiler
 * elsewhere), although it ships ready-made binaries for every platform; npm, pnpm, Bun and Yarn 2+
 * use those. The other packages work without their scripts (esbuild and sharp come as platform
 * packages). Yarn 2+ doesn't read this file.
 */
export function yarnrc(): string {
  return [
    '# Yarn 1 would compile better-sqlite3 from source (it ignores "gypfile": false); its ready-made binaries are used instead',
    'ignore-scripts true',
    '',
  ].join('\n');
}

/**
 * .yarnrc.yml for Yarn 2+: a node_modules folder (Plug'n'Play's default doesn't work with Next.js
 * and the CLI's tools). Yarn 1 doesn't read this file.
 */
export function yarnrcYml(): string {
  return 'nodeLinker: node-modules\n';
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
  // Yarn 2+ gives a shim without an extension (yarn, with yarn.cmd beside it), which Windows can't start
  const ownCmd = own && process.platform === 'win32' && !/\.(exe|[cm]?js)$/i.test(own) && existsSync(`${own}.cmd`) ? `${own}.cmd` : undefined;
  const [command, commandArgs, shell] = ownCmd
    ? [[`"${ownCmd}"`, ...args].join(' '), [], true]
    : own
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
