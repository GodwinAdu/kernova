/**
 * The Kernova Cloud commands (whoami, projects, logs, deployments, rollback, restart, env) against
 * a fake Cloud: what they ask for, what they print, and how they handle refusals and blips.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  cloudSession, CloudError, credentialsFile, DEFAULT_CLOUD_URL, getCredentials, LEGACY_CLOUD_URL, legacyCloudUrlNote, saveCredentials,
  type CloudSession,
} from '../cloud.js';
import {
  handleDeployments, handleEnv, handleLogs, handleProjects, handleRestart, handleRollback, handleWhoami,
  parseArgs, previousDeployment, timeArg,
} from '../commands/cloud.js';

type Seen = { method: string; url: string; auth?: string; body?: unknown };
type Answer = { status?: number; body: unknown };

let server: Server;
let session: CloudSession;
let seen: Seen[] = [];
let answer: (req: Seen) => Answer = () => ({ status: 404, body: { error: 'Not found' } });
let printed: string[] = [];
const home = mkdtempSync(join(tmpdir(), 'kernova-cloud-cli-'));

beforeAll(async () => {
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      const entry: Seen = { method: req.method ?? 'GET', url: req.url ?? '', auth: req.headers.authorization, ...(raw && { body: JSON.parse(raw) }) };
      seen.push(entry);
      const { status = 200, body } = answer(entry);
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    });
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as { port: number };
  session = { apiKey: 'kn_live_test', cloudUrl: `http://127.0.0.1:${port}` };
});
afterAll(() => {
  server.close();
  rmSync(home, { recursive: true, force: true });
});
beforeEach(() => {
  seen = [];
  printed = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => { printed.push(args.join(' ')); });
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => { printed.push(args.join(' ')); });
});
afterEach(() => vi.restoreAllMocks());

const out = () => printed.join('\n');

describe('arguments', () => {
  it('reads flags, their values and the words between them', () => {
    expect(parseArgs(['--since', '1h', '-f', 'API=1', '--project=shop', '-p', 'blog'], ['since', 'project', 'p'])).toEqual({
      flags: { since: '1h', f: true, project: 'shop', p: 'blog' },
      words: ['API=1'],
    });
    expect(() => parseArgs(['--since'], ['since'])).toThrow('--since needs a value');
  });

  it('turns 30m, 2h, 7d and dates into times, and refuses the rest', () => {
    const now = Date.parse('2026-12-03T12:00:00Z');
    expect(timeArg('30m', now)).toBe('2026-12-03T11:30:00.000Z');
    expect(timeArg('2h', now)).toBe('2026-12-03T10:00:00.000Z');
    expect(timeArg('7d', now)).toBe('2026-11-26T12:00:00.000Z');
    expect(timeArg('2026-12-01T10:00:00Z', now)).toBe('2026-12-01T10:00:00.000Z');
    expect(() => timeArg('yesterday', now)).toThrow(/isn't a time/);
  });
});

describe('the key', () => {
  it('is KERNOVA_CLOUD_TOKEN when set, else the saved login, kept readable only by you', () => {
    const env = { KERNOVA_HOME: home } as NodeJS.ProcessEnv;
    const before = process.env.KERNOVA_HOME;
    process.env.KERNOVA_HOME = home;
    try {
      expect(cloudSession(env)).toBeNull();
      saveCredentials({ apiKey: 'kn_live_saved', cloudUrl: 'https://cloud.example/', createdAt: '2026-12-03T00:00:00Z' });
      expect(getCredentials()?.apiKey).toBe('kn_live_saved');
      if (process.platform !== 'win32') expect(statSync(credentialsFile()).mode & 0o777).toBe(0o600);
      expect(cloudSession(env)).toEqual({ apiKey: 'kn_live_saved', cloudUrl: 'https://cloud.example' });
      expect(cloudSession({ ...env, KERNOVA_CLOUD_TOKEN: ' kn_live_ci ', KERNOVA_CLOUD_URL: 'https://other.example' })).toEqual({ apiKey: 'kn_live_ci', cloudUrl: 'https://other.example' });
    } finally {
      if (before === undefined) delete process.env.KERNOVA_HOME;
      else process.env.KERNOVA_HOME = before;
    }
  });

  it("defaults to www.kernovacloud.com, moves a login saved with the old address, and points out the old variable", () => {
    expect(DEFAULT_CLOUD_URL).toBe('https://www.kernovacloud.com');
    const before = process.env.KERNOVA_HOME;
    process.env.KERNOVA_HOME = mkdtempSync(join(home, 'legacy-'));
    try {
      expect(legacyCloudUrlNote({})).toBeNull();
      expect(legacyCloudUrlNote({ KERNOVA_CLOUD_URL: `${LEGACY_CLOUD_URL}/` })).toMatch(/^KERNOVA_CLOUD_URL has Kernova Cloud's old address/);
      expect(legacyCloudUrlNote({ KERNOVA_CLOUD_URL: DEFAULT_CLOUD_URL })).toBeNull();
      saveCredentials({ apiKey: 'kn_live_old', cloudUrl: `${LEGACY_CLOUD_URL}/`, createdAt: '2026-12-03T00:00:00Z' });
      const moved = { apiKey: 'kn_live_old', cloudUrl: DEFAULT_CLOUD_URL, createdAt: '2026-12-03T00:00:00Z' };
      expect(getCredentials()).toEqual(moved);
      expect(JSON.parse(readFileSync(credentialsFile(), 'utf-8'))).toEqual(moved);
      // Another Cloud address (staging, self-hosted) is left alone
      saveCredentials({ ...moved, cloudUrl: 'https://staging.example.com' });
      expect(getCredentials()?.cloudUrl).toBe('https://staging.example.com');
    } finally {
      if (before === undefined) delete process.env.KERNOVA_HOME;
      else process.env.KERNOVA_HOME = before;
    }
  });

  it('is sent on every request, and a refused one says how to fix it', async () => {
    answer = () => ({ status: 401, body: { error: 'Unauthorized' } });
    await expect(handleWhoami([], session)).rejects.toThrow(/Unauthorized\. The key is missing, wrong, deleted or expired: run "kernova login" again/);
    expect(seen[0]).toMatchObject({ method: 'GET', url: '/api/v1/me', auth: 'Bearer kn_live_test' });
  });

  it("says when Cloud can't be reached", async () => {
    await expect(handleWhoami([], { apiKey: 'k', cloudUrl: 'http://127.0.0.1:1' })).rejects.toMatchObject({ status: 0, message: expect.stringMatching(/Can't reach Kernova Cloud/) });
  });
});

describe('whoami and projects', () => {
  it('whoami shows the person, the key and where it works', async () => {
    answer = () => ({ body: { user: { email: 'dev@example.com', name: 'Dev' }, key: { name: 'CI', prefix: 'kn_live_ab12', scope: 'deploy', workspace: 'w1', expiresAt: null }, workspaces: [{ id: 'w1', name: 'Acme', role: 'MEMBER' }] } });
    await handleWhoami([], session);
    expect(out()).toContain('Dev <dev@example.com>');
    expect(out()).toContain('Key CI (kn_live_ab12…): deploy scope, in Acme');
    expect(out()).toContain('Acme: acts as member');
  });

  it('projects lists them, or says how to make one', async () => {
    answer = () => ({ body: { projects: [{ id: 'p1', name: 'shop', status: 'ACTIVE', latestDeploy: { status: 'SUCCESS', url: 'https://shop.kernova.site', createdAt: new Date().toISOString() } }] } });
    await handleProjects([], session);
    expect(out()).toMatch(/shop\s+success \d+s ago\s+https:\/\/shop\.kernova\.site/);
    answer = () => ({ body: { projects: [] } });
    await handleProjects([], session);
    expect(out()).toContain('kernova deploy');
  });
});

describe('logs', () => {
  const line = (time: string, message: string, stream = 'out') => ({ time, stream, message });

  it('asks for the project named, with the range and search, and prints oldest first', async () => {
    answer = () => ({ body: { logs: [line('2026-12-03T10:00:00.1Z', 'started'), line('2026-12-03T10:00:01Z', 'boom', 'err')], cursor: '2026-12-03T10:00:01Z' } });
    await handleLogs(['-p', 'My Shop', '--tail', '50', '--search', 'o', '--since', '2026-12-03T09:00:00Z'], session);
    const url = new URL(seen[0].url, 'http://x');
    expect(url.pathname).toBe('/api/v1/projects/My%20Shop/logs');
    expect(Object.fromEntries(url.searchParams)).toEqual({ tail: '50', q: 'o', since: '2026-12-03T09:00:00.000Z' });
    expect(printed).toEqual(['2026-12-03 10:00:00  started', '2026-12-03 10:00:01  err boom']);
  });

  it('-f asks only for what came after the last line, rides out a blip, and stops on Ctrl+C', async () => {
    const stop = new AbortController();
    let call = 0;
    answer = () => {
      call++;
      if (call === 1) return { body: { logs: [line('2026-12-03T10:00:00Z', 'one')], cursor: '2026-12-03T10:00:00Z' } };
      if (call === 2) return { status: 502, body: { error: "Couldn't reach the Kernova host" } };
      if (call === 3) return { body: { logs: [line('2026-12-03T10:00:05Z', 'two')], cursor: '2026-12-03T10:00:05Z' } };
      if (call === 4) return { body: { logs: [], cursor: '2026-12-03T10:00:05Z' } };
      stop.abort();
      return { body: { logs: [], cursor: null } };
    };
    await handleLogs(['-p', 'shop', '-f'], session, { signal: stop.signal, everyMs: 5 });
    const afters = seen.slice(1).map(s => new URL(s.url, 'http://x').searchParams.get('after'));
    expect(afters.slice(0, 4)).toEqual(['2026-12-03T10:00:00Z', '2026-12-03T10:00:00Z', '2026-12-03T10:00:05Z', '2026-12-03T10:00:05Z']);
    expect(printed.filter(p => !p.includes('⚠') && !p.includes('→'))).toEqual(['2026-12-03 10:00:00  one', '2026-12-03 10:00:05  two']);
    expect(out()).toContain("Couldn't reach the Kernova host Trying again");
  });

  it('-f stops for good on a refusal, like a revoked key or a deleted project', async () => {
    let call = 0;
    answer = () => (++call === 1 ? { body: { logs: [], cursor: null } } : { status: 404, body: { error: 'Project not found' } });
    await expect(handleLogs(['-p', 'shop', '-f'], session, { everyMs: 5 })).rejects.toThrow('Project not found');
  });

  it("says a project with nothing deployed has no logs, and -f can't have --until", async () => {
    answer = () => ({ status: 409, body: { error: "This project hasn't been deployed yet" } });
    await expect(handleLogs(['-p', 'shop'], session)).rejects.toThrow(/shop has no logs yet/);
    await expect(handleLogs(['-p', 'shop', '-f', '--until', '1h'], session)).rejects.toThrow(/can't have --until/);
  });
});

describe('deployments, rollback and restart', () => {
  const at = new Date().toISOString();
  const dep = (id: string, status: string, live: boolean | null, kept: boolean | null) => ({ id, status, createdAt: at, commitHash: null, commitMsg: `msg ${id}`, url: null, live, kept });

  it('lists deployments with the live one marked', async () => {
    answer = () => ({ body: { deployments: [dep('d3', 'FAILED', false, false), dep('d2', 'SUCCESS', true, true), dep('d1', 'SUCCESS', false, true)] } });
    await handleDeployments(['-p', 'shop', '--limit', '5'], session);
    expect(seen[0].url).toBe('/api/v1/projects/shop/deployments?limit=5');
    expect(out()).toMatch(/●\s+d2\s+success/);
    expect(out()).toContain('● live now');
  });

  it('goes back to the newest kept deployment older than the live one', () => {
    expect(previousDeployment([dep('d4', 'SUCCESS', false, true), dep('d3', 'SUCCESS', true, true), dep('d2', 'FAILED', false, false), dep('d1', 'SUCCESS', false, true)])?.id).toBe('d1');
    expect(previousDeployment([dep('d2', 'SUCCESS', true, true), dep('d1', 'SUCCESS', false, false)])).toBeNull();
    expect(previousDeployment([dep('d1', 'SUCCESS', null, null)])).toBeNull();
  });

  it('rollback without an id picks the one before; with an id, that one', async () => {
    answer = s => (s.method === 'GET' ? { body: { deployments: [dep('d2', 'SUCCESS', true, true), dep('d1', 'SUCCESS', false, true)] } } : { body: { live: 'd1' } });
    await handleRollback(['-p', 'shop'], session);
    expect(seen.map(s => `${s.method} ${s.url}`)).toEqual(['GET /api/v1/projects/shop/deployments?limit=50', 'POST /api/v1/projects/shop/deployments/d1/rollback']);
    seen = [];
    await handleRollback(['dX', '-p', 'shop'], session);
    expect(seen.map(s => `${s.method} ${s.url}`)).toEqual(['POST /api/v1/projects/shop/deployments/dX/rollback']);
  });

  it("rollback won't guess when the host didn't say what's live, or there's nothing before", async () => {
    answer = () => ({ body: { deployments: [dep('d1', 'SUCCESS', null, null)] } });
    await expect(handleRollback(['-p', 'shop'], session)).rejects.toThrow(/Give a deployment id/);
    answer = () => ({ body: { deployments: [dep('d1', 'SUCCESS', true, true)] } });
    await expect(handleRollback(['-p', 'shop'], session)).rejects.toThrow(/no earlier deployment/);
    expect(seen.every(s => s.method === 'GET')).toBe(true);
  });

  it('restart asks once', async () => {
    answer = () => ({ body: { restarted: true } });
    await handleRestart(['-p', 'shop'], session);
    expect(seen).toMatchObject([{ method: 'POST', url: '/api/v1/projects/shop/restart' }]);
  });
});

describe('env', () => {
  const changed = (over: object = {}) => ({ body: { set: [], removed: [], notFound: [], applied: true, ...over } });

  it('ls shows names and where each is set, never values', async () => {
    answer = () => ({ body: { envVars: [{ key: 'API_URL', updatedAt: new Date().toISOString(), inProduction: true, inPreview: true, hasPreviewValue: true }] } });
    await handleEnv(['ls', '-p', 'shop'], session);
    expect(out()).toMatch(/API_URL\s+production, preview \(own value\)/);
    expect(out()).toContain('Values are never shown');
  });

  it('set sends every change at once (one restart), from words and a file', async () => {
    const file = join(home, '.env.production');
    writeFileSync(file, 'FROM_FILE=1\nAPI_URL=old\n');
    answer = s => changed({ set: Object.keys((s.body as { set: object }).set) });
    await handleEnv(['set', 'API_URL=https://api.example.com/?a=b', 'EMPTYISH==x', '--file', file, '--production', '-p', 'shop'], session);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      method: 'PATCH',
      url: '/api/v1/projects/shop/env',
      body: { set: { FROM_FILE: '1', API_URL: 'https://api.example.com/?a=b', EMPTYISH: '=x' }, environments: ['production'] },
    });
    expect(out()).toContain('The running app restarted with the change.');
  });

  it('set takes a value piped in, so it stays out of shell history', async () => {
    answer = () => changed({ set: ['TOKEN'], applied: false });
    await handleEnv(['set', 'TOKEN', '-p', 'shop'], session, async () => 's3cret');
    expect(seen[0].body).toEqual({ set: { TOKEN: 's3cret' } });
    expect(out()).toContain('Saved. The next deploy uses it.');
    await expect(handleEnv(['set', 'TOKEN', '-p', 'shop'], session, async () => null)).rejects.toThrow(/Give TOKEN a value/);
  });

  it('rm removes in one request, and says which were never set', async () => {
    answer = () => changed({ removed: ['OLD'], notFound: ['TYPO'], warning: "Saved, but the running app didn't restart with it: host down" });
    await handleEnv(['rm', 'OLD', 'TYPO', '-p', 'shop'], session);
    expect(seen[0]).toMatchObject({ method: 'PATCH', body: { remove: ['OLD', 'TYPO'] } });
    expect(out()).toContain('Removed OLD');
    expect(out()).toContain("TYPO wasn't set");
    expect(out()).toContain("didn't restart with it: host down");
  });

  it('refuses what it can tell is wrong before asking Cloud', async () => {
    await expect(handleEnv(['set', '-p', 'shop'], session)).rejects.toThrow(/Nothing to set/);
    await expect(handleEnv(['set', 'A=1', '--production', '--preview', '-p', 'shop'], session)).rejects.toThrow(/not both/);
    await expect(handleEnv(['rm', '-p', 'shop'], session)).rejects.toThrow(/Name the variables/);
    await expect(handleEnv(['pull', '-p', 'shop'], session)).rejects.toBeInstanceOf(CloudError);
    expect(seen).toHaveLength(0);
  });
});
