/**
 * FreeLLMAPI (github.com/tashfeenahmed/freellmapi): one OpenAI-compatible endpoint over the free
 * tiers of many providers. Kernova finds a running instance (the desktop app, a Docker or
 * self-hosted server), checks its key, and can run one for you in Docker.
 *
 * FreeLLMAPI's unified key is created by FreeLLMAPI itself. With the desktop app or your own
 * server, you copy it once (`kernova connect freellmapi`). When Kernova runs FreeLLMAPI in Docker
 * (`kernova dev --free`), it creates the dashboard account at first boot and reads the key from
 * FreeLLMAPI's own API, so nothing is copied by hand.
 */

import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { basename, dirname, join } from 'node:path';

/** The desktop app's port (it moves up to 50 ports higher when this one is taken) */
export const DESKTOP_PORT = 31415;
/** Docker and self-hosted servers */
export const SERVER_PORT = 3001;
/** The instance `kernova dev --free` runs */
export const MANAGED_PORT = 31600;

/** The FreeLLMAPI release `kernova dev --free` runs (KERNOVA_FREELLMAPI_IMAGE overrides it) */
export const FREELLMAPI_IMAGE = 'ghcr.io/tashfeenahmed/freellmapi:v0.16.53';

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

/** "http://127.0.0.1:31415/v1/" → "http://127.0.0.1:31415" */
export function rootUrl(url: string): string {
  return url.trim().replace(/\/+$/, '').replace(/\/v1$/i, '');
}

export function v1Url(root: string): string {
  return `${rootUrl(root)}/v1`;
}

/** Whether a FreeLLMAPI server answers at `root`: its ping endpoint, and a key-protected /v1 */
export async function isFreeLLMAPI(root: string, options: { fetch?: FetchFn; timeoutMs?: number } = {}): Promise<boolean> {
  const fetchFn = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 1500;
  try {
    const ping = await fetchFn(`${root}/api/ping`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!ping.ok) return false;
    const body = await ping.json().catch(() => null) as { status?: unknown } | null;
    if (body?.status !== 'ok') return false;
    // FreeLLMAPI's model list needs its key; one that doesn't must at least be a model list
    const models = await fetchFn(`${root}/v1/models`, { signal: AbortSignal.timeout(timeoutMs) });
    if (models.status === 401) {
      await models.body?.cancel().catch(() => {});
      return true;
    }
    if (!models.ok) return false;
    const list = await models.json().catch(() => null) as { data?: unknown } | null;
    return Array.isArray(list?.data);
  } catch {
    return false;
  }
}

export interface FoundInstance {
  /** Root URL, without /v1 */
  root: string;
  source: 'configured' | 'desktop' | 'server' | 'managed';
}

/**
 * Finds a running FreeLLMAPI: the URL given, FREELLMAPI_BASE_URL, then the usual local ports
 * (desktop app, Docker/self-hosted, the one `kernova dev --free` runs).
 */
export async function findFreeLLMAPI(options: { url?: string; env?: NodeJS.ProcessEnv; fetch?: FetchFn } = {}): Promise<FoundInstance | undefined> {
  const env = options.env ?? process.env;
  const candidates: FoundInstance[] = [];
  if (options.url) candidates.push({ root: rootUrl(options.url), source: 'configured' });
  else if (env.FREELLMAPI_BASE_URL) candidates.push({ root: rootUrl(env.FREELLMAPI_BASE_URL), source: 'configured' });
  for (let port = DESKTOP_PORT; port <= DESKTOP_PORT + 5; port++) candidates.push({ root: `http://127.0.0.1:${port}`, source: 'desktop' });
  candidates.push({ root: `http://127.0.0.1:${SERVER_PORT}`, source: 'server' });
  candidates.push({ root: `http://127.0.0.1:${MANAGED_PORT}`, source: 'managed' });

  // A URL the user named is the only one that counts
  if (options.url) return (await isFreeLLMAPI(candidates[0].root, { fetch: options.fetch })) ? candidates[0] : undefined;

  const answers = await Promise.all(candidates.map(c => isFreeLLMAPI(c.root, { fetch: options.fetch })));
  return candidates.find((_, i) => answers[i]);
}

export type KeyCheck =
  | { ok: true; models: string[] }
  | { ok: false; status: number; message: string };

/** Checks a unified key against /v1/models and returns the models it can use */
export async function checkFreeLLMAPIKey(root: string, key: string, options: { fetch?: FetchFn } = {}): Promise<KeyCheck> {
  const fetchFn = options.fetch ?? fetch;
  try {
    const response = await fetchFn(`${rootUrl(root)}/v1/models`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10_000),
    });
    const text = await response.text();
    if (!response.ok) {
      let message = text.slice(0, 200);
      try {
        const body = JSON.parse(text) as { error?: { message?: string } | string };
        message = (typeof body.error === 'string' ? body.error : body.error?.message) ?? message;
      } catch { /* not JSON */ }
      return { ok: false, status: response.status, message: message || `HTTP ${response.status}` };
    }
    const body = JSON.parse(text) as { data?: Array<{ id?: unknown }> };
    return { ok: true, models: (body.data ?? []).map(m => String(m.id)).filter(Boolean) };
  } catch (err) {
    return { ok: false, status: 0, message: (err as Error).message };
  }
}

// ─── Running FreeLLMAPI in Docker ────────────────────────────────────────────

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs a command; `inherit` shows its output (for a long image download) */
export type CommandRunner = (command: string, args: string[], options?: { inherit?: boolean }) => Promise<CommandResult>;

export const runCommand: CommandRunner = (command, args, options = {}) => new Promise(resolve => {
  let stdout = '';
  let stderr = '';
  const child = spawn(command, args, { stdio: options.inherit ? 'inherit' : 'pipe', windowsHide: true });
  child.stdout?.on('data', d => { stdout += d; });
  child.stderr?.on('data', d => { stderr += d; });
  child.on('error', err => resolve({ code: -1, stdout, stderr: err.message }));
  child.on('close', code => resolve({ code: code ?? -1, stdout, stderr }));
});

/**
 * Free-tier keys Kernova already has, by the FreeLLMAPI platform they belong to. Only
 * established providers: FreeLLMAPI also offers community relays, which you can add in its
 * dashboard if you choose to.
 */
export const SHARED_KEYS: ReadonlyArray<{ env: string; platform: string; name: string }> = [
  { env: 'GEMINI_API_KEY', platform: 'google', name: 'Google Gemini' },
  { env: 'GROQ_API_KEY', platform: 'groq', name: 'Groq' },
  { env: 'CEREBRAS_API_KEY', platform: 'cerebras', name: 'Cerebras' },
  { env: 'OPENROUTER_API_KEY', platform: 'openrouter', name: 'OpenRouter' },
  { env: 'MISTRAL_API_KEY', platform: 'mistral', name: 'Mistral' },
  { env: 'NVIDIA_API_KEY', platform: 'nvidia', name: 'NVIDIA' },
  { env: 'COHERE_API_KEY', platform: 'cohere', name: 'Cohere' },
  { env: 'HF_TOKEN', platform: 'huggingface', name: 'Hugging Face' },
  { env: 'ZAI_API_KEY', platform: 'zhipu', name: 'Z.ai' },
];

/** A value that's a real key rather than a template placeholder */
function isRealKey(value: string | undefined): value is string {
  if (!value) return false;
  const v = value.trim();
  return v.length >= 8 && !/^(your[-_ ]|<|xxx|changeme|sk-\.\.\.)/i.test(v) && !v.includes('...');
}

export function sharedProviderKeys(env: NodeJS.ProcessEnv = process.env): Array<{ platform: string; key: string; label: string; name: string }> {
  return SHARED_KEYS
    .filter(k => isRealKey(env[k.env]))
    .map(k => ({ platform: k.platform, key: env[k.env]!.trim(), label: `kernova:${k.env}`, name: k.name }));
}

interface ManagedState {
  /** FreeLLMAPI encrypts provider keys at rest with this (64 hex characters) */
  encryptionKey: string;
  /** The dashboard account Kernova creates at first boot */
  adminEmail: string;
  adminPassword: string;
  port: number;
  /** What the running container was started with, to notice when keys change */
  configHash?: string;
}

function stateDir(projectRoot: string): string {
  return join(projectRoot, 'kernova-data');
}

function statePath(projectRoot: string): string {
  return join(stateDir(projectRoot), 'freellmapi.json');
}

function loadOrCreateState(projectRoot: string): ManagedState {
  const path = statePath(projectRoot);
  if (existsSync(path)) {
    try {
      return JSON.parse(readFileSync(path, 'utf-8')) as ManagedState;
    } catch { /* unreadable: start over below */ }
  }
  const state: ManagedState = {
    encryptionKey: randomBytes(32).toString('hex'),
    adminEmail: 'kernova@kernova.local',
    adminPassword: randomBytes(18).toString('base64url'),
    port: MANAGED_PORT,
  };
  saveState(projectRoot, state);
  return state;
}

/** Holds secrets: kept in kernova-data, readable only by its owner, and never committed */
function writeSecretFile(path: string, content: string): void {
  ignoreInGit(dirname(path), basename(path));
  writeFileSync(path, content);
  try { chmodSync(path, 0o600); } catch { /* not supported on this filesystem */ }
}

/** Adds `file` to the folder's own .gitignore, for projects whose .gitignore doesn't cover kernova-data */
function ignoreInGit(dir: string, file: string): void {
  const path = join(dir, '.gitignore');
  const current = existsSync(path) ? readFileSync(path, 'utf-8') : '';
  if (current.split(/\r?\n/).some(line => line.trim() === file)) return;
  writeFileSync(path, `${current}${current && !current.endsWith('\n') ? '\n' : ''}${file}\n`);
}

function saveState(projectRoot: string, state: ManagedState): void {
  mkdirSync(stateDir(projectRoot), { recursive: true });
  writeSecretFile(statePath(projectRoot), `${JSON.stringify(state, null, 2)}\n`);
}

/** FREEAPI_CONFIG_JSON: the dashboard account, and the free-tier keys Kernova has */
export function startupConfig(state: Pick<ManagedState, 'adminEmail' | 'adminPassword'>, env: NodeJS.ProcessEnv = process.env): Record<string, unknown> {
  return {
    admin: { email: state.adminEmail, password: state.adminPassword },
    keys: sharedProviderKeys(env).map(({ platform, key, label }) => ({ platform, key, label })),
  };
}

/** One container per project: "kernova-freellmapi-<folder>-<hash>" */
export function containerName(projectRoot: string): string {
  const slug = basename(projectRoot).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'app';
  const hash = createHash('sha256').update(projectRoot.toLowerCase()).digest('hex').slice(0, 6);
  return `kernova-freellmapi-${slug}-${hash}`;
}

export async function isPortFree(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => server.close(() => resolve(true)));
    server.listen(port, '127.0.0.1');
  });
}

export interface ManagedFreeLLMAPI {
  /** Root URL, without /v1 */
  root: string;
  /** FREELLMAPI_BASE_URL */
  baseUrl: string;
  /** FREELLMAPI_API_KEY */
  apiKey: string;
  containerName: string;
  /** Names of the providers whose keys were shared with it */
  sharedProviders: string[];
  /** Stops the container (its data, including your keys and settings, is kept) */
  stop: () => Promise<void>;
}

export interface ManagedOptions {
  projectRoot: string;
  env?: NodeJS.ProcessEnv;
  run?: CommandRunner;
  fetch?: FetchFn;
  log?: (message: string) => void;
  image?: string;
  readyTimeoutMs?: number;
}

/**
 * Runs FreeLLMAPI in Docker for this project (reusing its container and data between runs),
 * waits until it answers, and returns its address and unified key.
 */
export async function startManagedFreeLLMAPI(options: ManagedOptions): Promise<ManagedFreeLLMAPI> {
  const env = options.env ?? process.env;
  const run = options.run ?? runCommand;
  const fetchFn = options.fetch ?? fetch;
  const log = options.log ?? (() => {});
  const image = options.image ?? env.KERNOVA_FREELLMAPI_IMAGE ?? FREELLMAPI_IMAGE;
  const name = containerName(options.projectRoot);
  const docker = (...args: string[]) => run('docker', args);

  const version = await docker('version', '--format', '{{.Server.Version}}');
  if (version.code !== 0) {
    throw new Error(
      version.code === -1
        ? 'Docker is not installed. Install Docker Desktop (https://docs.docker.com/get-docker/), or use the FreeLLMAPI desktop app and run: kernova connect freellmapi'
        : `Docker is installed but not running. Start Docker Desktop and try again.${version.stderr ? ` (${version.stderr.trim().split('\n')[0]})` : ''}`,
    );
  }

  const state = loadOrCreateState(options.projectRoot);
  const config = startupConfig(state, env);
  const configHash = createHash('sha256').update(JSON.stringify({ config, image, encryptionKey: state.encryptionKey })).digest('hex');

  const inspect = await docker('inspect', '--format', '{{.State.Running}}', name);
  let exists = inspect.code === 0;
  const running = exists && inspect.stdout.trim() === 'true';

  // Keys or the image changed: recreate the container (its data volume, and your settings, stay)
  if (exists && state.configHash !== configHash) {
    log('Updating FreeLLMAPI with your current keys…');
    await docker('rm', '-f', name);
    exists = false;
  }

  if (!exists) {
    const present = await docker('image', 'inspect', image);
    if (present.code !== 0) {
      log(`Downloading FreeLLMAPI (${image}); this happens once…`);
      const pull = await run('docker', ['pull', image], { inherit: true });
      if (pull.code !== 0) throw new Error(`Couldn't download ${image}. Check your internet connection and that Docker is running.`);
    }

    let port = state.port;
    for (let tries = 0; !(await isPortFree(port)) && tries < 20; tries++) port++;
    state.port = port;

    // Secrets go in a file Docker reads, not on the command line where other programs can see them
    const envFile = join(stateDir(options.projectRoot), 'freellmapi.env');
    writeSecretFile(envFile, [
      `ENCRYPTION_KEY=${state.encryptionKey}`,
      'PORT=3001',
      'NODE_ENV=production',
      `FREEAPI_CONFIG_JSON=${JSON.stringify(config)}`,
      '',
    ].join('\n'));

    const started = await docker(
      'run', '-d',
      '--name', name,
      '--label', 'dev.kernova.managed=freellmapi',
      // This machine only: FreeLLMAPI is a single-user proxy guarded only by its key
      '-p', `127.0.0.1:${port}:3001`,
      '-v', `${name}-data:/app/server/data`,
      '--env-file', envFile,
      image,
    );
    if (started.code !== 0) throw new Error(`Couldn't start FreeLLMAPI in Docker: ${started.stderr.trim() || started.stdout.trim()}`);
    state.configHash = configHash;
    saveState(options.projectRoot, state);
  } else if (!running) {
    const started = await docker('start', name);
    if (started.code !== 0) throw new Error(`Couldn't start the FreeLLMAPI container ${name}: ${started.stderr.trim()}`);
  }

  const root = `http://127.0.0.1:${state.port}`;
  const deadline = Date.now() + (options.readyTimeoutMs ?? 90_000);
  while (!(await isFreeLLMAPI(root, { fetch: fetchFn }))) {
    if (Date.now() > deadline) {
      const logs = await docker('logs', '--tail', '20', name);
      throw new Error(`FreeLLMAPI didn't start within ${Math.round((options.readyTimeoutMs ?? 90_000) / 1000)}s. Its last log lines:\n${(logs.stdout + logs.stderr).trim()}`);
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }

  const apiKey = await readUnifiedKey(root, state, name, fetchFn);
  return {
    root,
    baseUrl: v1Url(root),
    apiKey,
    containerName: name,
    sharedProviders: sharedProviderKeys(env).map(k => k.name),
    stop: async () => { await docker('stop', name); },
  };
}

/** Signs in to FreeLLMAPI's dashboard API with the account Kernova created, and reads the unified key */
export async function readUnifiedKey(
  root: string,
  state: Pick<ManagedState, 'adminEmail' | 'adminPassword'>,
  name: string,
  fetchFn: FetchFn = fetch,
): Promise<string> {
  const login = await fetchFn(`${root}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: state.adminEmail, password: state.adminPassword }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!login.ok) {
    throw new Error(
      login.status === 401
        ? `FreeLLMAPI's saved data belongs to an earlier setup, so Kernova can't sign in to it. Either open ${root}, copy the unified key, and run: kernova connect freellmapi --url ${root}\n` +
          `or start fresh (this deletes the keys saved in it): docker rm -f ${name} && docker volume rm ${name}-data`
        : `Couldn't sign in to FreeLLMAPI (HTTP ${login.status}).`,
    );
  }
  const { token } = await login.json() as { token?: string };
  return fetchUnifiedKey(root, token ?? '', fetchFn);
}

/** The unified key, read with a dashboard session token */
async function fetchUnifiedKey(root: string, token: string, fetchFn: FetchFn): Promise<string> {
  const keyResponse = await fetchFn(`${root}/api/settings/api-key`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!keyResponse.ok) throw new Error(`Couldn't read FreeLLMAPI's unified key (HTTP ${keyResponse.status}).`);
  const { apiKey } = await keyResponse.json() as { apiKey?: string };
  if (!apiKey) throw new Error("FreeLLMAPI didn't return its unified key.");
  return apiKey;
}

/**
 * The desktop app's unified key, read the way a browser tab on this computer signs in to its
 * dashboard (FreeLLMAPI allows that sign-in only from this computer). Undefined when the instance
 * isn't the desktop app or refuses.
 */
export async function readDesktopKey(root: string, options: { fetch?: FetchFn } = {}): Promise<string | undefined> {
  const fetchFn = options.fetch ?? fetch;
  try {
    const session = await fetchFn(`${rootUrl(root)}/api/auth/desktop-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(5000),
    });
    if (!session.ok) return undefined;
    const { token } = await session.json() as { token?: string };
    if (!token) return undefined;
    return await fetchUnifiedKey(rootUrl(root), token, fetchFn);
  } catch {
    return undefined;
  }
}

/** Adds "freellmapi:auto" to a KERNOVA_FALLBACKS value, once */
export function withFreeFallback(current: string | undefined, entry = 'freellmapi:auto'): string {
  const parts = (current ?? '').split(',').map(p => p.trim()).filter(Boolean);
  if (!parts.some(p => p.startsWith('freellmapi:') || p === 'freellmapi')) parts.push(entry);
  return parts.join(',');
}
