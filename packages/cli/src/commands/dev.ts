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

import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { tsxCli } from '../tsx.js';
import type { ChildProcess } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import { printBanner, success, info, warn, error } from '../ui.js';
import { parseEnv } from '../env-file.js';
import { findFreeLLMAPI, isFreeLLMAPI, rootUrl, startManagedFreeLLMAPI, withFreeFallback, DESKTOP_PORT } from '../freellmapi.js';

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

  printBanner();

  // Parse flags
  const agentsOnly = args.includes('--agents-only');
  const appOnly = args.includes('--app-only');
  const port = getPort(args) || 3000;
  const agentPort = getAgentPort(args) || 4555;
  const free = args.includes('--free');

  if (project.mode === 'legacy') {
    // Fall back to legacy DevServer from @kernova/core
    await runLegacyDev(projectRoot);
    return;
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

  if (project.mode === 'agents-only' || agentsOnly) {
    await runAgentsDev(projectRoot, agentPort, freeModels);
    return;
  }

  // Full-stack mode
  await runFullStackDev(projectRoot, port, agentPort, appOnly, freeModels);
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

async function runFullStackDev(
  projectRoot: string,
  port: number,
  agentPort: number,
  appOnly: boolean,
  freeModels: FreeModels = { env: {} },
): Promise<void> {
  const processes: ChildProcess[] = [];

  console.log('  ┌──────────────────────────────────────────┐');
  console.log('  │  🚀 Kernova Full-Stack Dev Server        │');
  console.log('  └──────────────────────────────────────────┘');
  console.log('');

  // 1. Start agent backend (port 4555)
  if (!appOnly) {
    info('Starting agent backend...');
    const agentProcess = spawn(process.execPath, tsxWatchArgs(resolveAgentEntry(projectRoot)), {
      cwd: projectRoot,
      stdio: 'pipe',
      env: {
        ...process.env,
        ...freeModels.env,
        KERNOVA_PORT: String(agentPort),
        NODE_ENV: 'development',
      },
    });

    agentProcess.stdout?.on('data', (data) => {
      const msg = data.toString().trim();
      if (msg) console.log(`  [agents] ${msg}`);
    });

    agentProcess.stderr?.on('data', (data) => {
      const msg = data.toString().trim();
      if (msg && !msg.includes('ExperimentalWarning')) {
        console.error(`  [agents] ${msg}`);
      }
    });

    processes.push(agentProcess);

    // Report the backend as running only once it answers, and say so when it doesn't start
    const state = await waitForAgentServer(agentProcess, agentPort);
    if (state === 'ready') {
      success(`Agent backend running on port ${agentPort} (internal)`);
    } else if (state === 'exited') {
      error('Agent backend failed to start; see the [agents] output above.');
    } else {
      warn(`Agent backend is still starting on port ${agentPort}; requests will fail until it's up.`);
    }
  }

  // 2. Start Next.js frontend (port 3000) — this is what the user sees
  info('Starting frontend...');
  const next = nextDevCommand(projectRoot, port);
  const nextProcess = spawn(next.command, next.args, {
    cwd: projectRoot,
    stdio: 'pipe',
    shell: next.shell,
    env: {
      ...process.env,
      KERNOVA_URL: `http://localhost:${agentPort}`,
      NEXT_PUBLIC_KERNOVA_URL: `http://localhost:${agentPort}`,
    },
  });

  nextProcess.stdout?.on('data', (data) => {
    const msg = data.toString().trim();
    if (msg) console.log(`  [app]    ${msg}`);
  });

  nextProcess.stderr?.on('data', (data) => {
    const msg = data.toString().trim();
    if (msg && !msg.includes('ExperimentalWarning')) {
      console.error(`  [app]    ${msg}`);
    }
  });

  processes.push(nextProcess);

  console.log('');
  console.log('  ════════════════════════════════════════════');
  console.log('');
  success(`Ready at http://localhost:${port}`);
  console.log('');
  console.log(`    App:     http://localhost:${port}`);
  console.log(`    Chat:    http://localhost:${port}/chat`);
  console.log(`    Agents:  http://localhost:${port}/api/agents/*`);
  if (!appOnly) console.log(`    Health:  http://127.0.0.1:${agentPort}/health  (backend, this machine only)`);
  console.log('');
  info('All requests go through one URL. No CORS needed.');
  info('Press Ctrl+C to stop.');
  console.log('');

  // Graceful shutdown
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    console.log('');
    info('Shutting down...');
    for (const proc of processes) {
      proc.kill();
    }
    await freeModels.stop?.().catch(() => {});
    success('Stopped.');
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  // Keep alive
  await new Promise(() => {});
}

async function runAgentsDev(projectRoot: string, port: number, freeModels: FreeModels = { env: {} }): Promise<void> {
  console.log('  ┌──────────────────────────────────────────┐');
  console.log('  │  🧠 Kernova Agent Dev Server             │');
  console.log('  └──────────────────────────────────────────┘');
  console.log('');

  const entryFile = resolveAgentEntry(projectRoot);

  const agentProcess = spawn(process.execPath, tsxWatchArgs(entryFile), {
    cwd: projectRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      ...freeModels.env,
      KERNOVA_PORT: String(port),
      NODE_ENV: 'development',
    },
  });

  const stop = async (code: number) => {
    agentProcess.kill();
    await freeModels.stop?.().catch(() => {});
    process.exit(code);
  };

  agentProcess.on('close', (code) => {
    if (code !== 0) {
      error(`Agent server exited with code ${code}`);
    }
    void stop(code || 0);
  });

  process.on('SIGINT', () => { void stop(0); });
  process.on('SIGTERM', () => { void stop(0); });

  await new Promise(() => {});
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
  console.log('');
  info('Press Ctrl+C to stop.');

  const shutdown = async () => {
    info('Shutting down...');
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
): Promise<'ready' | 'exited' | 'timeout'> {
  let exited = child.exitCode !== null;
  child.once('exit', () => { exited = true; });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (exited) return 'exited';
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
