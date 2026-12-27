/**
 * The coding tools `kernova free connect` can point at the local free models, and how.
 *
 * Every change is written down in ~/.kernova/free/connections.json: which file, which setting,
 * and what the setting was before. `kernova free disconnect` puts each one back, and leaves a
 * setting alone if someone has changed it since. A file that existed is also copied to
 * ~/.kernova/free/backups/ before the first change.
 *
 * Everything here takes the home folder and environment as arguments, so tests run against
 * a temporary folder and never touch real settings.
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, delimiter, dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

export const FREE_MODEL_NAMES = ['free', 'free:fast', 'free:tools', 'free:vision'] as const;
export const DEFAULT_FREE_PORT = 4141;
const START = '# kernova free: start';
const END = '# kernova free: end';

export interface ToolContext {
  home: string;
  env: NodeJS.ProcessEnv;
  /** The local server, e.g. http://127.0.0.1:4141 */
  base: string;
  /** What tools send as their key; the local server accepts any unless it was started with --token */
  token: string;
}

export interface JsonKeyChange { path: string[]; had: boolean; old?: unknown; value: unknown }
export interface LineKeyChange { key: string; had: boolean; oldLine?: string; line: string }

export type Change =
  | { kind: 'json'; file: string; created: boolean; keys: JsonKeyChange[] }
  | { kind: 'lines'; file: string; created: boolean; keys: LineKeyChange[] }
  | { kind: 'block'; file: string; created: boolean };

export interface Connection { tool: string; base: string; at: string; backups: string[]; changes: Change[] }
export interface Ledger { version: 1; connections: Record<string, Connection> }

export interface FreeTool {
  id: string;
  name: string;
  aliases: string[];
  /** The files `connect` changes */
  files(ctx: ToolContext): string[];
  /** Whether the tool looks installed: its settings folder or its command */
  installed(ctx: ToolContext): boolean;
  /** Make the changes; each returns what was there before */
  connect(ctx: ToolContext): Change[];
  /** For `kernova free run`: the command and the environment that points it at Kernova for one session */
  run?: { command: string; args(ctx: ToolContext): string[]; env(ctx: ToolContext): Record<string, string> };
  /** One line on what happens next, shown after connecting */
  next: string;
}

// ── Finding things ─────────────────────────────────────────────────────

/** The path of a command on PATH, or undefined */
export function onPath(command: string, env: NodeJS.ProcessEnv): string | undefined {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', '.ps1', ''] : [''];
  for (const dir of (env.PATH ?? env.Path ?? '').split(delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = join(dir, command + ext);
      try {
        if (statSync(candidate).isFile()) return candidate;
      } catch {
        // not here
      }
    }
  }
  return undefined;
}

const v1 = (ctx: ToolContext) => `${ctx.base}/v1`;
const claudeDir = (ctx: ToolContext) => ctx.env.CLAUDE_CONFIG_DIR?.trim() || join(ctx.home, '.claude');
const opencodeDir = (ctx: ToolContext) => join(ctx.env.XDG_CONFIG_HOME?.trim() || join(ctx.home, '.config'), 'opencode');
const codexDir = (ctx: ToolContext) => ctx.env.CODEX_HOME?.trim() || join(ctx.home, '.codex');
const clineDir = (ctx: ToolContext) => ctx.env.CLINE_DIR?.trim() || join(ctx.home, '.cline');

const opencodeProvider = (ctx: ToolContext) => ({
  npm: '@ai-sdk/openai-compatible',
  name: 'Kernova free',
  options: { baseURL: v1(ctx), apiKey: ctx.token },
  models: Object.fromEntries(FREE_MODEL_NAMES.map(name => [name, { name: `Kernova ${name}` }])),
});

// ── The tools ──────────────────────────────────────────────────────────

export const FREE_TOOLS: FreeTool[] = [
  {
    id: 'claude',
    name: 'Claude Code',
    aliases: ['claude-code', 'claudecode'],
    files: ctx => [join(claudeDir(ctx), 'settings.json')],
    installed: ctx => existsSync(claudeDir(ctx)) || !!onPath('claude', ctx.env),
    connect: ctx => [
      setJson(join(claudeDir(ctx), 'settings.json'), [
        [['env', 'ANTHROPIC_BASE_URL'], ctx.base],
        [['env', 'ANTHROPIC_AUTH_TOKEN'], ctx.token],
      ]),
    ],
    run: {
      command: 'claude',
      args: () => [],
      env: ctx => ({ ANTHROPIC_BASE_URL: ctx.base, ANTHROPIC_AUTH_TOKEN: ctx.token }),
    },
    next: 'Start claude as usual. Every model name it asks for is answered by the free chain.',
  },
  {
    id: 'codex',
    name: 'Codex',
    aliases: ['codex-cli', 'openai-codex'],
    files: ctx => [join(codexDir(ctx), 'config.toml')],
    installed: ctx => existsSync(codexDir(ctx)) || !!onPath('codex', ctx.env),
    connect: ctx => {
      const file = join(codexDir(ctx), 'config.toml');
      // Checked before anything is written: TOML doesn't allow the same table twice
      if (readLines(file).some(l => /^\s*\[\s*model_providers\s*\.\s*["']?kernova["']?\s*\]/.test(l))) {
        throw new Error(`${file} already has its own [model_providers.kernova]: remove it, then connect again`);
      }
      return [
        setTomlKeys(file, [['model', 'free'], ['model_provider', 'kernova']]),
        appendBlock(file, [
          '[model_providers.kernova]',
          'name = "Kernova free"',
          `base_url = ${JSON.stringify(v1(ctx))}`,
          'wire_api = "responses"',
          `experimental_bearer_token = ${JSON.stringify(ctx.token)}`,
        ]),
      ];
    },
    run: {
      command: 'codex',
      args: ctx => [
        ['model', 'free'],
        ['model_provider', 'kernova'],
        ['model_providers.kernova.name', 'Kernova'],
        ['model_providers.kernova.base_url', v1(ctx)],
        ['model_providers.kernova.wire_api', 'responses'],
        ['model_providers.kernova.experimental_bearer_token', ctx.token],
      ].flatMap(([key, value]) => ['-c', `${key}=${value}`]),
      env: () => ({}),
    },
    next: 'Start codex as usual. It warns that it has no details for the model "free": that is expected.',
  },
  {
    id: 'continue',
    name: 'Continue',
    aliases: ['continue-dev', 'cn'],
    files: ctx => [join(ctx.home, '.continue', 'config.yaml')],
    installed: ctx => existsSync(join(ctx.home, '.continue')) || !!onPath('cn', ctx.env),
    connect: ctx => {
      const dir = join(ctx.home, '.continue');
      if (!existsSync(join(dir, 'config.yaml')) && existsSync(join(dir, 'config.json'))) {
        throw new Error('Continue still uses the old config.json: open Continue once to move it to config.yaml, then connect again');
      }
      const item = [
        '- name: Kernova free',
        '  provider: openai',
        '  model: free',
        `  apiBase: ${JSON.stringify(v1(ctx))}`,
        `  apiKey: ${JSON.stringify(ctx.token)}`,
        '  capabilities:',
        '    - tool_use',
      ];
      return [addYamlListItem(join(dir, 'config.yaml'), 'models', item)];
    },
    next: 'Pick "Kernova free" in Continue\'s model menu.',
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    aliases: ['open-code'],
    files: ctx => [join(opencodeDir(ctx), 'opencode.json')],
    installed: ctx => existsSync(opencodeDir(ctx)) || !!onPath('opencode', ctx.env),
    connect: ctx => [
      setJson(join(opencodeDir(ctx), 'opencode.json'), [
        [['provider', 'kernova'], opencodeProvider(ctx)],
        [['model'], 'kernova/free'],
      ]),
    ],
    run: {
      command: 'opencode',
      args: () => [],
      env: ctx => ({ OPENCODE_CONFIG_CONTENT: JSON.stringify({ provider: { kernova: opencodeProvider(ctx) }, model: 'kernova/free' }) }),
    },
    next: 'Start opencode: kernova/free is the default model (/models lists free:fast, free:tools, free:vision).',
  },
  {
    id: 'aider',
    name: 'Aider',
    aliases: [],
    files: ctx => [join(ctx.home, '.aider.conf.yml')],
    installed: ctx => existsSync(join(ctx.home, '.aider.conf.yml')) || !!onPath('aider', ctx.env),
    connect: ctx => [
      setYamlKeys(join(ctx.home, '.aider.conf.yml'), [
        ['openai-api-base', v1(ctx)],
        ['openai-api-key', ctx.token],
        ['model', 'openai/free'],
      ]),
    ],
    run: {
      command: 'aider',
      args: () => ['--model', 'openai/free'],
      env: ctx => ({ OPENAI_API_BASE: v1(ctx), OPENAI_API_KEY: ctx.token }),
    },
    next: 'Start aider as usual.',
  },
  {
    id: 'cline',
    name: 'Cline CLI',
    aliases: ['cline-cli'],
    files: ctx => [join(clineDir(ctx), 'data', 'settings', 'providers.json')],
    installed: ctx => existsSync(clineDir(ctx)) || !!onPath('cline', ctx.env),
    connect: ctx => {
      const file = join(clineDir(ctx), 'data', 'settings', 'providers.json');
      const current = readJson(file);
      return [
        setJson(file, [
          ...(current.version === undefined ? [[['version'], 1] as [string[], unknown]] : []),
          [['providers', 'kernova'], {
            settings: {
              provider: 'kernova',
              protocol: 'openai-chat',
              client: 'openai-compatible',
              model: 'free',
              baseUrl: v1(ctx),
              apiKey: ctx.token,
              capabilities: ['streaming', 'tools'],
            },
            updatedAt: '2026-12-27T00:00:00.000Z',
            tokenSource: 'manual',
          }],
          [['lastUsedProvider'], 'kernova'],
        ]),
      ];
    },
    next: 'Start cline: the "kernova" provider is selected.',
  },
];

/** A tool by id or alias, any case */
export function findTool(name: string): FreeTool | undefined {
  const wanted = name.trim().toLowerCase();
  return FREE_TOOLS.find(t => t.id === wanted || t.aliases.includes(wanted) || t.name.toLowerCase() === wanted);
}

// ── JSON settings ──────────────────────────────────────────────────────

function readJson(file: string): Record<string, unknown> {
  if (!existsSync(file)) return {};
  const text = readFileSync(file, 'utf-8');
  if (!text.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${file} isn't plain JSON (comments?), so it was left as it is: add the settings by hand (see the guide)`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${file} doesn't hold a JSON object; left as it is`);
  return parsed as Record<string, unknown>;
}

function writeJson(file: string, value: Record<string, unknown>): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
}

function getPath(obj: Record<string, unknown>, path: string[]): { had: boolean; value?: unknown } {
  let node: unknown = obj;
  for (const key of path) {
    if (!node || typeof node !== 'object' || Array.isArray(node) || !(key in (node as object))) return { had: false };
    node = (node as Record<string, unknown>)[key];
  }
  return { had: true, value: node };
}

function setPath(obj: Record<string, unknown>, path: string[], value: unknown): void {
  let node = obj;
  for (const key of path.slice(0, -1)) {
    const next = node[key];
    if (!next || typeof next !== 'object' || Array.isArray(next)) node[key] = {};
    node = node[key] as Record<string, unknown>;
  }
  node[path[path.length - 1]] = value;
}

/** Remove a key, and any object above it that is left empty */
function deletePath(obj: Record<string, unknown>, path: string[]): void {
  const parents: Array<Record<string, unknown>> = [obj];
  for (const key of path.slice(0, -1)) {
    const next = parents[parents.length - 1][key];
    if (!next || typeof next !== 'object' || Array.isArray(next)) return;
    parents.push(next as Record<string, unknown>);
  }
  delete parents[parents.length - 1][path[path.length - 1]];
  for (let i = parents.length - 1; i > 0; i--) {
    if (Object.keys(parents[i]).length) break;
    delete parents[i - 1][path[i - 1]];
  }
}

export function setJson(file: string, sets: Array<[string[], unknown]>): Change {
  const created = !existsSync(file);
  const data = readJson(file);
  const keys: JsonKeyChange[] = sets.map(([path, value]) => {
    const before = getPath(data, path);
    setPath(data, path, value);
    return before.had ? { path, had: true, old: before.value, value } : { path, had: false, value };
  });
  writeJson(file, data);
  return { kind: 'json', file, created, keys };
}

// ── YAML settings, by line ─────────────────────────────────────────────

const yamlKeyLine = (key: string) => new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}\\s*:`);

function readLines(file: string): string[] {
  if (!existsSync(file)) return [];
  const text = readFileSync(file, 'utf-8').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function writeLines(file: string, lines: string[]): void {
  mkdirSync(dirname(file), { recursive: true });
  // Keep the file's own line endings
  const eol = existsSync(file) && readFileSync(file, 'utf-8').includes('\r\n') ? '\r\n' : '\n';
  writeFileSync(file, lines.length ? lines.join(eol) + eol : '', { mode: 0o600 });
}

/** Set top-level `key: value` lines (Aider's settings are all top level) */
export function setYamlKeys(file: string, sets: Array<[string, string]>): Change {
  const created = !existsSync(file);
  const lines = readLines(file);
  const keys: LineKeyChange[] = sets.map(([key, value]) => {
    const line = `${key}: ${JSON.stringify(value)}`;
    const at = lines.findIndex(l => yamlKeyLine(key).test(l));
    if (at >= 0) {
      const oldLine = lines[at];
      lines[at] = line;
      return { key, had: true, oldLine, line };
    }
    lines.push(line);
    return { key, had: false, line };
  });
  writeLines(file, lines);
  return { kind: 'lines', file, created, keys };
}

/** Set top-level `key = "value"` lines, which in TOML must come before the first [table] */
export function setTomlKeys(file: string, sets: Array<[string, string]>): Change {
  const created = !existsSync(file);
  const lines = readLines(file);
  const added: string[] = [];
  const keys: LineKeyChange[] = sets.map(([key, value]) => {
    const line = `${key} = ${JSON.stringify(value)}`;
    const table = lines.findIndex(l => /^\s*\[\[?[\w\s."'-]+\]\]?\s*(#.*)?$/.test(l));
    const at = lines.slice(0, table < 0 ? undefined : table).findIndex(l => new RegExp(`^\\s*["']?${key}["']?\\s*=`).test(l));
    if (at < 0) {
      added.push(line);
      return { key, had: false, line };
    }
    const oldLine = lines[at];
    lines[at] = line;
    return { key, had: true, oldLine, line };
  });
  writeLines(file, [...added, ...lines]);
  return { kind: 'lines', file, created, keys };
}

/** Add lines at the end of a file, between kernova markers */
export function appendBlock(file: string, block: string[]): Change {
  const created = !existsSync(file);
  const lines = readLines(file);
  removeBlock(lines);
  writeLines(file, [...lines, START, ...block, END]);
  return { kind: 'block', file, created };
}

/** Add an item to a top-level YAML list, between kernova markers */
export function addYamlListItem(file: string, listKey: string, item: string[]): Change {
  const created = !existsSync(file);
  const lines = readLines(file);
  if (lines.includes(START)) removeBlock(lines);
  const at = lines.findIndex(l => yamlKeyLine(listKey).test(l));
  if (at < 0) {
    const header = created ? ['name: Local Config', 'version: 1.0.0', 'schema: v1'] : [];
    lines.push(START, ...header, `${listKey}:`, ...item.map(l => `  ${l}`), END);
  } else {
    if (!/^[^:]+:\s*(#.*)?$/.test(lines[at])) {
      throw new Error(`${file}: "${listKey}" isn't a plain list (${lines[at].trim()}), so it was left as it is: add the model by hand (see the guide)`);
    }
    // Indent like the items already there
    const firstItem = lines.slice(at + 1).find(l => l.trim() && !l.trim().startsWith('#'));
    const indent = firstItem && /^\s*- /.test(firstItem) ? firstItem.match(/^\s*/)![0] : '  ';
    lines.splice(at + 1, 0, START, ...item.map(l => indent + l), END);
  }
  writeLines(file, lines);
  return { kind: 'block', file, created };
}

function removeBlock(lines: string[]): boolean {
  const start = lines.indexOf(START);
  const end = lines.indexOf(END, start);
  if (start < 0 || end < 0) return false;
  lines.splice(start, end - start + 1);
  return true;
}

// ── Undo ───────────────────────────────────────────────────────────────

/** Equal whatever the order of the keys: tools rewrite their settings files in their own order */
const same = (a: unknown, b: unknown) => isDeepStrictEqual(a, b);
/** An entry under Kernova's own name is Kernova's to remove, also when the tool has added to it */
const ours = (path: string[]) => path.length > 1 && path[path.length - 1] === 'kernova';

/** Put one change back. Returns notes about anything left alone. */
export function undoChange(change: Change): string[] {
  const notes: string[] = [];
  if (!existsSync(change.file)) return notes;
  if (change.kind === 'json') {
    let data: Record<string, unknown>;
    try {
      data = readJson(change.file);
    } catch (err) {
      return [(err as Error).message];
    }
    for (const key of change.keys) {
      const now = getPath(data, key.path);
      if (!now.had || !(ours(key.path) || same(now.value, key.value))) {
        notes.push(`${key.path.join('.')} in ${change.file} was changed since; left as it is`);
        continue;
      }
      if (key.had) setPath(data, key.path, key.old);
      else deletePath(data, key.path);
    }
    if (change.created && !Object.keys(data).length) rmSync(change.file);
    else writeJson(change.file, data);
    return notes;
  }
  const lines = readLines(change.file);
  if (change.kind === 'lines') {
    for (const key of change.keys) {
      const at = lines.indexOf(key.line);
      if (at < 0) {
        notes.push(`${key.key} in ${change.file} was changed since; left as it is`);
        continue;
      }
      if (key.had && key.oldLine !== undefined) lines[at] = key.oldLine;
      else lines.splice(at, 1);
    }
  } else if (!removeBlock(lines)) {
    notes.push(`the Kernova entry in ${change.file} was removed already`);
  }
  if (change.created && !lines.some(l => l.trim())) rmSync(change.file);
  else writeLines(change.file, lines);
  return notes;
}

// ── The ledger ─────────────────────────────────────────────────────────

export const freeHome = (home: string) => join(home, '.kernova', 'free');
const ledgerFile = (home: string) => join(freeHome(home), 'connections.json');

export function readLedger(home: string): Ledger {
  try {
    const parsed = JSON.parse(readFileSync(ledgerFile(home), 'utf-8')) as Ledger;
    if (parsed && parsed.version === 1 && parsed.connections && typeof parsed.connections === 'object') return parsed;
  } catch {
    // none yet
  }
  return { version: 1, connections: {} };
}

function writeLedger(home: string, ledger: Ledger): void {
  mkdirSync(freeHome(home), { recursive: true });
  writeFileSync(ledgerFile(home), JSON.stringify(ledger, null, 2) + '\n', { mode: 0o600 });
}

export interface ConnectResult { tool: FreeTool; files: string[]; backups: string[]; reconnected: boolean }

/** Point a tool at the local free models (again, if it was already) */
export function connectTool(tool: FreeTool, ctx: ToolContext, now = new Date()): ConnectResult {
  const ledger = readLedger(ctx.home);
  const previous = ledger.connections[tool.id];
  if (previous) {
    // Back to how it was first, so the ledger keeps the original values
    for (const change of [...previous.changes].reverse()) undoChange(change);
  }
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const backups: string[] = previous?.backups ?? [];
  if (!previous) {
    for (const file of tool.files(ctx)) {
      if (!existsSync(file)) continue;
      const copy = join(freeHome(ctx.home), 'backups', tool.id, `${stamp}-${basename(file)}`);
      mkdirSync(dirname(copy), { recursive: true });
      copyFileSync(file, copy);
      backups.push(copy);
    }
  }
  let changes: Change[];
  try {
    changes = tool.connect(ctx);
  } catch (err) {
    if (previous) {
      // Couldn't redo it: the tool is no longer connected
      delete ledger.connections[tool.id];
      writeLedger(ctx.home, ledger);
    }
    throw err;
  }
  ledger.connections[tool.id] = { tool: tool.id, base: ctx.base, at: now.toISOString(), backups, changes };
  writeLedger(ctx.home, ledger);
  return { tool, files: [...new Set(changes.map(c => c.file))], backups, reconnected: !!previous };
}

/** Put a tool's settings back as they were. Returns notes, or null if it wasn't connected. */
export function disconnectTool(id: string, home: string): string[] | null {
  const ledger = readLedger(home);
  const connection = ledger.connections[id];
  if (!connection) return null;
  const notes: string[] = [];
  for (const change of [...connection.changes].reverse()) notes.push(...undoChange(change));
  delete ledger.connections[id];
  writeLedger(home, ledger);
  return notes;
}

/** The names of the connected tools, in the order of FREE_TOOLS */
export function connectedTools(home: string): Array<{ tool: FreeTool; connection: Connection }> {
  const ledger = readLedger(home);
  return FREE_TOOLS.filter(t => ledger.connections[t.id]).map(t => ({ tool: t, connection: ledger.connections[t.id] }));
}
