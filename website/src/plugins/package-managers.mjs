/**
 * Package-manager variants for the docs.
 *
 * The docs write commands for npm. At build time this remark plugin finds shell code blocks whose
 * npm and npx commands it can translate, and gives each one pnpm, Yarn and Bun versions. The page
 * shows the reader's choice (the menu in the header, or the tabs above each block), and the choice
 * is remembered across pages.
 *
 * A block is left as it is when it uses an npm command with no clear equivalent (`npm publish`,
 * `npm config`, a flag we don't translate), when it already names another package manager, or
 * when its meta has `npm-only`.
 */

/** The package managers, in the order the tabs show them */
export const PACKAGE_MANAGERS = ['npm', 'pnpm', 'yarn', 'bun'];

/** Shell languages whose blocks are checked */
const SHELL_LANGS = new Set(['bash', 'sh', 'shell', 'zsh', 'console', 'terminal', 'powershell', 'ps1', 'cmd']);

/**
 * Commands run with npx that are a bin of an installed package (or one whose bin name isn't its
 * package name), so they're run from the project: `pnpm exec`, `yarn <bin>`. Anything else is
 * fetched and run once: `pnpm dlx`, `yarn dlx`. Bun's `bunx` does both.
 */
const LOCAL_BINS = new Set([
  'kernova', 'tsc', 'expo', 'vitest', 'next', 'astro', 'prisma', 'turbo', 'eslint', 'prettier', 'vite', 'jest',
]);

/** Thrown inside the translation when a command has no clear equivalent */
class Untranslatable extends Error {}

const fail = () => {
  throw new Untranslatable();
};

/** Splits args into flags and other words, checking each flag against what we can translate */
function splitArgs(args, allowedFlags) {
  const flags = [];
  const words = [];
  for (const arg of args) {
    if (arg.startsWith('-')) {
      if (!allowedFlags.has(arg)) fail();
      flags.push(arg);
    } else words.push(arg);
  }
  return { flags, words };
}

const INSTALL_FLAGS = new Set(['-D', '--save-dev', '-g', '--global', '-E', '--save-exact']);

function install(pm, args) {
  const { flags, words } = splitArgs(args, INSTALL_FLAGS);
  const dev = flags.some(f => f === '-D' || f === '--save-dev');
  const global = flags.some(f => f === '-g' || f === '--global');
  const exact = flags.some(f => f === '-E' || f === '--save-exact');

  if (words.length === 0) {
    if (flags.length) fail();
    return pm === 'yarn' ? 'yarn install' : `${pm} install`;
  }

  const opts = [dev && '-D', exact && (pm === 'bun' ? '--exact' : '-E')].filter(Boolean);
  if (global) {
    if (dev) fail();
    if (pm === 'yarn') return ['yarn global add', ...opts, ...words].join(' ');
    return [`${pm} add -g`, ...opts, ...words].join(' ');
  }
  return [`${pm} add`, ...opts, ...words].join(' ');
}

function uninstall(pm, args) {
  const { flags, words } = splitArgs(args, new Set(['-g', '--global', '-D', '--save-dev']));
  if (words.length === 0) fail();
  const global = flags.some(f => f === '-g' || f === '--global');
  if (global) return pm === 'yarn' ? `yarn global remove ${words.join(' ')}` : `${pm} remove -g ${words.join(' ')}`;
  return `${pm} remove ${words.join(' ')}`;
}

/** `npm run <script> [-- args]`: the others pass args straight to the script, without `--` */
function runScript(pm, args) {
  if (args.length === 0 || args[0].startsWith('-')) fail();
  const [script, ...rest] = args;
  // Flags before `--` are npm's own (`--workspace`, `--if-present`), with no clear equivalent
  const dashes = rest.indexOf('--');
  const before = dashes === -1 ? rest : rest.slice(0, dashes);
  if (before.some(a => a.startsWith('-'))) fail();
  const extra = dashes === -1 ? rest : [...before, ...rest.slice(dashes + 1)];
  return [`${pm} run`, script, ...extra].join(' ');
}

/** `npm create x [args] [-- flags]` and `npx create-x [args]` */
function create(pm, pkg, args) {
  const rest = args.filter(a => a !== '--');
  return [`${pm} create`, pkg, ...rest].join(' ');
}

/** `npx [-y] <bin> [args]` */
function npx(pm, args) {
  let i = 0;
  while (args[i] === '-y' || args[i] === '--yes') i++;
  const [command, ...rest] = args.slice(i);
  if (!command || command.startsWith('-')) fail();

  const createMatch = command.match(/^create-([^@\s]+)(@.+)?$/);
  if (createMatch) return create(pm, `${createMatch[1]}${createMatch[2] ?? ''}`, rest);

  const bin = command.replace(/@.*$/, '');
  const local = LOCAL_BINS.has(bin);
  if (pm === 'bun') return ['bunx', command, ...rest].join(' ');
  if (pm === 'pnpm') return [local ? 'pnpm exec' : 'pnpm dlx', command, ...rest].join(' ');
  return [local ? 'yarn' : 'yarn dlx', command, ...rest].join(' ');
}

/** One npm or npx command, as words, for one package manager */
function translate(pm, tool, args) {
  if (tool === 'npx') return npx(pm, args);
  const [sub, ...rest] = args;
  switch (sub) {
    case 'install':
    case 'i':
    case 'add':
      return install(pm, rest);
    case 'uninstall':
    case 'remove':
    case 'rm':
    case 'un':
      return uninstall(pm, rest);
    case 'run':
    case 'run-script':
      return runScript(pm, rest);
    case 'test':
    case 't':
    case 'start':
      if (rest.length) fail();
      // `bun test` is Bun's own test runner, not the script
      return pm === 'bun' ? `bun run ${sub === 't' ? 'test' : sub}` : `${pm} ${sub === 't' ? 'test' : sub}`;
    case 'ci':
      if (rest.length) fail();
      return `${pm} install --frozen-lockfile`;
    case 'create':
      if (!rest[0] || rest[0].startsWith('-')) fail();
      return create(pm, rest[0], rest.slice(1));
    case 'init': {
      // `npm init <initializer>` is `npm create`
      if (rest[0] && !rest[0].startsWith('-')) return create(pm, rest[0], rest.slice(1));
      const { flags } = splitArgs(rest, new Set(['-y', '--yes']));
      if (pm === 'pnpm') return 'pnpm init';
      return flags.length ? `${pm} init -y` : `${pm} init`;
    }
    case 'exec':
      return npx(pm, rest[0] === '--' ? rest.slice(1) : rest);
    default:
      return fail();
  }
}

/** An npm or npx command in a line: the tool, then its words up to a shell separator or comment */
const COMMAND = /(^|[\s;(&|]|\$\(\s*)(npm|npx)(?=\s|$)((?:[ \t]+(?![;&|#)])[^\s;&|#)]+)*)/g;

/** The line for one package manager, or undefined if it can't be translated */
function translateLine(line, pm) {
  return line.replace(COMMAND, (_match, before, tool, argText) => {
    const args = argText.trim().split(/\s+/).filter(Boolean);
    return `${before}${translate(pm, tool, args)}`;
  });
}

/** Another package manager as a command, so the block already covers it */
const OTHER_PM = /(^|[\s;&|(])(pnpm|yarn|bun|bunx)\s/m;

/**
 * Translates a block of shell commands to every package manager. Returns undefined when the
 * block has no npm command or can't be translated whole.
 * @returns {Record<string, string> | undefined}
 */
export function packageManagerVariants(code) {
  if (OTHER_PM.test(code)) return undefined;
  const lines = code.split('\n');
  // Only lines that run a command; comments are kept as they are
  const isCommand = line => !/^\s*#/.test(line) && new RegExp(COMMAND.source).test(line);
  if (!lines.some(isCommand)) return undefined;

  const variants = { npm: code };
  try {
    for (const pm of PACKAGE_MANAGERS.slice(1)) {
      variants[pm] = lines.map(line => (isCommand(line) ? translateLine(line, pm) : line)).join('\n');
    }
  } catch (err) {
    if (err instanceof Untranslatable) return undefined;
    throw err;
  }
  return variants;
}

/** An mdast node that becomes a hast element */
const element = (tagName, properties, children) => ({
  type: 'pmElement',
  data: { hName: tagName, hProperties: properties },
  children,
});

/** Remark plugin: replaces each translatable npm block with a group of variants */
export function remarkPackageManagers() {
  return tree => {
    const visit = parent => {
      if (!parent.children) return;
      parent.children = parent.children.map(node => {
        if (node.type !== 'code') {
          visit(node);
          return node;
        }
        if (!SHELL_LANGS.has(node.lang ?? '')) return node;
        if (/\bnpm-only\b/.test(node.meta ?? '')) {
          node.meta = node.meta.replace(/\s*\bnpm-only\b\s*/, ' ').trim() || null;
          return node;
        }
        const variants = packageManagerVariants(node.value);
        if (!variants) return node;

        const tabs = element(
          'div',
          { className: ['pm-tabs'], role: 'group', ariaLabel: 'Package manager' },
          PACKAGE_MANAGERS.map(pm =>
            element('button', { type: 'button', className: ['pm-tab'], dataPmChoice: pm }, [{ type: 'text', value: pm }]),
          ),
        );
        const blocks = PACKAGE_MANAGERS.map(pm =>
          element(
            'div',
            // Search indexes the npm version only, so results don't repeat
            { className: ['pm-variant'], dataPm: pm, ...(pm !== 'npm' && { dataPagefindIgnore: '' }) },
            [{ ...node, value: variants[pm] }],
          ),
        );
        return element('div', { className: ['pm-group'] }, [tabs, ...blocks]);
      });
    };
    visit(tree);
  };
}
