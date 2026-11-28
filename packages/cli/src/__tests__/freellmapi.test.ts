/**
 * FreeLLMAPI from the CLI, against a fake FreeLLMAPI server: finding it, checking its key,
 * `kernova connect freellmapi` writing .env.local, and running it in Docker (with a fake docker).
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  checkFreeLLMAPIKey,
  containerName,
  findFreeLLMAPI,
  isFreeLLMAPI,
  sharedProviderKeys,
  startManagedFreeLLMAPI,
  withFreeFallback,
  type CommandRunner,
} from '../freellmapi.js';
import { parseEnv, setEnvValues } from '../env-file.js';
import { handleConnect } from '../commands/connect.js';

const UNIFIED_KEY = 'freellmapi-0123456789abcdef0123456789abcdef0123456789abcdef';

/** Answers like FreeLLMAPI: /api/ping, key-protected /v1/models, dashboard login and key */
function fakeFreeLLMAPI(admin = { email: 'kernova@kernova.local', password: '' }, options: { desktop?: boolean } = {}): Promise<{ server: Server; root: string; admin: typeof admin }> {
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      const json = (status: number, body: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (req.url === '/api/ping') return json(200, { status: 'ok', timestamp: new Date().toISOString() });
      if (req.url === '/v1/models') {
        return req.headers.authorization === `Bearer ${UNIFIED_KEY}`
          ? json(200, { object: 'list', data: [{ id: 'auto' }, { id: 'llama-3.3-70b-versatile' }] })
          : json(401, { error: { message: 'Invalid API key' } });
      }
      if (req.url === '/api/auth/login' && req.method === 'POST') {
        const { email, password } = JSON.parse(raw || '{}');
        return email === admin.email && password === admin.password
          ? json(200, { token: 'session-token', email })
          : json(401, { error: { message: 'Invalid email or password' } });
      }
      if (req.url === '/api/auth/desktop-session' && req.method === 'POST') {
        return options.desktop ? json(200, { token: 'session-token' }) : json(403, { error: { message: 'Desktop sign-in is only available on this computer.' } });
      }
      if (req.url === '/api/settings/api-key') {
        return req.headers.authorization === 'Bearer session-token' ? json(200, { apiKey: UNIFIED_KEY }) : json(401, {});
      }
      json(404, {});
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
    resolve({ server, root: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, admin });
  }));
}

let fake: Awaited<ReturnType<typeof fakeFreeLLMAPI>>;
const roots: string[] = [];
const tempProject = () => { const dir = mkdtempSync(join(tmpdir(), 'kernova-free-')); roots.push(dir); return dir; };

beforeAll(async () => { fake = await fakeFreeLLMAPI(); });
afterAll(async () => {
  await new Promise(resolve => fake.server.close(resolve));
  for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

describe('finding FreeLLMAPI and checking its key', () => {
  it('recognises FreeLLMAPI, and not other servers on its ports', async () => {
    expect(await isFreeLLMAPI(fake.root)).toBe(true);
    const other = createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"status":"ok"}'); });
    await new Promise<void>(r => other.listen(0, '127.0.0.1', r));
    // Answers /api/ping, but its /v1/models isn't a key-protected API
    expect(await isFreeLLMAPI(`http://127.0.0.1:${(other.address() as AddressInfo).port}`)).toBe(false);
    await new Promise(r => other.close(r));
  });

  it('finds the instance at a given address or FREELLMAPI_BASE_URL', async () => {
    expect(await findFreeLLMAPI({ url: `${fake.root}/v1/` })).toEqual({ root: fake.root, source: 'configured' });
    expect(await findFreeLLMAPI({ env: { FREELLMAPI_BASE_URL: `${fake.root}/v1` } })).toMatchObject({ root: fake.root });
    expect(await findFreeLLMAPI({ url: 'http://127.0.0.1:9' })).toBeUndefined();
  });

  it('checks the unified key', async () => {
    expect(await checkFreeLLMAPIKey(fake.root, UNIFIED_KEY)).toEqual({ ok: true, models: ['auto', 'llama-3.3-70b-versatile'] });
    expect(await checkFreeLLMAPIKey(fake.root, 'freellmapi-wrong')).toMatchObject({ ok: false, status: 401, message: 'Invalid API key' });
  });

  it('adds freellmapi:auto to KERNOVA_FALLBACKS once', () => {
    expect(withFreeFallback(undefined)).toBe('freellmapi:auto');
    expect(withFreeFallback('anthropic:claude-sonnet-5-5')).toBe('anthropic:claude-sonnet-5-5,freellmapi:auto');
    expect(withFreeFallback('freellmapi:llama')).toBe('freellmapi:llama');
  });
});

describe('kernova connect freellmapi', () => {
  it('saves the key, the address, and the free-model backup to .env.local, keeping what was there', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const projectRoot = tempProject();
    writeFileSync(join(projectRoot, '.env.local'), '# mine\nOPENAI_API_KEY=sk-real\nKERNOVA_FALLBACKS=anthropic:claude-sonnet-5-5\n');

    await handleConnect(['freellmapi', '--url', fake.root, '--key', UNIFIED_KEY], { projectRoot, env: {} });

    expect(process.exitCode).toBeUndefined();
    const saved = readFileSync(join(projectRoot, '.env.local'), 'utf-8');
    expect(saved).toContain('# mine\nOPENAI_API_KEY=sk-real\n');
    expect(parseEnv(saved)).toMatchObject({
      FREELLMAPI_API_KEY: UNIFIED_KEY,
      FREELLMAPI_BASE_URL: `${fake.root}/v1`,
      KERNOVA_FALLBACKS: 'anthropic:claude-sonnet-5-5,freellmapi:auto',
    });
  });

  it('asks for the key when none is given, and saves nothing when FreeLLMAPI rejects it', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const projectRoot = tempProject();
    let asked = 0;

    await handleConnect(['freellmapi', '--url', fake.root], { projectRoot, env: {}, askKey: async () => { asked++; return 'freellmapi-wrong'; } });

    expect(asked).toBe(1);
    expect(process.exitCode).toBe(1);
    expect(() => readFileSync(join(projectRoot, '.env.local'))).toThrow();
  });

  it("reads the desktop app's key itself, so nothing is copied by hand", async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const desktop = await fakeFreeLLMAPI(undefined, { desktop: true });
    const projectRoot = tempProject();
    try {
      await handleConnect(['freellmapi', '--url', desktop.root], { projectRoot, env: {}, askKey: async () => { throw new Error('should not ask'); } });
      expect(process.exitCode).toBeUndefined();
      expect(parseEnv(readFileSync(join(projectRoot, '.env.local'), 'utf-8')).FREELLMAPI_API_KEY).toBe(UNIFIED_KEY);
    } finally {
      await new Promise(r => desktop.server.close(r));
    }
  });

  it('only saves the connection with --as none', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const projectRoot = tempProject();
    await handleConnect(['freellmapi', '--url', fake.root, '--key', UNIFIED_KEY, '--as', 'none'], { projectRoot, env: {} });
    expect(parseEnv(readFileSync(join(projectRoot, '.env.local'), 'utf-8')).KERNOVA_FALLBACKS).toBeUndefined();
  });
});

describe('kernova dev --free (FreeLLMAPI in Docker)', () => {
  /** A fake docker CLI: `run` starts a fake FreeLLMAPI on the port it publishes */
  function fakeDocker(options: { installed?: boolean } = {}) {
    const calls: string[][] = [];
    const servers: Server[] = [];
    let container: 'none' | 'running' | 'stopped' = 'none';
    const state = { password: '' };
    const run: CommandRunner = async (command, args) => {
      calls.push([command, ...args]);
      if (options.installed === false) return { code: -1, stdout: '', stderr: 'spawn docker ENOENT' };
      const [sub] = args;
      if (sub === 'version') return { code: 0, stdout: '27.3.1\n', stderr: '' };
      if (sub === 'inspect') return container === 'none' ? { code: 1, stdout: '', stderr: 'No such object' } : { code: 0, stdout: container === 'running' ? 'true\n' : 'false\n', stderr: '' };
      if (sub === 'image') return { code: 0, stdout: '[]', stderr: '' };
      if (sub === 'rm') { container = 'none'; await Promise.all(servers.splice(0).map(s => new Promise(r => s.close(r)))); return { code: 0, stdout: '', stderr: '' }; }
      if (sub === 'run') {
        const envFile = args[args.indexOf('--env-file') + 1];
        const config = JSON.parse(parseEnv(readFileSync(envFile, 'utf-8')).FREEAPI_CONFIG_JSON);
        state.password = config.admin.password;
        const port = Number(args[args.indexOf('-p') + 1].split(':')[1]);
        const instance = await fakeFreeLLMAPI({ email: config.admin.email, password: config.admin.password });
        // Move the fake to the published port
        await new Promise(r => instance.server.close(r));
        await new Promise<void>(r => instance.server.listen(port, '127.0.0.1', r));
        servers.push(instance.server);
        container = 'running';
        return { code: 0, stdout: 'container-id\n', stderr: '' };
      }
      if (sub === 'stop') { container = 'stopped'; return { code: 0, stdout: '', stderr: '' }; }
      return { code: 0, stdout: '', stderr: '' };
    };
    const close = () => Promise.all(servers.map(s => new Promise(r => s.close(r))));
    return { run, calls, close, state };
  }

  it("starts FreeLLMAPI with the project's free-tier keys and reads its unified key", async () => {
    const projectRoot = tempProject();
    const docker = fakeDocker();
    const env = { GROQ_API_KEY: 'gsk_realgroqkey123', GEMINI_API_KEY: 'AIzaRealGeminiKey', OPENAI_API_KEY: 'sk-paid', CEREBRAS_API_KEY: 'your-cerebras-key' };

    try {
      const instance = await startManagedFreeLLMAPI({ projectRoot, env, run: docker.run, readyTimeoutMs: 5000 });

      expect(instance.apiKey).toBe(UNIFIED_KEY);
      expect(instance.baseUrl).toBe(`${instance.root}/v1`);
      expect(instance.sharedProviders).toEqual(['Google Gemini', 'Groq']);

      const runArgs = docker.calls.find(c => c[1] === 'run')!;
      expect(runArgs).toContain(containerName(projectRoot));
      expect(runArgs.join(' ')).toMatch(/-p 127\.0\.0\.1:\d+:3001/);
      // Secrets are in the env file, never on the command line
      expect(runArgs.join(' ')).not.toContain('gsk_realgroqkey123');
      expect(runArgs.join(' ')).not.toContain(docker.state.password);
      const envFile = parseEnv(readFileSync(join(projectRoot, 'kernova-data', 'freellmapi.env'), 'utf-8'));
      expect(envFile.ENCRYPTION_KEY).toMatch(/^[0-9a-f]{64}$/);
      // Kept out of git even when the project's .gitignore doesn't cover kernova-data
      expect(readFileSync(join(projectRoot, 'kernova-data', '.gitignore'), 'utf-8').split(/\r?\n/)).toEqual(expect.arrayContaining(['freellmapi.json', 'freellmapi.env']));
      expect(JSON.parse(envFile.FREEAPI_CONFIG_JSON).keys).toEqual([
        { platform: 'google', key: 'AIzaRealGeminiKey', label: 'kernova:GEMINI_API_KEY' },
        { platform: 'groq', key: 'gsk_realgroqkey123', label: 'kernova:GROQ_API_KEY' },
      ]);

      // Next run: the same container, untouched
      docker.calls.length = 0;
      expect((await startManagedFreeLLMAPI({ projectRoot, env, run: docker.run, readyTimeoutMs: 5000 })).apiKey).toBe(UNIFIED_KEY);
      expect(docker.calls.some(c => c[1] === 'run' || c[1] === 'rm')).toBe(false);

      // A new key in .env.local: the container is recreated with it (its data volume stays)
      docker.calls.length = 0;
      await startManagedFreeLLMAPI({ projectRoot, env: { ...env, MISTRAL_API_KEY: 'mistral-real-key' }, run: docker.run, readyTimeoutMs: 5000 });
      expect(docker.calls.map(c => c[1])).toEqual(expect.arrayContaining(['rm', 'run']));
      const volume = docker.calls.find(c => c[1] === 'run')!;
      expect(volume[volume.indexOf('-v') + 1]).toBe(`${containerName(projectRoot)}-data:/app/server/data`);

      await instance.stop();
      expect(docker.calls.at(-1)).toEqual(['docker', 'stop', containerName(projectRoot)]);
    } finally {
      await docker.close();
    }
  });

  it('says what to do when Docker is missing', async () => {
    await expect(startManagedFreeLLMAPI({ projectRoot: tempProject(), env: {}, run: fakeDocker({ installed: false }).run }))
      .rejects.toThrow(/Docker is not installed.*kernova connect freellmapi/s);
  });

  it('shares only real keys for established providers', () => {
    expect(sharedProviderKeys({ GROQ_API_KEY: 'gsk_live_abcdefgh', OPENROUTER_API_KEY: 'sk-...', HF_TOKEN: '<token>', DEEPSEEK_API_KEY: 'sk-deepseek-real' }))
      .toEqual([{ platform: 'groq', key: 'gsk_live_abcdefgh', label: 'kernova:GROQ_API_KEY', name: 'Groq' }]);
  });
});

describe('env files', () => {
  it('replaces, removes, and appends values, keeping comments and order', () => {
    const path = join(tempProject(), '.env.local');
    writeFileSync(path, '# keys\nA=1\nB="two words"\n\nC=3\n');
    setEnvValues(path, { B: 'changed', C: undefined, D: 'new value' }, 'Added by test');
    expect(readFileSync(path, 'utf-8')).toBe('# keys\nA=1\nB=changed\n\n# Added by test\nD="new value"\n');
    expect(parseEnv(readFileSync(path, 'utf-8'))).toEqual({ A: '1', B: 'changed', D: 'new value' });
  });
});
