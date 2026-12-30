/**
 * kernova dev
 *
 * Starts the Kernova development runtime.
 *
 * Detects project type:
 *   - Full-stack (has agents/ + app/): runs both frontend + agent backend
 *   - Agent-only (has kernova.config.json or agents/): runs agent backend only
 *   - Legacy (has kernova.config.json + src/agents/): runs legacy DevServer
 *
 * In full-stack mode:
 *   - Frontend runs on port 3000 (Next.js)
 *   - Agent backend runs on port 4555 (internal)
 *   - Next.js rewrites proxy /api/agents/* → agent backend
 *   - User sees ONE URL: http://localhost:3000
 */

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import { tsxCli } from '../tsx.js';
import type { ChildProcess } from 'node:child_process';
import { createServer, type AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import { printBanner, success, info, warn, error, paint, colour } from '../ui.js';
import { LineSplitter, readAgentLine, readAppLine, agentSummary, appSummary, seconds, statusLine, box, logLine, shortcuts, type AgentFacts, type AppFacts } from '../dev-ui.js';
import { parseEnv } from '../env-file.js';
import { findFreeLLMAPI, isFreeLLMAPI, isPortFree, rootUrl, startManagedFreeLLMAPI, withFreeFallback, DESKTOP_PORT } from '../freellmapi.js';
import { readFreeMonth, savingsText } from '../free-savings.js';
import { openInBrowser } from '../open-browser.js';
import { startStudioServer, writeDevNote, type RunningStudio } from '../studio-server.js';

interface ProjectType {
  mode: 'fullstack' | 'agents-only' | 'legacy';
  hasApp: boolean;
  hasAgents: boolean;
  hasConfig: boolean;
  hasLegacyConfig: boolean;
}

function detectProjectType(projectRoot: string): ProjectType {
  const hasApp = existsSync(join(projectRoot, 'app'));
  const hasAgents = existsSync(join(projectRoot, 'agents'));
  const hasConfig = existsSync(join(projectRoot, 'kernova.config.ts'))
    || existsSync(join(projectRoot, 'kernova.config.js'));
  const hasLegacyConfig = existsSync(join(projectRoot, 'kernova.config.json'));

  let mode: 'fullstack' | 'agents-only' | 'legacy';

  if (hasAgents && hasApp) {
    mode = 'fullstack';
  } else if (hasAgents || hasConfig) {
    mode = 'agents-only';
  } else {
    mode = 'legacy';
  }

  return { mode, hasApp, hasAgents, hasConfig, hasLegacyConfig };
}

export async function handleDev(args: string[]): Promise<void> {
  const projectRoot = resolve(process.cwd());
  const project = detectProjectType(projectRoot);

  printBanner('dev');

  // Parse flags
  const agentsOnly = args.includes('--agents-only');
  const appOnly = args.includes('--app-only');
  const port = getPort(args) || 3000;
  const free = args.includes('--free');
  const verbose = args.includes('--verbose');

  if (project.mode === 'legacy') {
    // Fall back to legacy DevServer from @kernova/core
    await runLegacyDev(projectRoot);
    return;
  }

  const withApp = project.mode === 'fullstack' && !agentsOnly;
  const chosenPort = getAgentPort(args);
  let agentPort = chosenPort || 4555;
  if (!appOnly || !withApp) {
    // Something else finds the agents by their port when Kernova doesn't start the page itself
    const canMove = withApp && !chosenPort && !args.includes('--lan');
    const free = await findAgentPort(agentPort, canMove, withApp ? port : undefined);
    if (!free) {
      error(`Port ${agentPort} is in use, probably by another Kernova app. Stop that app, or choose another port: kernova dev --agent-port ${agentPort + 1}`);
      process.exit(1);
    }
    if (free !== agentPort) info(`Port ${agentPort} is in use by another app, so this app's agents are on ${free}.`);
    agentPort = free;
  }

  // Free models: run FreeLLMAPI in Docker (--free), or check the one the project is connected to
  const freeModels = appOnly ? { env: {} } : await prepareFreeModels(projectRoot, free);

  // --lan: phones and other devices on this network can reach the agents (for mobile apps)
  if (args.includes('--lan') && !appOnly) {
    freeModels.env.KERNOVA_HOST = '0.0.0.0';
    const addresses = lanAddresses();
    info(`Agents reachable on this network${addresses.length ? `: ${addresses.map(a => `http://${a}:${agentPort}`).join(', ')}` : ''}`);
    warn('  Anyone on this network can reach them. Use `auth` in kernova.config.ts so only your app gets in.');
  }

  await runDev(projectRoot, { port, agentPort, agents: !appOnly || !withApp, app: withApp, verbose }, freeModels);
}

interface FreeModels {
  /** Settings for the agent server */
  env: Record<string, string>;
  /** Stops what was started for free models */
  stop?: () => Promise<void>;
}

/** The project's env files and the shell's environment, as the agent server will see them */
function projectEnv(projectRoot: string): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = {};
  for (const file of ['.env', '.env.local']) {
    const path = join(projectRoot, file);
    if (existsSync(path)) Object.assign(merged, parseEnv(readFileSync(path, 'utf-8')));
  }
  return { ...merged, ...process.env };
}

/** The key the project's agent server asks for, if it has one */
function agentKey(projectRoot: string): string | undefined {
  return projectEnv(projectRoot).KERNOVA_API_KEY || undefined;
}

async function prepareFreeModels(projectRoot: string, managed: boolean): Promise<FreeModels> {
  const env = projectEnv(projectRoot);

  if (managed) {
    info('Starting FreeLLMAPI in Docker (free models)…');
    try {
      const instance = await startManagedFreeLLMAPI({ projectRoot, env, log: info });
      success(`FreeLLMAPI running at ${instance.root} (container ${instance.containerName})`);
      if (instance.sharedProviders.length) {
        info(`  Shared your keys for: ${instance.sharedProviders.join(', ')}`);
      } else {
        warn(`  No free-tier keys found in .env.local (GROQ_API_KEY, GEMINI_API_KEY, …). Add some, or add keys in its dashboard: ${instance.root}`);
      }
      info('  Free models back up every model (KERNOVA_FALLBACKS=freellmapi:auto)');
      return {
        env: {
          FREELLMAPI_API_KEY: instance.apiKey,
          FREELLMAPI_BASE_URL: instance.baseUrl,
          KERNOVA_FALLBACKS: withFreeFallback(env.KERNOVA_FALLBACKS),
        },
        stop: async () => {
          info('Stopping FreeLLMAPI…');
          await instance.stop();
        },
      };
    } catch (err) {
      error(`Free models are off: ${(err as Error).message}`);
      return { env: {} };
    }
  }

  // Connected: say so when FreeLLMAPI isn't running, since free models won't answer then
  if (env.FREELLMAPI_API_KEY) {
    const root = rootUrl(env.FREELLMAPI_BASE_URL || `http://127.0.0.1:${DESKTOP_PORT}`);
    if (!(await isFreeLLMAPI(root))) {
      warn(`FreeLLMAPI isn't answering at ${root}; free models won't work until it's running.`);
    }
    return { env: {} };
  }

  // Running but not connected: point the way
  const found = await findFreeLLMAPI({ env });
  if (found) info(`FreeLLMAPI is running at ${found.root}. To use its free models: kernova connect freellmapi`);
  return { env: {} };
}

interface DevOptions {
  port: number;
  agentPort: number;
  /** Run the agent server */
  agents: boolean;
  /** Run Next.js */
  app: boolean;
  /** Every line of both servers' output, as it comes */
  verbose: boolean;
}

/**
 * Starts the agent server and/or Next.js, shows one status line each and a box of links once they
 * answer, then their logs under a coloured name. In a terminal, o opens the app, r restarts the
 * agents, c clears the screen and q (or Ctrl+C) stops everything.
 */
async function runDev(projectRoot: string, options: DevOptions, freeModels: FreeModels = { env: {} }): Promise<void> {
  const { port, agentPort, verbose } = options;
  const agentFacts: AgentFacts = {};
  const appFacts: AppFacts = {};
  let started = false;
  let agentProcess: ChildProcess | null = null;
  let appProcess: ChildProcess | null = null;
  let stopping = false;
  // Up here, with the rest: shutdown() reads it, and Next.js can stop before Studio starts
  let studio: Promise<RunningStudio> | null = null;
  let reloadStart = 0;
  let failure: string | null = null;
  /** Lines held back at startup, shown if the agent server doesn't come up */
  const held: string[] = [];
  const childColour = colour ? { FORCE_COLOR: '1' } : {};

  const show = (name: 'agents' | 'app', text: string) => {
    console.log(started ? logLine(name, text) : logLine(name, text).replace(/^  \S+ /, '  '));
  };

  const pipeLines = (child: ChildProcess, onLine: (line: string) => void) => {
    for (const stream of [child.stdout, child.stderr]) {
      const lines = new LineSplitter();
      stream?.on('data', (data: Buffer) => { for (const line of lines.push(data.toString())) onLine(line); });
      stream?.on('end', () => { for (const line of lines.flush()) onLine(line); });
    }
  };

  const onAgentLine = (line: string) => {
    if (line.includes('ExperimentalWarning')) return;
    if (verbose) { if (line.trim()) show('agents', line); return; }
    const read = readAgentLine(line, agentFacts);
    switch (read.kind) {
      case 'hide':
        if (!started) held.push(line);
        return;
      case 'show':
        // The server indents its lines for a terminal of its own
        show('agents', read.text ?? line.replace(/^ {1,4}(?=\S)/, '').trimEnd());
        return;
      case 'failed':
        failure = read.text ?? line;
        show('agents', paint.red(failure));
        return;
      case 'reload':
        if (!started) return;
        reloadStart = Date.now();
        console.log(statusLine('wait', 'agents', `reloading${read.text ? ` ${paint.dim(`(${read.text} changed)`)}` : ''}`));
        return;
      case 'ready':
        if (started && reloadStart) {
          console.log(statusLine('ok', 'agents', `reloaded in ${seconds(Date.now() - reloadStart)}`, agentSummary(agentFacts)));
          reloadStart = 0;
        }
    }
  };

  const onAppLine = (line: string) => {
    if (line.includes('ExperimentalWarning')) return;
    if (verbose) { if (line.trim()) show('app', line); return; }
    const read = readAppLine(line, appFacts);
    if (read.kind === 'show') show('app', line.trim());
    if (read.kind === 'ready') appReady?.();
  };

  const startAgents = () => {
    failure = null;
    const entry = resolveAgentEntry(projectRoot);
    writeDevNote(projectRoot, agentPort);
    const child = spawn(process.execPath, tsxWatchArgs(entry), {
      cwd: projectRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        ...childColour,
        ...freeModels.env,
        KERNOVA_PORT: String(agentPort),
        // For tools that call the server they run in: another app can be on the usual port
        KERNOVA_URL: process.env.KERNOVA_URL || `http://localhost:${agentPort}`,
        NODE_ENV: 'development',
      },
    });
    pipeLines(child, onAgentLine);
    agentProcess = child;
    return child;
  };

  /** Waits for the agent server and prints its status line */
  const agentsUp = async (child: ChildProcess, label: string) => {
    const since = Date.now();
    const state = await waitForAgentServer(child, agentPort, 60_000, () => failure !== null);
    if (state === 'ready') {
      console.log(statusLine('ok', 'agents', `${label} in ${seconds(Date.now() - since)}`, agentSummary(agentFacts)));
      return true;
    }
    if (!verbose && held.length) {
      for (const line of held) if (line.trim()) show('agents', paint.dim(line.trim()));
    }
    console.log(statusLine('fail', 'agents', state === 'timeout'
      ? `not answering on port ${agentPort} after 60s`
      : 'could not start: see the output above'));
    return false;
  };

  // 1. The agent server
  let health: HealthInfo | null = null;
  if (options.agents) {
    console.log(statusLine('wait', 'agents', 'starting…'));
    const child = startAgents();
    if (await agentsUp(child, 'ready')) health = await readHealth(agentPort);
    held.length = 0;
  }

  // 2. Next.js
  let appReady: (() => void) | null = null;
  if (options.app) {
    const since = Date.now();
    const next = nextDevCommand(projectRoot, port);
    const ready = new Promise<'ready' | 'exited' | 'timeout'>((resolve) => {
      appReady = () => resolve('ready');
      setTimeout(() => resolve('timeout'), 120_000).unref();
      const child = spawn(next.command, next.args, {
        cwd: projectRoot,
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: next.shell,
        env: {
          ...process.env,
          ...childColour,
          KERNOVA_URL: `http://localhost:${agentPort}`,
          NEXT_PUBLIC_KERNOVA_URL: `http://localhost:${agentPort}`,
        },
      });
      pipeLines(child, onAppLine);
      child.once('exit', (code) => {
        resolve('exited');
        if (!stopping) {
          console.log(statusLine('fail', 'app', `Next.js stopped${code ? ` (exit code ${code})` : ''}`));
          void shutdown(1);
        }
      });
      appProcess = child;
    });
    const state = await ready;
    appReady = null;
    if (state === 'ready') {
      console.log(statusLine('ok', 'app', `ready in ${appFacts.readyIn ? seconds(appFacts.readyIn) : seconds(Date.now() - since)}`, appSummary(appFacts)));
    } else if (state === 'timeout') {
      console.log(statusLine('warn', 'app', 'still starting', appSummary(appFacts)));
    }
  }

  // 3. Models, links and keys
  if (agentFacts.keyless) {
    console.log(statusLine('warn', 'models', 'no AI keys: keyless free models (weak, not private)', 'a free key: kernova models free'));
  }
  // What the free models have saved this month (from kernova-data/kernova.db)
  const freeLine = () => {
    const month = readFreeMonth(join(projectRoot, process.env.KERNOVA_DATA_DIR || 'kernova-data'));
    return statusLine('ok', 'free', month ? savingsText(month) : 'no free-model requests yet', 'details: kernova models free');
  };
  if (options.agents) {
    const month = readFreeMonth(join(projectRoot, process.env.KERNOVA_DATA_DIR || 'kernova-data'));
    if (month?.requests) console.log(statusLine('ok', 'free', savingsText(month)));
  }
  const links = () => {
    const rows: Array<[string, string]> = [];
    const firstAgent = health?.agents[0]?.route;
    if (options.app) {
      rows.push(['App', paint.cyan(`http://localhost:${port}`)]);
      if (existsSync(join(projectRoot, 'app', 'chat'))) rows.push(['Chat', paint.cyan(`http://localhost:${port}/chat`)]);
      const network = appFacts.network ?? (lanAddresses()[0] ? `http://${lanAddresses()[0]}:${port}` : undefined);
      if (network) rows.push(['Network', network]);
      if (options.agents) rows.push(['Agents', `http://localhost:${port}/api/agents/${firstAgent ?? '*'}`]);
    } else {
      rows.push(['Agents', paint.cyan(`http://127.0.0.1:${agentPort}/agents/${firstAgent ?? '<name>'}`)]);
      rows.push(['Stream', `http://127.0.0.1:${agentPort}/agents/${firstAgent ?? '<name>'}/stream`]);
    }
    if (options.agents) rows.push(['Health', paint.dim(`http://127.0.0.1:${agentPort}/health`)]);
    console.log('');
    for (const line of box(rows)) console.log(line);
    if (process.stdin.isTTY) console.log(shortcuts(options.agents));
    else console.log(`  ${paint.dim('Ctrl+C to stop')}`);
    console.log('');
  };
  links();
  started = true;

  // Studio, on the first s
  const openStudio = async () => {
    try {
      const { url } = await (studio ??= startStudioServer({ gateway: `http://127.0.0.1:${agentPort}`, token: agentKey(projectRoot), projectRoot }));
      console.log(statusLine('ok', 'studio', 'open', url));
      openInBrowser(url);
    } catch (err) {
      studio = null;
      console.log(statusLine('fail', 'studio', (err as Error).message));
    }
  };

  // Stopping. A function declaration, so a child that exits during startup can call it
  async function shutdown(code = 0): Promise<void> {
    if (stopping) return;
    stopping = true;
    if (process.stdin.isTTY) { try { process.stdin.setRawMode(false); } catch { /* not a terminal any more */ } }
    console.log('');
    console.log(statusLine('wait', 'stopping', ''));
    for (const child of [appProcess, agentProcess]) if (child) killTree(child);
    await freeModels.stop?.().catch(() => {});
    await studio?.then(s => s.close()).catch(() => {});
    console.log(statusLine('ok', 'stopped', ''));
    process.exit(code);
  }
  process.on('SIGINT', () => { void shutdown(0); });
  process.on('SIGTERM', () => { void shutdown(0); });

  // Keys
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('data', (data: Buffer) => {
      const key = data.toString();
      if (key === '\u0003' || key === 'q') { void shutdown(0); return; }
      if (key === 'o') { openInBrowser(options.app ? `http://localhost:${port}` : `http://127.0.0.1:${agentPort}/health`); return; }
      if (key === 'c') { console.clear(); printBanner('dev'); links(); return; }
      if (key === 's' && options.agents) { void openStudio(); return; }
      if (key === 'f' && options.agents) { console.log(freeLine()); return; }
      if (key === 'r' && options.agents && agentProcess) {
        const old = agentProcess;
        console.log(statusLine('wait', 'agents', 'restarting…'));
        killTree(old);
        void (async () => {
          await waitForExit(old, 5000);
          if (stopping) return;
          started = true;
          await agentsUp(startAgents(), 'restarted');
        })();
      }
    });
  }

  // Keep alive
  await new Promise(() => {});
}

interface HealthInfo {
  agents: Array<{ route: string; name: string }>;
}

/** The agent server's /health answer: its agents' routes */
async function readHealth(port: number): Promise<HealthInfo | null> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) });
    const body = await response.json() as Partial<HealthInfo>;
    return { agents: Array.isArray(body.agents) ? body.agents : [] };
  } catch {
    return null;
  }
}

/** Stops a child and the processes it started (tsx runs the server in a child of its own) */
function killTree(child: ChildProcess): void {
  if (child.exitCode !== null || child.pid === undefined) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill('SIGTERM');
  }
}

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
  });
}

/**
 * The port for this app's agents: the one asked for, or the next free one when it may move. Two
 * apps on one port looked fine, because the first app answered the second one's health check, and
 * the second app's chat then talked to the first app's agents.
 */
export async function findAgentPort(wanted: number, canMove: boolean, appPort?: number): Promise<number | null> {
  for (let port = wanted; port < wanted + (canMove ? 50 : 1); port++) {
    // The page's own port is free now only because the page hasn't started yet
    if (port !== appPort && await isPortFree(port)) return port;
  }
  return null;
}

/** A port nothing listens on (another app's dev server often has 4555) */
function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const probe = createServer();
    probe.once('error', fail);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => done(port));
    });
  });
}

async function runLegacyDev(projectRoot: string): Promise<void> {
  // Import and run the legacy DevServer from @kernova/core
  const configPath = join(projectRoot, 'kernova.config.json');

  if (!existsSync(configPath)) {
    error('No kernova.config.json or kernova.config.ts found.');
    info('Run "kernova create my-app" to create a new project.');
    process.exit(1);
  }

  const configRaw = readFileSync(configPath, 'utf-8');
  const config = JSON.parse(configRaw);

  info(`Starting legacy kernova runtime for "${config.name}"...`);

  const { DevServer } = await import('@kernova/core');

  const server = new DevServer({
    rootDir: projectRoot,
    kernel: { environment: 'development', debug: false },
    agentDirs: ['src/agents'],
    // Core's own small Studio: the CLI's is started below instead
    noStudio: true,
    onStatus: (message: string, type: string) => {
      switch (type) {
        case 'success': success(message); break;
        case 'error': error(message); break;
        default: info(message); break;
      }
    },
  });

  await server.start();

  const kernel = server.getKernel();
  const status = kernel.getStatus();

  console.log('');
  success('kernova runtime is running');
  console.log(`    Agents:  ${status.registeredAgents}`);
  // Studio reads the kernel through its gateway, on this computer only
  const token = process.env.KERNOVA_API_KEY || randomBytes(24).toString('hex');
  const studio = await (async () => {
    const gatewayPort = await freePort();
    await kernel.gateway.start({ port: gatewayPort, host: '127.0.0.1', auth: { tokens: [token] } });
    return startStudioServer({ gateway: `http://127.0.0.1:${gatewayPort}`, token, projectRoot });
  })().catch((err: Error) => {
    warn(`Studio is off: ${err.message}`);
    return null;
  });
  if (studio) console.log(`    Studio:  ${studio.url}`);
  console.log('');
  info('Press Ctrl+C to stop.');

  const shutdown = async () => {
    info('Shutting down...');
    await studio?.close();
    await server.stop();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await new Promise(() => {});
}

/**
 * Generate/resolve the agent dev entry point.
 * This is a small script that boots the framework server.
 */
function resolveAgentEntry(projectRoot: string): string {
  const entryPath = join(projectRoot, 'node_modules', '.kernova', 'dev-entry.ts');
  const entryDir = join(projectRoot, 'node_modules', '.kernova');

  // Generate the dev entry script
  try { mkdirSync(entryDir, { recursive: true }); } catch {}

  writeFileSync(entryPath, `
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from '@kernova/framework/server';

// Load .env.local into process.env (like Next.js does)
const projectRoot = '${projectRoot.replace(/\\/g, '/')}';
const envFiles = ['.env.local', '.env'];
for (const envFile of envFiles) {
  const envPath = resolve(projectRoot, envFile);
  if (existsSync(envPath)) {
    const content = readFileSync(envPath, 'utf-8');
    for (const line of content.split('\\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIndex = trimmed.indexOf('=');
      if (eqIndex === -1) continue;
      const key = trimmed.slice(0, eqIndex).trim();
      let value = trimmed.slice(eqIndex + 1).trim();
      // Accept quoted values: KEY="value" or KEY='value'
      if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.endsWith(value[0])) {
        value = value.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = value;
      }
    }
  }
}

const port = parseInt(process.env.KERNOVA_PORT || '4555');
// Only this machine can reach the dev backend unless KERNOVA_HOST says otherwise
// (the Next.js app proxies to it on localhost)
const host = process.env.KERNOVA_HOST || '127.0.0.1';

createServer({
  projectRoot,
  port,
  host,
}).then(() => {
  // Server started
}).catch((err) => {
  console.error('Failed to start agent server:', err.message);
  process.exit(1);
});
`);

  return entryPath;
}

/** This computer's IPv4 addresses on its networks (Wi-Fi, Ethernet) */
function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flatMap(list => list ?? [])
    .filter(a => a.family === 'IPv4' && !a.internal)
    .map(a => a.address);
}

function getPort(args: string[]): number | null {
  const idx = args.indexOf('--port');
  if (idx !== -1 && args[idx + 1]) return parseInt(args[idx + 1]);
  const pIdx = args.indexOf('-p');
  if (pIdx !== -1 && args[pIdx + 1]) return parseInt(args[pIdx + 1]);
  return null;
}

function getAgentPort(args: string[]): number | null {
  const idx = args.indexOf('--agent-port');
  if (idx !== -1 && args[idx + 1]) return parseInt(args[idx + 1]);
  return null;
}

/**
 * tsx in watch mode, skipping folders the server writes to (kernova-data) or that change on
 * their own (.next, node_modules); watching them restarts the server in a loop.
 * `tsx --watch` would hand the flags to Node, which rejects them. tsx is the CLI's own dependency,
 * run with this Node: with pnpm it isn't in the project's node_modules/.bin, so `npx tsx` (through
 * a shell) found nothing and the agent backend never started.
 */
export function tsxWatchArgs(entry: string): string[] {
  return [tsxCli(), 'watch', '--exclude', 'kernova-data/**', '--exclude', '.next/**', '--exclude', 'node_modules/**', entry];
}

/**
 * `next dev` from the project's own Next.js, run with this Node (no shell, so no DEP0190 warning,
 * and Ctrl+C reaches it). Without Next.js installed, `npx next dev` says what's missing.
 */
export function nextDevCommand(projectRoot: string, port: number): { command: string; args: string[]; shell: boolean } {
  try {
    const bin = createRequire(join(projectRoot, 'package.json')).resolve('next/dist/bin/next');
    return { command: process.execPath, args: [bin, 'dev', '--port', String(port)], shell: false };
  } catch {
    return { command: `npx next dev --port ${port}`, args: [], shell: true };
  }
}

/** Waits until the agent server answers /health, its process exits, or the timeout passes */
async function waitForAgentServer(
  child: ChildProcess,
  port: number,
  timeoutMs = 60_000,
  failed: () => boolean = () => false,
): Promise<'ready' | 'exited' | 'timeout'> {
  let exited = child.exitCode !== null;
  child.once('exit', () => { exited = true; });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (exited || failed()) return 'exited';
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1000) });
      if (response.ok) return 'ready';
    } catch {
      // Not listening yet
    }
    await sleep(500);
  }
  return exited ? 'exited' : 'timeout';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
