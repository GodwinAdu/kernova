/**
 * kernova free connect | disconnect | status | run
 *
 * Sets up coding tools to use `kernova free`, so nobody edits settings files by hand:
 *
 *   kernova free connect              pick from the tools found on this computer
 *   kernova free connect claude aider just these
 *   kernova free disconnect           put every connected tool back as it was
 *   kernova free status               what is connected, and whether the server is running
 *   kernova free run claude           one session on the free models: starts the server if needed,
 *                                     changes no settings
 */

import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { paint, error, info, success, warn } from '../ui.js';
import { statusLine } from '../dev-ui.js';
import {
  connectTool,
  connectedTools,
  DEFAULT_FREE_PORT,
  disconnectTool,
  findTool,
  FREE_TOOLS,
  onPath,
  readLedger,
  type FreeTool,
  type ToolContext,
} from '../free-tools.js';
import { baseOf, parseFreeArgs, startFreeServer } from './free.js';

export const FREE_SUBCOMMANDS = ['connect', 'disconnect', 'status', 'run'] as const;
type Sub = typeof FREE_SUBCOMMANDS[number];

export interface ToolArgs {
  names: string[];
  port: number;
  profile?: string;
  all: boolean;
  help: boolean;
  /** For run: what comes after the tool's name, passed to it */
  rest: string[];
}

export function parseToolArgs(sub: Sub, args: string[], env: NodeJS.ProcessEnv = process.env): ToolArgs {
  const out: ToolArgs = { names: [], port: Number(env.KERNOVA_FREE_PORT) || DEFAULT_FREE_PORT, all: false, help: false, rest: [] };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (sub === 'run' && out.names.length) {
      out.rest.push(arg);
      continue;
    }
    if (arg === '--help' || arg === '-h') out.help = true;
    else if (arg === '--all') out.all = true;
    else if (arg === '--port' || arg === '-p') {
      const port = Number(args[++i]);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('--port takes a number from 1 to 65535');
      out.port = port;
    } else if (arg === '--profile' && sub === 'run') {
      const profile = args[++i];
      if (!profile) throw new Error('--profile needs a value');
      out.profile = profile;
    } else if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`);
    else out.names.push(arg);
  }
  return out;
}

/** Tools by name; throws with the list of known names for one it doesn't know */
export function resolveTools(names: string[]): FreeTool[] {
  return names.map(name => {
    const tool = findTool(name);
    if (!tool) {
      const hint = /cursor/i.test(name)
        ? 'Cursor sends requests from its own servers, which can\'t reach this computer: see the guide.'
        : `Known: ${FREE_TOOLS.map(t => t.id).join(', ')}.`;
      throw new Error(`Can't connect "${name}". ${hint}`);
    }
    return tool;
  });
}

/** Choices typed at the prompt: numbers or names, separated by spaces or commas */
export function pickTools(answer: string, offered: FreeTool[], found: FreeTool[]): FreeTool[] {
  const words = answer.split(/[\s,]+/).filter(Boolean);
  if (!words.length) return found;
  if (words.length === 1 && words[0].toLowerCase() === 'all') return found;
  const picked = words.map(word => {
    const n = Number(word);
    if (Number.isInteger(n) && n >= 1 && n <= offered.length) return offered[n - 1];
    return resolveTools([word])[0];
  });
  return [...new Set(picked)];
}

const tilde = (file: string, home: string) => (file.startsWith(home) ? '~' + file.slice(home.length) : file).replace(/\\/g, '/');

async function serverUp(ctx: ToolContext): Promise<{ models: number } | null> {
  try {
    const res = await fetch(`${ctx.base}/health`, {
      headers: { authorization: `Bearer ${ctx.token}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const body = await res.json() as { name?: string; models?: unknown[] };
    return body.name === 'kernova free' ? { models: Array.isArray(body.models) ? body.models.length : 0 } : null;
  } catch {
    return null;
  }
}

function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => rl.question(question, answer => {
    rl.close();
    resolve(answer);
  }));
}

export async function handleFreeTools(sub: string, args: string[]): Promise<void> {
  const parsed = parseToolArgs(sub as Sub, args);
  if (parsed.help) {
    printToolsHelp();
    return;
  }
  const home = homedir();
  const ctx: ToolContext = {
    home,
    env: process.env,
    base: baseOf({ host: '127.0.0.1', port: parsed.port }),
    token: process.env.KERNOVA_FREE_TOKEN || 'kernova',
  };
  if (sub === 'connect') await connect(parsed, ctx);
  else if (sub === 'disconnect') disconnect(parsed, ctx);
  else if (sub === 'status') await status(ctx);
  else await run(parsed, ctx);
}

async function connect(args: ToolArgs, ctx: ToolContext): Promise<void> {
  let tools: FreeTool[];
  const found = FREE_TOOLS.filter(t => t.installed(ctx));
  if (args.names.length) tools = resolveTools(args.names);
  else if (args.all) tools = found;
  else if (process.stdin.isTTY) {
    const connected = readLedger(ctx.home).connections;
    console.log('');
    console.log(`  ${paint.bold('Use the free models in your tools')} ${paint.dim(`(${ctx.base})`)}`);
    console.log('');
    FREE_TOOLS.forEach((tool, i) => {
      const state = connected[tool.id] ? paint.green('connected') : tool.installed(ctx) ? paint.cyan('found') : paint.dim('not found');
      console.log(`   ${paint.dim(String(i + 1) + '.')} ${tool.name.padEnd(12)} ${state}`);
    });
    console.log('');
    const fallback = found.map(t => FREE_TOOLS.indexOf(t) + 1).join(' ');
    const answer = await ask(`  Connect which? ${paint.dim(fallback ? `(numbers or names; Enter for ${fallback})` : '(numbers or names)')} `);
    tools = pickTools(answer, FREE_TOOLS, found);
  } else {
    throw new Error(`Name the tools: kernova free connect ${FREE_TOOLS.map(t => t.id).join(' ')} (or --all for the ones found)`);
  }
  if (!tools.length) {
    info('Nothing to connect: none of Claude Code, Codex, Continue, OpenCode, Aider or Cline was found. Name one to set it up anyway: kernova free connect claude');
    return;
  }

  console.log('');
  let ok = 0;
  for (const tool of tools) {
    try {
      const result = connectTool(tool, ctx);
      ok++;
      console.log(statusLine('ok', tool.id, `${tool.name} ${result.reconnected ? 'set up again' : 'connected'}`, result.files.map(f => tilde(f, ctx.home)).join(', ')));
      console.log(`      ${paint.dim(tool.next)}`);
      if (!tool.installed(ctx)) console.log(`      ${paint.yellow('▲')} ${paint.dim(`${tool.name} wasn't found on this computer; the settings are ready for when it is.`)}`);
    } catch (err) {
      console.log(statusLine('fail', tool.id, `${tool.name} not changed`, (err as Error).message));
    }
  }
  console.log('');
  if (!ok) {
    process.exitCode = 1;
    return;
  }
  const up = await serverUp(ctx);
  if (up) success(`kernova free is running at ${ctx.base}: your tools can use it now.`);
  else info(`Start the free models in a terminal and leave it open: ${paint.cyan(ctx.base.endsWith(`:${DEFAULT_FREE_PORT}`) ? 'kernova free' : `kernova free --port ${new URL(ctx.base).port}`)}`);
  console.log(`  ${paint.dim('Undo any time: kernova free disconnect. Earlier settings were kept in ~/.kernova/free.')}`);
  console.log('');
}

function disconnect(args: ToolArgs, ctx: ToolContext): void {
  const connected = connectedTools(ctx.home);
  const tools = args.names.length ? resolveTools(args.names) : connected.map(c => c.tool);
  if (!tools.length) {
    info('No tools are connected.');
    return;
  }
  console.log('');
  for (const tool of tools) {
    const notes = disconnectTool(tool.id, ctx.home);
    if (notes === null) {
      console.log(statusLine('wait', tool.id, `${tool.name} wasn't connected`));
      continue;
    }
    console.log(statusLine(notes.length ? 'warn' : 'ok', tool.id, `${tool.name}: settings put back`));
    for (const note of notes) console.log(`      ${paint.dim(note)}`);
  }
  console.log('');
}

async function status(ctx: ToolContext): Promise<void> {
  const ledger = readLedger(ctx.home);
  const up = await serverUp(ctx);
  console.log('');
  console.log(up
    ? statusLine('ok', 'free', `running at ${ctx.base}`, `${up.models} free model${up.models === 1 ? '' : 's'}`)
    : statusLine('warn', 'free', `not running at ${ctx.base}`, 'start it: kernova free'));
  for (const tool of FREE_TOOLS) {
    const connection = ledger.connections[tool.id];
    if (connection) {
      const elsewhere = connection.base !== ctx.base;
      console.log(statusLine(elsewhere || !up ? 'warn' : 'ok', tool.id, `${tool.name}: connected`,
        elsewhere ? `to ${connection.base}` : !up ? 'answers only while kernova free runs' : undefined));
    } else {
      console.log(statusLine('wait', tool.id, `${tool.name}: ${tool.installed(ctx) ? 'found, not connected' : 'not found'}`));
    }
  }
  console.log('');
  const missing = FREE_TOOLS.filter(t => !ledger.connections[t.id] && t.installed(ctx));
  if (missing.length) console.log(`  ${paint.dim(`Connect: kernova free connect ${missing.map(t => t.id).join(' ')}`)}`);
  console.log(`  ${paint.dim('One session without changing settings: kernova free run claude')}`);
  console.log('');
}

async function run(args: ToolArgs, ctx: ToolContext): Promise<void> {
  const [name] = args.names;
  if (!name) throw new Error(`Which tool? kernova free run ${FREE_TOOLS.filter(t => t.run).map(t => t.id).join(' | ')}`);
  const tool = resolveTools([name])[0];
  if (!tool.run) throw new Error(`${tool.name} reads its settings only from files: kernova free connect ${tool.id}`);
  const command = onPath(tool.run.command, ctx.env);
  if (!command) throw new Error(`${tool.name} isn't installed (no "${tool.run.command}" on PATH)`);

  // Use a running server, or start one for this session
  let close: (() => Promise<void>) | undefined;
  if (!(await serverUp(ctx))) {
    const options = parseFreeArgs(['--port', String(args.port), ...(args.profile ? ['--profile', args.profile] : [])]);
    const server = await startFreeServer(options, { log: false });
    close = server.close;
    console.log(statusLine('ok', 'free', `free models at ${ctx.base} for this session`, server.keyed.length ? server.keyed.join(', ') : 'keyless models only'));
  } else if (args.profile) {
    warn(`kernova free is already running, so --profile ${args.profile} is ignored (it uses its own)`);
  }

  const env = { ...process.env, ...tool.run.env(ctx) };
  const toolArgs = [...tool.run.args(ctx), ...args.rest];
  const child = /\.(cmd|bat)$/i.test(command)
    ? spawn([`"${command}"`, ...toolArgs.map(quoteForCmd)].join(' '), { stdio: 'inherit', env, shell: true })
    : /\.ps1$/i.test(command)
      ? spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', command, ...toolArgs], { stdio: 'inherit', env })
      : spawn(command, toolArgs, { stdio: 'inherit', env });
  // Ctrl+C goes to the tool; this process waits for it
  const ignore = () => {};
  process.on('SIGINT', ignore);
  const code = await new Promise<number>(resolve => {
    child.on('error', err => {
      error(`Couldn't start ${tool.name}: ${err.message}`);
      resolve(1);
    });
    child.on('exit', c => resolve(c ?? 0));
  });
  process.off('SIGINT', ignore);
  if (close) await close();
  process.exit(code);
}

/** One argument for cmd.exe */
export function quoteForCmd(arg: string): string {
  return /^[\w\-./:=@]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '""')}"`;
}

function printToolsHelp(): void {
  console.log(`
  Usage: kernova free connect [tool...] [--all] [--port <n>]
         kernova free disconnect [tool...]
         kernova free status [--port <n>]
         kernova free run [--port <n>] [--profile <name>] <tool> [tool arguments]

  Tools: ${FREE_TOOLS.map(t => `${t.id} (${t.name})`).join(', ')}

  connect     Writes the tool's settings so it uses kernova free. With no names, asks which.
  disconnect  Puts the settings back as they were. With no names, every connected tool.
  status      Which tools are connected, and whether kernova free is running.
  run         Starts a tool on the free models for one session; changes no settings,
              and starts kernova free for the session if it isn't running.

  Every change is listed in ~/.kernova/free/connections.json; earlier files are copied to
  ~/.kernova/free/backups/.
`);
}
