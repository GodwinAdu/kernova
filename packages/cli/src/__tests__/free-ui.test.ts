import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { request } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clientName, startFreeServer, type FreeServer } from '../commands/free.js';
import { fromThisComputer, KEY_NAMES, type KeyCheck } from '../free-ui.js';
import { freePage } from '../free-page.js';

const port = 20000 + Math.floor(Math.random() * 20000);
const kept = { ...process.env };
let home: string;
let server: FreeServer;
let code: string;
let answer: KeyCheck = { ok: true, ms: 5 };
const checked: string[] = [];
const envFile = () => join(home, '.kernova', '.env');

/** node:http, since fetch won't send a made-up Host or Origin */
function call(path: string, { body, headers = {}, method }: { body?: unknown; headers?: Record<string, string>; method?: string } = {}) {
  return new Promise<{ status: number; headers: Record<string, unknown>; text: string; json: any }>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: method ?? (body ? 'POST' : 'GET'), headers }, res => {
      let text = '';
      res.on('data', d => { text += d; });
      res.on('end', () => {
        let json;
        try { json = JSON.parse(text); } catch { /* a page */ }
        resolve({ status: res.statusCode!, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}
const mine = (extra: Record<string, string> = {}) => ({ 'x-kernova-ui': code, ...extra });

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'kernova-free-ui-'));
  for (const name of KEY_NAMES) delete process.env[name];
  Object.assign(process.env, { USERPROFILE: home, HOME: home, PATH: '', KERNOVA_FREE_MODELS_UPDATE: 'off', CEREBRAS_API_KEY: 'csk-from-the-shell-9999' });
  for (const name of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'XDG_CONFIG_HOME', 'CLINE_DIR']) delete process.env[name];
  server = await startFreeServer({ port, host: '127.0.0.1', profile: 'smart' }, {
    log: false,
    checkKey: async provider => { checked.push(provider); return answer; },
  });
  code = server.page.split('/open/')[1];
});
afterAll(async () => {
  await server.close();
  for (const name of Object.keys(process.env)) if (!(name in kept)) delete process.env[name];
  Object.assign(process.env, kept);
  // Windows keeps the open database file; the system clears its temp folder
  try { rmSync(home, { recursive: true, force: true }); } catch { /* still open */ }
});
beforeEach(() => { answer = { ok: true, ms: 5 }; });

describe('who may use the page', () => {
  it('serves it to a browser, locked down, without its code; tools still get JSON', async () => {
    const page = await call('/', { headers: { accept: 'text/html' } });
    expect(page.status).toBe(200);
    expect(page.text).toContain('<title>Kernova free</title>');
    expect(page.text).not.toContain(code);
    expect(String(page.headers['content-security-policy'])).toMatch(/default-src 'none'.*frame-ancestors 'none'/);
    expect((await call('/')).json).toMatchObject({ status: 'ok', name: 'kernova free' });
  });

  it('needs the code of this start', async () => {
    expect((await call('/ui/state')).status).toBe(403);
    expect((await call('/ui/state', { headers: { 'x-kernova-ui': 'x'.repeat(code.length) } })).status).toBe(403);
    expect((await call('/ui/state', { headers: mine() })).status).toBe(200);
  });

  it('turns away other sites, and a domain pointed at this computer, even with the code', async () => {
    expect((await call('/ui/state', { headers: mine({ origin: 'https://evil.example' }) })).status).toBe(403);
    expect((await call('/ui/state', { headers: mine({ host: `evil.example:${port}` }) })).status).toBe(403);
    expect((await call('/', { headers: { accept: 'text/html', host: `evil.example:${port}` } })).status).toBe(403);
    expect((await call('/ui/state', { headers: mine({ origin: `http://127.0.0.1:${port}` }) })).status).toBe(200);
  });

  it('lets only its own page use the models from a browser', async () => {
    const origin = `http://127.0.0.1:${port}`;
    expect((await call('/v1/models', { headers: { origin } })).status).toBe(403);
    expect((await call('/v1/models', { headers: mine({ origin }) })).status).toBe(200);
  });

  it('takes only requests from this computer', () => {
    const from = (remoteAddress: string, host = '127.0.0.1:4141') => fromThisComputer({ headers: { host }, socket: { remoteAddress } } as never);
    expect(from('127.0.0.1')).toBe(true);
    expect(from('::ffff:127.0.0.1', 'localhost:4141')).toBe(true);
    expect(from('192.168.1.20')).toBe(false);
    expect(from('127.0.0.1', '127.0.0.1.evil.example')).toBe(false);
  });
});

describe('keys', () => {
  const save = (values: Record<string, string>, provider = 'groq') => call('/ui/keys', { headers: mine(), body: { provider, values } });
  const groq = async () => (await call('/ui/state', { headers: mine() })).json.providers.find((p: { id: string }) => p.id === 'groq');

  it('tests a key, saves it, uses it at once, and never shows it again', async () => {
    mkdirSync(join(home, '.kernova'), { recursive: true });
    writeFileSync(envFile(), '# mine\nOTHER=1\n');
    expect((await groq()).ready).toBe(false);
    const saved = await save({ GROQ_API_KEY: ' gsk_secret_value_1234 ' });
    expect(saved.json).toMatchObject({ ok: true });
    expect(checked).toEqual(['groq']);
    expect(readFileSync(envFile(), 'utf-8')).toBe('# mine\nOTHER=1\n\nGROQ_API_KEY=gsk_secret_value_1234\n');
    const state = await call('/ui/state', { headers: mine() });
    expect(state.text).not.toContain('gsk_secret');
    expect(state.text).not.toContain('csk-from-the-shell');
    expect(await groq()).toMatchObject({ ready: true, env: [{ name: 'GROQ_API_KEY', from: 'here', ends: '1234' }] });
    expect(state.json.models.some((m: { provider: string }) => m.provider === 'groq')).toBe(true);
  });

  it('keeps the working key when the new one is refused, and hides a key a provider repeats', async () => {
    answer = { ok: false, refused: true, problem: 'Invalid key gsk_wrong_value_0000' };
    const res = await save({ GROQ_API_KEY: 'gsk_wrong_value_0000' });
    expect(res.json.ok).toBe(false);
    expect(res.text).toContain('(your key)');
    expect(res.text).not.toContain('gsk_wrong');
    expect(readFileSync(envFile(), 'utf-8')).toContain('gsk_secret_value_1234');
    expect((await groq()).env[0].ends).toBe('1234');
  });

  it('saves a key it could not test for another reason, and says so', async () => {
    answer = { ok: false, problem: 'busy' };
    expect((await save({ GROQ_API_KEY: 'gsk_other_value_5678' })).json).toMatchObject({ ok: true, warn: true });
    expect((await groq()).env[0].ends).toBe('5678');
  });

  it('refuses extra lines, unknown providers, and changing a key set in the environment', async () => {
    const before = readFileSync(envFile(), 'utf-8');
    expect((await save({ GROQ_API_KEY: 'gsk_x\nPATH=evil' })).status).toBe(400);
    expect((await save({ PATH: 'x' }, 'nope')).status).toBe(400);
    expect((await save({ CEREBRAS_API_KEY: 'csk_new_value_1111' }, 'cerebras')).json.error).toMatch(/set in your environment/);
    expect((await save({ GROQ_API_KEY: 'gsk_fine_value_2222', PATH: 'evil' })).json.ok).toBe(true);
    expect(readFileSync(envFile(), 'utf-8')).toBe(before.replace('gsk_other_value_5678', 'gsk_fine_value_2222'));
  });

  it('removes a key', async () => {
    expect((await call('/ui/keys/remove', { headers: mine(), body: { provider: 'groq' } })).json.ok).toBe(true);
    expect(readFileSync(envFile(), 'utf-8')).not.toContain('GROQ');
    expect(await groq()).toMatchObject({ ready: false });
  });
});

describe('tools and requests', () => {
  it('connects a tool and puts it back', async () => {
    const change = (action: string, id = 'claude') => call('/ui/tools', { headers: mine(), body: { id, action } });
    expect((await change('connect')).json.ok).toBe(true);
    const file = join(home, '.claude', 'settings.json');
    expect(JSON.parse(readFileSync(file, 'utf-8')).env.ANTHROPIC_BASE_URL).toBe(`http://127.0.0.1:${port}`);
    const tool = (await call('/ui/state', { headers: mine() })).json.tools.find((t: { id: string }) => t.id === 'claude');
    expect(tool).toMatchObject({ connected: true, files: ['~/.claude/settings.json'] });
    expect((await change('disconnect')).json.ok).toBe(true);
    expect(existsSync(file)).toBe(false);
    expect((await change('connect', 'vim')).status).toBe(400);
  });

  it('lists a request without what it asked', async () => {
    await call('/v1/chat/completions', { headers: { 'user-agent': 'codex_cli_rs/1.0' }, body: { model: 'free', messages: [{ role: 'wrong', content: 'private words' }] } });
    const state = await call('/ui/state', { headers: mine() });
    expect(state.json.activity[0]).toMatchObject({ who: 'Codex', status: 400, error: expect.stringContaining('role') });
    expect(state.text).not.toContain('private words');
  });

  it('names tools as people know them', () => {
    expect(['claude-cli/2.1 (external)', 'opencode/1.19', 'OpenAI/JS 6.1', ''].map(clientName)).toEqual(['Claude Code', 'OpenCode', 'OpenAI', 'client']);
  });
});

it('the page: its script parses and loads nothing from elsewhere', () => {
  const page = freePage('n0nce');
  const script = /<script nonce="n0nce">([\s\S]*)<\/script>/.exec(page)![1];
  expect(() => new Function(script)).not.toThrow();
  expect(page).not.toMatch(/(src|href)="https?:/);
  expect(script).not.toContain('innerHTML');
});
