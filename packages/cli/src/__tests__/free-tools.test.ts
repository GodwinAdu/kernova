import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  connectTool,
  connectedTools,
  disconnectTool,
  findTool,
  readLedger,
  type ToolContext,
} from '../free-tools.js';
import { parseToolArgs, pickTools, quoteForCmd, resolveTools } from '../commands/free-connect.js';

let home: string;
let ctx: ToolContext;
const tool = (id: string) => findTool(id)!;
const read = (...parts: string[]) => readFileSync(join(home, ...parts), 'utf-8');

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'kernova-free-tools-'));
  ctx = { home, env: { PATH: '' }, base: 'http://127.0.0.1:4141', token: 'kernova' };
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe('kernova free connect: Claude Code', () => {
  it('adds the two settings, keeps the rest, and disconnect puts back the old values', () => {
    mkdirSync(join(home, '.claude'));
    const before = { theme: 'dark', env: { ANTHROPIC_BASE_URL: 'https://old.example', OTHER: '1' } };
    writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify(before, null, 2));

    const result = connectTool(tool('claude'), ctx);
    const after = JSON.parse(read('.claude', 'settings.json'));
    expect(after).toEqual({ theme: 'dark', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:4141', OTHER: '1', ANTHROPIC_AUTH_TOKEN: 'kernova' } });
    expect(result.backups).toHaveLength(1);
    expect(JSON.parse(readFileSync(result.backups[0], 'utf-8'))).toEqual(before);
    expect(connectedTools(home).map(c => c.tool.id)).toEqual(['claude']);

    expect(disconnectTool('claude', home)).toEqual([]);
    expect(JSON.parse(read('.claude', 'settings.json'))).toEqual(before);
    expect(connectedTools(home)).toEqual([]);
    expect(disconnectTool('claude', home)).toBeNull();
  });

  it('creates the file when there is none, and removes it again', () => {
    connectTool(tool('claude'), ctx);
    expect(JSON.parse(read('.claude', 'settings.json')).env.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:4141');
    disconnectTool('claude', home);
    expect(existsSync(join(home, '.claude', 'settings.json'))).toBe(false);
  });

  it('leaves a setting someone changed since alone', () => {
    connectTool(tool('claude'), ctx);
    const file = join(home, '.claude', 'settings.json');
    const data = JSON.parse(readFileSync(file, 'utf-8'));
    data.env.ANTHROPIC_BASE_URL = 'https://mine.example';
    writeFileSync(file, JSON.stringify(data));
    const notes = disconnectTool('claude', home)!;
    expect(notes.join(' ')).toMatch(/env.ANTHROPIC_BASE_URL .* changed since/);
    expect(JSON.parse(readFileSync(file, 'utf-8')).env).toEqual({ ANTHROPIC_BASE_URL: 'https://mine.example' });
  });

  it('connecting again keeps the original values for undo, and follows a new port', () => {
    mkdirSync(join(home, '.claude'));
    writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ env: { ANTHROPIC_AUTH_TOKEN: 'sk-real' } }));
    connectTool(tool('claude'), ctx);
    const again = connectTool(tool('claude'), { ...ctx, base: 'http://127.0.0.1:5000' });
    expect(again.reconnected).toBe(true);
    expect(JSON.parse(read('.claude', 'settings.json')).env.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:5000');
    expect(readLedger(home).connections.claude.base).toBe('http://127.0.0.1:5000');
    disconnectTool('claude', home);
    expect(JSON.parse(read('.claude', 'settings.json'))).toEqual({ env: { ANTHROPIC_AUTH_TOKEN: 'sk-real' } });
  });

  it('refuses a settings file with comments and changes nothing', () => {
    mkdirSync(join(home, '.claude'));
    writeFileSync(join(home, '.claude', 'settings.json'), '{ // mine\n}');
    expect(() => connectTool(tool('claude'), ctx)).toThrow(/plain JSON/);
    expect(read('.claude', 'settings.json')).toBe('{ // mine\n}');
    expect(connectedTools(home)).toEqual([]);
  });
});

describe('kernova free connect: the other tools', () => {
  it('Codex: model settings above the first table, a provider at the end, all undone', () => {
    mkdirSync(join(home, '.codex'));
    const before = '# mine\nmodel = "gpt-5"\nnotify = ["x"]\n\n[profiles.a]\nmodel = "o3"\n';
    writeFileSync(join(home, '.codex', 'config.toml'), before);
    connectTool(tool('codex'), ctx);
    expect(read('.codex', 'config.toml')).toBe('model_provider = "kernova"\n# mine\nmodel = "free"\nnotify = ["x"]\n\n[profiles.a]\nmodel = "o3"\n'
      + '# kernova free: start\n[model_providers.kernova]\nname = "Kernova free"\nbase_url = "http://127.0.0.1:4141/v1"\nwire_api = "responses"\nexperimental_bearer_token = "kernova"\n# kernova free: end\n');
    connectTool(tool('codex'), { ...ctx, base: 'http://127.0.0.1:5000' });
    disconnectTool('codex', home);
    expect(read('.codex', 'config.toml')).toBe(before);
  });

  it('Codex: a new config is removed again; someone\'s own kernova provider is refused untouched', () => {
    connectTool(tool('codex'), ctx);
    disconnectTool('codex', home);
    expect(existsSync(join(home, '.codex', 'config.toml'))).toBe(false);
    const own = '[model_providers.kernova]\nname = "mine"\n';
    writeFileSync(join(home, '.codex', 'config.toml'), own);
    expect(() => connectTool(tool('codex'), ctx)).toThrow(/already has its own/);
    expect(read('.codex', 'config.toml')).toBe(own);
  });

  it('Continue: adds a model to the list in the list\'s own indent, and takes only that out', () => {
    mkdirSync(join(home, '.continue'));
    const before = 'name: Mine\nversion: 1.0.0\nschema: v1\nmodels:\n- name: GPT\n  provider: openai\n  model: gpt-4o\ncontext:\n- provider: code\n';
    writeFileSync(join(home, '.continue', 'config.yaml'), before);
    connectTool(tool('continue'), ctx);
    const yaml = read('.continue', 'config.yaml');
    expect(yaml).toContain('models:\n# kernova free: start\n- name: Kernova free\n  provider: openai\n  model: free\n  apiBase: "http://127.0.0.1:4141/v1"');
    expect(yaml).toContain('- name: GPT');
    disconnectTool('continue', home);
    expect(read('.continue', 'config.yaml')).toBe(before);
  });

  it('Continue: a new config gets a whole file, removed on disconnect; the old config.json is refused', () => {
    connectTool(tool('continue'), ctx);
    expect(read('.continue', 'config.yaml')).toMatch(/^# kernova free: start\nname: Local Config\nversion: 1.0.0\nschema: v1\nmodels:\n {2}- name: Kernova free/);
    disconnectTool('continue', home);
    expect(existsSync(join(home, '.continue', 'config.yaml'))).toBe(false);

    writeFileSync(join(home, '.continue', 'config.json'), '{}');
    expect(() => connectTool(tool('continue'), ctx)).toThrow(/config\.json/);
  });

  it('OpenCode: a kernova provider and the default model, under XDG_CONFIG_HOME when set', () => {
    const xdg = join(home, 'xdg');
    const c = { ...ctx, env: { PATH: '', XDG_CONFIG_HOME: xdg } };
    mkdirSync(join(xdg, 'opencode'), { recursive: true });
    writeFileSync(join(xdg, 'opencode', 'opencode.json'), JSON.stringify({ model: 'anthropic/claude', provider: { mine: { npm: 'x' } } }));
    connectTool(tool('opencode'), c);
    const cfg = JSON.parse(readFileSync(join(xdg, 'opencode', 'opencode.json'), 'utf-8'));
    expect(cfg.model).toBe('kernova/free');
    expect(cfg.provider.mine).toEqual({ npm: 'x' });
    expect(cfg.provider.kernova.options).toEqual({ baseURL: 'http://127.0.0.1:4141/v1', apiKey: 'kernova' });
    expect(Object.keys(cfg.provider.kernova.models)).toEqual(['free', 'free:fast', 'free:tools', 'free:vision']);
    disconnectTool('opencode', home);
    expect(JSON.parse(readFileSync(join(xdg, 'opencode', 'opencode.json'), 'utf-8'))).toEqual({ model: 'anthropic/claude', provider: { mine: { npm: 'x' } } });
  });

  it('Aider: three top-level settings, old lines restored', () => {
    const before = '# my aider\nmodel: gpt-4o\ndark-mode: true\n';
    writeFileSync(join(home, '.aider.conf.yml'), before);
    connectTool(tool('aider'), ctx);
    expect(read('.aider.conf.yml')).toBe('# my aider\nmodel: "openai/free"\ndark-mode: true\nopenai-api-base: "http://127.0.0.1:4141/v1"\nopenai-api-key: "kernova"\n');
    disconnectTool('aider', home);
    expect(read('.aider.conf.yml')).toBe(before);
  });

  it('keeps Windows line endings', () => {
    const before = 'model: gpt-4o\r\ndark-mode: true\r\n';
    writeFileSync(join(home, '.aider.conf.yml'), before);
    connectTool(tool('aider'), ctx);
    expect(read('.aider.conf.yml').replace(/\r\n/g, '')).not.toContain('\n');
    disconnectTool('aider', home);
    expect(read('.aider.conf.yml')).toBe(before);
  });

  it('Cline: a kernova provider, selected, with the other providers kept', () => {
    const file = join(home, '.cline', 'data', 'settings', 'providers.json');
    mkdirSync(join(home, '.cline', 'data', 'settings'), { recursive: true });
    const before = { version: 1, lastUsedProvider: 'anthropic', providers: { anthropic: { settings: { provider: 'anthropic' } } } };
    writeFileSync(file, JSON.stringify(before));
    connectTool(tool('cline'), ctx);
    const after = JSON.parse(readFileSync(file, 'utf-8'));
    expect(after.lastUsedProvider).toBe('kernova');
    expect(after.providers.anthropic).toEqual(before.providers.anthropic);
    expect(after.providers.kernova.settings).toMatchObject({ protocol: 'openai-chat', model: 'free', baseUrl: 'http://127.0.0.1:4141/v1' });
    disconnectTool('cline', home);
    expect(JSON.parse(readFileSync(file, 'utf-8'))).toEqual(before);
  });

  it('Cline: its entry is removed also after Cline has rewritten the file', () => {
    connectTool(tool('cline'), ctx);
    const file = join(home, '.cline', 'data', 'settings', 'providers.json');
    const { version, providers, lastUsedProvider } = JSON.parse(readFileSync(file, 'utf-8'));
    const { settings, ...rest } = providers.kernova;
    writeFileSync(file, JSON.stringify({ modes: {}, lastUsedProvider, providers: { kernova: { ...rest, updatedAt: 'later', settings } }, version }));
    expect(disconnectTool('cline', home)).toEqual([]);
    expect(JSON.parse(readFileSync(file, 'utf-8'))).toEqual({ modes: {} });
  });

  it('finds tools by their settings folder', () => {
    expect(tool('claude').installed(ctx)).toBe(false);
    mkdirSync(join(home, '.claude'));
    expect(tool('claude').installed(ctx)).toBe(true);
    expect(readdirSync(home)).toEqual(['.claude']);
  });
});

describe('kernova free connect: arguments', () => {
  it('reads names, --all, --port; run passes the rest to the tool', () => {
    expect(parseToolArgs('connect', ['claude', 'aider', '--port', '5000'], {})).toMatchObject({ names: ['claude', 'aider'], port: 5000 });
    expect(parseToolArgs('connect', ['--all'], { KERNOVA_FREE_PORT: '4200' })).toMatchObject({ all: true, port: 4200 });
    expect(parseToolArgs('run', ['--profile', 'fast', 'claude', '--resume', '-p', 'hi'], {})).toMatchObject({ names: ['claude'], profile: 'fast', rest: ['--resume', '-p', 'hi'] });
    expect(() => parseToolArgs('connect', ['--nope'], {})).toThrow(/Unknown option/);
  });

  it('knows tools by alias and explains Cursor', () => {
    expect(resolveTools(['Claude-Code', 'cn']).map(t => t.id)).toEqual(['claude', 'continue']);
    expect(() => resolveTools(['cursor'])).toThrow(/own servers/);
    expect(() => resolveTools(['vim'])).toThrow(/Known: claude, codex, continue, opencode, aider, cline/);
  });

  it('picks from the prompt by number or name; Enter takes the found ones', () => {
    const all = ['claude', 'continue', 'opencode', 'aider', 'cline'].map(tool);
    const found = [tool('claude'), tool('aider')];
    expect(pickTools('', all, found)).toEqual(found);
    expect(pickTools('all', all, found)).toEqual(found);
    expect(pickTools('2, opencode 2', all, found).map(t => t.id)).toEqual(['continue', 'opencode']);
  });

  it('quotes arguments for cmd.exe', () => {
    expect(quoteForCmd('--resume')).toBe('--resume');
    expect(quoteForCmd('say "hi" now')).toBe('"say ""hi"" now"');
  });
});
