/**
 * End-to-end tests for the framework server, against a stand-in for Ollama that records
 * every model request.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { createServer as createHttpServer, type Server } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type { AddressInfo } from 'node:net';
import { createServer } from './create-server.js';
import { KernovaClient } from '../../../client/src/index.js';

interface ChatRequest {
  model: string;
  stream?: boolean;
  messages: Array<{ role: string; content: string }>;
}

function startFakeOllama(): Promise<{ server: Server; url: string; requests: ChatRequest[] }> {
  const requests: ChatRequest[] = [];
  const server = createHttpServer((req, res) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      if (req.url === '/api/chat') {
        requests.push(body);
        // A model that's down, for failover tests
        if (body.model === 'broken-model') {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'model is overloaded' }));
          return;
        }
        // Load the brand-voice skill when the skill tools are offered (once per conversation)
        const loadSkill = (body.tools ?? []).find((t: any) => String(t.function?.name).includes('load_skill'));
        if (loadSkill && !body.messages.some((m: any) => m.role === 'tool')) {
          res.writeHead(200, { 'Content-Type': body.stream ? 'application/x-ndjson' : 'application/json' });
          res.end(JSON.stringify({
            message: { role: 'assistant', content: '', tool_calls: [{ function: { name: loadSkill.function.name, arguments: { name: 'brand-voice' } } }] },
            done: true, prompt_eval_count: 10, eval_count: 5,
          }) + (body.stream ? '\n' : ''));
          return;
        }
        // Call the notebook tool with the arguments a test chose (once per conversation)
        const notebook = (body.tools ?? []).find((t: any) => String(t.function?.name).includes('notebook'));
        if (notebook && !body.messages.some((m: any) => m.role === 'tool')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            message: { role: 'assistant', content: '', tool_calls: [{ function: { name: notebook.function.name, arguments: (globalThis as any).__notebookArgs } }] },
            done: true, prompt_eval_count: 10, eval_count: 5,
          }));
          return;
        }
        // Ask for a refund (a tool that needs a person's approval), once per conversation
        const refund = (body.tools ?? []).find((t: any) => String(t.function?.name).includes('refund'));
        if (refund && !body.messages.some((m: any) => m.role === 'tool')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            message: { role: 'assistant', content: '', tool_calls: [{ function: { name: refund.function.name, arguments: { amount: 20 } } }] },
            done: true, prompt_eval_count: 10, eval_count: 5,
          }));
          return;
        }
        // Call the test tool when it's offered and hasn't been called yet in this conversation
        const whoami = (body.tools ?? []).find((t: any) => String(t.function?.name).includes('whoami'));
        if (whoami && body.model !== 'chatty-model' && !body.messages.some((m: any) => m.role === 'tool')) {
          // Streamed replies are newline-delimited JSON, like Ollama's
          res.writeHead(200, { 'Content-Type': body.stream ? 'application/x-ndjson' : 'application/json' });
          res.end(JSON.stringify({
            message: { role: 'assistant', content: '', tool_calls: [{ function: { name: whoami.function.name, arguments: {} } }] },
            done: true, prompt_eval_count: 10, eval_count: 5,
          }) + (body.stream ? '\n' : ''));
          return;
        }
        // A model that writes before it asks for a tool, then answers in pieces
        if (body.model === 'chatty-model') {
          const answered = body.messages.some((m: any) => m.role === 'tool');
          const lines = answered
            ? [{ message: { role: 'assistant', content: 'You are ' }, done: false }, { message: { role: 'assistant', content: 'you.' }, done: false }, { done: true }]
            : [{ message: { role: 'assistant', content: 'Let me check.' }, done: false },
              { message: { role: 'assistant', content: '', tool_calls: [{ function: { name: whoami?.function.name, arguments: {} } }] }, done: true }];
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
          res.end(lines.map(l => JSON.stringify(l) + '\n').join(''));
          return;
        }
        // Some models start their reply with blank lines
        const content = body.model === 'padded-model' ? '\n\n  padded reply' : `reply from ${body.model}`;
        if (body.stream) {
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
          res.write(`${JSON.stringify({ message: { role: 'assistant', content }, done: false })}\n`);
          res.end(`${JSON.stringify({ done: true, prompt_eval_count: 10, eval_count: 5 })}\n`);
        } else {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ message: { role: 'assistant', content }, done: true, prompt_eval_count: 10, eval_count: 5 }));
        }
      } else if (req.url === '/api/embed') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ embeddings: [[0.1, 0.2, 0.3]] }));
      } else {
        res.writeHead(404).end();
      }
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
    resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests });
  }));
}

async function freePort(): Promise<number> {
  const probe = createHttpServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  await new Promise(resolve => probe.close(resolve));
  return port;
}

function writeProject(root: string, ollamaUrl: string): void {
  const file = (path: string, content: string) => {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  file('package.json', JSON.stringify({ type: 'module' }));
  file('kernova.config.js', `export default ${JSON.stringify({
    name: 'test-app',
    model: { provider: 'ollama', model: 'default-model', baseUrl: ollamaUrl },
    models: {
      fast: { provider: 'ollama', model: 'fast-model' },
      flaky: { provider: 'ollama', model: 'broken-model', fallbacks: ['fast'] },
      padded: { provider: 'ollama', model: 'padded-model' },
      chatty: { provider: 'ollama', model: 'chatty-model' },
    },
    memory: { autoRecall: false },
    gateway: { openaiCompat: true },
  })};`);
  file('agents/assistant.agent.js', `export default {
    name: 'Assistant',
    instructions: 'You are the test assistant.',
    model: 'fast',
    skills: ['coding'],
    middleware: ['auth'],
    budget: { maxRequestsPerMinute: 3 },
  };`);
  file('agents/open.agent.js', `export default { name: 'Open', instructions: 'You are open.', middleware: [] };`);
  file('agents/padded.agent.js', `export default { name: 'Padded', instructions: 'Answer.', model: 'padded', middleware: [] };`);
  file('agents/resilient.agent.js', `export default { name: 'Resilient', instructions: 'You keep answering.', model: 'flaky', middleware: [] };`);
  file('middleware/auth.js', `export default {
    name: 'auth',
    stage: 'before',
    handler: async (ctx, next) => {
      if (ctx.metadata.authorization !== 'secret') throw Object.assign(new Error('Unauthorized'), { status: 401 });
      await next();
    },
  };`);
  file('skills/coding/index.js', `export default { name: 'coding', description: 'Coding', instructions: 'SKILL: always write tests.' };`);
  // An Agent Skills folder: only its name and description go in the prompt until the model loads it
  file('skills/brand-voice/SKILL.md', '---\nname: brand-voice\ndescription: Write in the Acme brand voice.\n---\nVOICE BODY: short, warm sentences.\n');
  file('skills/brand-voice/reference/words.md', 'Words we never use.');
  file('agents/skilled.agent.js', `export default { name: 'Skilled', instructions: 'You write copy.', skills: ['brand-voice'], middleware: [] };`);
  // An agent with another skill: the fake model asks it for brand-voice too, which it must not get
  file('skills/release-notes/SKILL.md', '---\nname: release-notes\ndescription: Write release notes.\n---\nNOTES BODY\n');
  file('agents/notes.agent.js', `export default { name: 'Notes', instructions: 'You write release notes.', skills: ['release-notes'], middleware: [] };`);
  // A tool that records the context it was called in, an agent that uses it, and triggers
  file('tools/whoami.js', `export default {
    name: 'whoami',
    description: 'Report who is asking',
    status: 'Checking who you are…',
    parameters: {},
    execute: async (params, ctx) => {
      globalThis.__toolCalls.push({ threadId: ctx.threadId, user: ctx.user, trigger: ctx.trigger, autonomous: ctx.autonomous, agent: ctx.agent });
      return 'recorded';
    },
  };`);
  file('agents/tooly.agent.js', `export default { name: 'Tooly', instructions: 'Use whoami.', tools: ['whoami'], middleware: [] };`);
  file('agents/chatty.agent.js', `export default { name: 'Chatty', instructions: 'Use whoami.', model: 'chatty', tools: ['whoami'], middleware: [] };`);
  // An agent with its own loop: the framework gives it the conversation, the model and live output
  file('agents/own-loop.agent.js', `export default {
    name: 'Own loop', instructions: '', middleware: [],
    handler: async (ctx) => {
      ctx.status('Thinking it over…');
      if (ctx.input === 'break halfway') { ctx.emit('Half an ans'); throw new Error('The model went away'); }
      if (ctx.input === 'who called?') return ctx.callerInstructions;
      if (ctx.input === 'use a tool') return String(await ctx.useTool('whoami', {}));
      const reply = await ctx.model({
        model: 'fast',
        messages: [{ role: 'system', content: 'Own instructions.' }, ...ctx.history, { role: 'user', content: ctx.input }],
        onText: ctx.emit,
      });
      return reply.content + (ctx.data.shout ? '!' : '');
    },
  };`);
  // A tool with typed parameters that keeps its notes in ctx.store
  file('tools/notebook.js', `export default {
    name: 'notebook',
    description: 'Keep notes',
    parameters: {
      action: { type: 'string', description: 'add or list', required: true, enum: ['add', 'list'] },
      entry: { type: 'string', description: 'The note' },
      priority: { type: 'number', description: 'Priority', default: 1 },
      tags: { type: 'array', description: 'Tags' },
    },
    execute: async (params, ctx) => {
      globalThis.__notebookCalls.push(params);
      const notes = (await ctx.store.get('notebook:notes')) ?? [];
      if (params.action === 'list') return { notes };
      notes.push({ entry: params.entry, priority: params.priority });
      await ctx.store.set('notebook:notes', notes);
      return { saved: notes.length };
    },
  };`);
  file('agents/notey.agent.js', `export default { name: 'Notey', instructions: 'Keep notes.', tools: ['notebook'], middleware: [] };`);
  // A tool that waits for a person's approval before it runs
  file('tools/refund.js', `export default {
    name: 'refund',
    description: 'Refund a customer',
    requiresConfirmation: true,
    parameters: { amount: { type: 'number', description: 'Dollars', required: true } },
    execute: async (params) => {
      globalThis.__refunds.push(params.amount);
      return { refunded: params.amount };
    },
  };`);
  file('agents/refundy.agent.js', `export default { name: 'Refundy', instructions: 'Refund when asked.', tools: ['refund'], middleware: [] };`);
  file('agents/triggers/ping.js', `export default {
    name: 'ping', event: 'test.ping', agent: 'tooly', goal: 'Ping goal', cooldown: 1,
    when: () => globalThis.__allowPing === true,
  };`);
  file('agents/triggers/off.js', `export default { name: 'off', event: 'test.ping', agent: 'tooly', goal: 'Off goal', enabled: false };`);
}

type ToolCallRecord = { threadId?: string; user?: { id: string }; trigger?: string; autonomous?: boolean; agent?: string };
const toolCalls = (): ToolCallRecord[] => (globalThis as any).__toolCalls;

describe('framework server', () => {
  let root: string;
  let ollama: Awaited<ReturnType<typeof startFakeOllama>>;
  let app: Awaited<ReturnType<typeof createServer>>;
  let base: string;

  const post = (path: string, body: Record<string, unknown>, headers: Record<string, string> = {}) =>
    fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const get = async (path: string) => (await fetch(`${base}${path}`)).json();
  const text = (request: ChatRequest) => request.messages.map(m => m.content).join('\n');

  beforeAll(async () => {
    (globalThis as any).__toolCalls = [];
    (globalThis as any).__notebookCalls = [];
    (globalThis as any).__refunds = [];
    (globalThis as any).__allowPing = false;
    vi.spyOn(console, 'log').mockImplementation(() => {});
    root = mkdtempSync(join(tmpdir(), 'kernova-fw-'));
    ollama = await startFakeOllama();
    writeProject(root, ollama.url);
    const port = await freePort();
    app = await createServer({ projectRoot: root, port, host: '127.0.0.1' });
    if (!app.server.listening) await once(app.server, 'listening');
    base = `http://127.0.0.1:${port}`;
  }, 30_000);

  afterAll(async () => {
    await app.close();
    await new Promise(resolve => ollama.server.close(resolve));
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  it('runs middleware before the agent and answers its rejection', async () => {
    const res = await post('/agents/assistant', { input: 'hello' });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
    expect(ollama.requests).toHaveLength(0);
  });

  it("uses the agent's named model and adds its skill instructions", async () => {
    const res = await post('/agents/assistant', { input: 'first question', threadId: 'th1' }, { Authorization: 'Bearer secret' });
    expect(res.status).toBe(200);
    expect((await res.json()).content).toBe('reply from fast-model');

    const request = ollama.requests.at(-1)!;
    expect(request.model).toBe('fast-model');
    expect(text(request)).toContain('You are the test assistant.');
    expect(text(request)).toContain('SKILL: always write tests.');
  });

  it('lists SKILL.md skills by name and loads one only when the model asks', async () => {
    const start = ollama.requests.length;
    const res = await post('/agents/skilled', { input: 'Write a tagline' });
    expect(res.status).toBe(200);

    const [first, second] = ollama.requests.slice(start);
    expect(text(first)).toContain('You write copy.');
    expect(text(first)).toContain('- brand-voice: Write in the Acme brand voice.');
    expect(text(first)).not.toContain('VOICE BODY');
    const loaded = second.messages.find(m => m.role === 'tool')?.content ?? '';
    expect(loaded).toContain('VOICE BODY: short, warm sentences.');
    expect(loaded).toContain('reference/words.md');
  });

  it("refuses an agent a skill that isn't its own, even by name", async () => {
    const start = ollama.requests.length;
    const res = await post('/agents/notes', { input: 'Write the notes' });
    expect(res.status).toBe(200);

    const [first, second] = ollama.requests.slice(start);
    expect(text(first)).toContain('- release-notes: Write release notes.');
    expect(text(first)).not.toContain('brand-voice');
    const refused = second.messages.find(m => m.role === 'tool')?.content ?? '';
    expect(refused).toContain(`"brand-voice" isn't one of Notes's skills. Its skills: release-notes`);
    expect(refused).not.toContain('VOICE BODY');
  });

  it('sends each earlier turn of a thread to the model once', async () => {
    const res = await post('/agents/assistant', { input: 'second question', threadId: 'th1' }, { Authorization: 'Bearer secret' });
    expect(res.status).toBe(200);
    const sent = text(ollama.requests.at(-1)!);
    expect(sent.split('first question').length - 1).toBe(1);
  });

  it("enforces the agent's requests-per-minute budget (rejected requests don't count)", async () => {
    const auth = { Authorization: 'Bearer secret' };
    expect((await post('/agents/assistant', { input: 'third' }, auth)).status).toBe(200);
    const limited = await post('/agents/assistant', { input: 'fourth' }, auth);
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBeTruthy();
  });

  it('answers OpenAI-style chat completions, routing `model` to an agent', async () => {
    const res = await post('/v1/chat/completions', {
      model: 'open',
      messages: [
        { role: 'user', content: 'earlier question' },
        { role: 'assistant', content: 'earlier answer' },
        { role: 'user', content: 'latest question' },
      ],
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.choices[0].message).toEqual({ role: 'assistant', content: 'reply from default-model' });
    expect(body.usage.total_tokens).toBe(15);

    const sent = text(ollama.requests.at(-1)!);
    expect(sent).toContain('latest question');
    // Earlier messages are turns of their own, not text in the latest one
    expect(ollama.requests.at(-1)!.messages.slice(1).map(m => [m.role, m.content])).toEqual([
      ['user', 'earlier question'], ['assistant', 'earlier answer'], ['user', 'latest question'],
    ]);
  });

  it('streams with the project default model when the agent has none', async () => {
    const res = await post('/agents/open/stream', { input: 'stream please' });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('reply from default-model');
    expect(ollama.requests.at(-1)).toMatchObject({ model: 'default-model', stream: true });
  });

  it('asks the model once for a streamed reply that needs no tools', async () => {
    const before = ollama.requests.length;
    const res = await post('/agents/open/stream', { input: 'just talk', threadId: 'once1' });
    expect(await res.text()).toContain('reply from default-model');
    expect(ollama.requests.length - before).toBe(1);
  });

  it('works with @kernova/client: streaming, a whole reply, and the thread history', async () => {
    const client = new KernovaClient({ baseUrl: base });
    let streamed = '';
    for await (const piece of client.stream('open', 'hello from the app', { threadId: 'client-e2e' })) streamed += piece;
    expect(streamed).toBe('reply from default-model');

    expect((await client.ask('open', 'and again', { threadId: 'client-e2e' })).content).toBe('reply from default-model');
    const history = await client.threads.messages('client-e2e');
    expect(history.map(m => [m.role, m.content])).toEqual([
      ['user', 'hello from the app'], ['assistant', 'reply from default-model'],
      ['user', 'and again'], ['assistant', 'reply from default-model'],
    ]);
    expect((await client.health()).status).toBe('healthy');
  });

  it("answers from a model's fallback when it is down, for normal and streamed replies", async () => {
    const before = ollama.requests.length;
    const res = await post('/agents/resilient', { input: 'are you there?', threadId: 'failover1' });
    expect(res.status).toBe(200);
    expect((await res.json()).content).toBe('reply from fast-model');
    expect(ollama.requests.slice(before).map(r => r.model)).toEqual(['broken-model', 'fast-model']);

    // The broken model is paused now: the stream goes straight to the fallback
    const streamed = await post('/agents/resilient/stream', { input: 'still there?', threadId: 'failover2' });
    expect(await streamed.text()).toContain('reply from fast-model');
    expect(ollama.requests.at(-1)?.model).toBe('fast-model');
  });

  it('drops blank lines a model puts before its reply', async () => {
    expect((await (await post('/agents/padded', { input: 'hi', threadId: 'pad1' })).json()).content).toBe('padded reply');
    const streamed = await (await post('/agents/padded/stream', { input: 'hi', threadId: 'pad2' })).text();
    expect(streamed).toContain('"content":"padded reply"');
  });

  it('runs the tools a streamed reply asks for and sends the answer', async () => {
    const calls = toolCalls().length;
    const requestsBefore = ollama.requests.length;
    const res = await post('/agents/tooly/stream', { input: 'who is asking?', threadId: 'stream-tools' });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('reply from default-model');
    expect(toolCalls().length).toBe(calls + 1);
    expect(toolCalls().at(-1)).toMatchObject({ threadId: 'stream-tools' });
    // One call that asked for the tool, one with its result: the question isn't asked twice
    expect(ollama.requests.length - requestsBefore).toBe(2);
  });

  const events = async (res: Response) => (await res.text()).split('\n\n')
    .filter(l => l.startsWith('data: {')).map(l => JSON.parse(l.slice(6)));

  it('streams what is written before, between and after tools, and says what is running', async () => {
    const seen = await events(await post('/agents/chatty/stream', { input: 'who am I?', threadId: 'live1' }));
    const said = seen.map(e => e.choices?.[0]?.delta?.content ?? '').join('');
    expect(said).toBe('Let me check.\n\nYou are you.');
    const tools = seen.filter(e => e.tool);
    expect(tools).toMatchObject([
      { status: 'Checking who you are…', tool: { name: 'whoami', state: 'running' } },
      { tool: { name: 'whoami', state: 'done' } },
    ]);
    // In order: the text, the tool, then the answer in the pieces the model wrote
    expect(seen.findIndex(e => e.tool)).toBeGreaterThan(seen.findIndex(e => e.choices));
    expect(seen.filter(e => e.choices).length).toBeGreaterThanOrEqual(4);
    expect((await get('/threads/live1/messages')).messages.map((m: any) => m.content)).toEqual(['who am I?', said]);
  });

  it('gives the model earlier messages as real turns, and the instructions once', async () => {
    await (await post('/agents/open/stream', { input: 'my first message', threadId: 'turns1' })).text();
    for (const path of ['/agents/open/stream', '/agents/open']) {
      await (await post(path, { input: 'and now this', threadId: 'turns1', store: false })).text();
      const { messages } = ollama.requests.at(-1)!;
      expect(messages.map(m => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
      expect(messages.slice(1).map(m => m.content)).toEqual(['my first message', 'reply from default-model', 'and now this']);
      expect(messages[0].content.split('You are open.').length - 1).toBe(1);
    }
    // store: false left both of those messages out of the conversation
    expect((await get('/threads/turns1/messages')).messages).toHaveLength(2);
    // ...and out of the event history
    const db = new Database(join(root, 'kernova-data', 'kernova.db'), { readonly: true });
    const saved = () => (db.prepare("SELECT data FROM events WHERE event_type = 'intent.created'").all() as Array<{ data: string }>).map(e => e.data);
    // They're written about once a second
    await vi.waitFor(() => expect(saved().filter(d => d.includes('textNotKept'))).toHaveLength(2), 5000);
    expect(saved().join()).toContain('my first message');
    expect(saved().join()).not.toContain('and now this');
    db.close();
  });

  it('runs an agent with its own loop: history, model, live text and status', async () => {
    const first = await events(await post('/agents/own-loop/stream', { input: 'one', threadId: 'own1' }));
    expect(first[0]).toEqual({ status: 'Thinking it over…' });
    expect(first.map(e => e.choices?.[0]?.delta?.content ?? '').join('')).toBe('reply from fast-model');

    expect((await (await post('/agents/own-loop', { input: 'use a tool' })).json()).content).toBe('recorded');

    // What the caller of the OpenAI-style endpoint asked for reaches it too
    const asked = await (await post('/v1/chat/completions', { model: 'own-loop', messages: [{ role: 'system', content: 'Speak French.' }, { role: 'user', content: 'who called?' }] })).json();
    expect(asked.choices[0].message.content).toBe('Speak French.');

    // A reply that failed halfway isn't kept in the conversation
    const broken = await events(await post('/agents/own-loop/stream', { input: 'break halfway', threadId: 'own2' }));
    expect(JSON.stringify(broken)).toContain('The model went away');
    const kept = await get('/threads/own2/messages') as { messages: Array<{ role: string }> };
    expect(kept.messages.map(m => m.role)).toEqual(['user']);

    const whole = await (await post('/agents/own-loop', { input: 'two', threadId: 'own1', context: { shout: true } })).json();
    expect(whole.content).toBe('reply from fast-model!');
    const request = ollama.requests.at(-1)!;
    expect(request.model).toBe('fast-model');
    expect(request.messages.map(m => m.content)).toEqual(['Own instructions.', 'one', 'reply from fast-model', 'two']);
  });

  it('streams OpenAI-style answers in pieces, with the caller\'s messages as turns', async () => {
    const res = await post('/v1/chat/completions', { model: 'chatty', stream: true, messages: [
      { role: 'system', content: 'Be brief.' }, { role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }, { role: 'user', content: 'who am I?' },
    ] });
    const chunks = await events(res);
    expect(chunks.map(c => c.choices[0].delta.content ?? '').join('')).toBe('Let me check.\n\nYou are you.');
    expect(chunks.at(-1).choices[0].finish_reason).toBe('stop');
    const { messages } = ollama.requests.at(-1)!;
    expect(messages[0].content).toContain('Be brief.');
    expect(messages.slice(1, 4).map(m => m.content)).toEqual(['hi', 'hello', 'who am I?']);
  });

  it("tells the model each parameter's enum, default, and array item type", async () => {
    (globalThis as any).__notebookArgs = { action: 'list' };
    expect((await post('/agents/notey', { input: 'show notes', threadId: 'nb0' })).status).toBe(200);
    const offered = ollama.requests.find(r => (r as any).tools?.some((t: any) => t.function.name.includes('notebook'))) as any;
    const schema = offered.tools.find((t: any) => t.function.name.includes('notebook')).function.parameters;
    expect(schema.properties.action).toEqual({ type: 'string', description: 'add or list', enum: ['add', 'list'] });
    expect(schema.properties.priority).toMatchObject({ type: 'number', default: 1 });
    expect(schema.properties.tags).toMatchObject({ type: 'array', items: { type: 'string' } });
    expect(schema.required).toEqual(['action']);
  });

  it('converts the arguments the model sends and gives tools a persistent store', async () => {
    (globalThis as any).__notebookCalls = [];
    (globalThis as any).__notebookArgs = { action: 'ADD', entry: 'buy milk', priority: '2', tags: 'home, errands' };
    expect((await post('/agents/notey', { input: 'note: buy milk', threadId: 'nb1' })).status).toBe(200);
    expect((globalThis as any).__notebookCalls).toEqual([{ action: 'add', entry: 'buy milk', priority: 2, tags: ['home', 'errands'] }]);

    const stored = JSON.parse(readFileSync(join(root, 'kernova-data', 'tool-store.json'), 'utf8'));
    expect(stored['notebook:notes']).toEqual([{ entry: 'buy milk', priority: 2 }]);
  });

  it("doesn't run a tool whose arguments don't fit, and tells the model why", async () => {
    (globalThis as any).__notebookCalls = [];
    (globalThis as any).__notebookArgs = { action: 'delete' };
    expect((await post('/agents/notey', { input: 'delete my notes', threadId: 'nb2' })).status).toBe(200);
    expect((globalThis as any).__notebookCalls).toEqual([]);
    const toolMessage = ollama.requests.at(-1)!.messages.find(m => (m as any).role === 'tool');
    expect(JSON.parse(String(toolMessage?.content)).error).toContain('"action" must be one of: add, list');
  });

  it('holds a tool that requires confirmation until a person approves it', async () => {
    const pendingNow = async () => (await (await fetch(`${base}/approvals`)).json()).pending as Array<{ id: string; action: string; metadata?: { params?: unknown } }>;
    const waitForPending = async () => {
      for (let i = 0; i < 100; i++) {
        const pending = await pendingNow();
        if (pending.length) return pending;
        await new Promise(resolve => setTimeout(resolve, 30));
      }
      throw new Error('no approval request appeared');
    };

    // Approved: the tool runs and the agent answers
    const approvedReply = post('/agents/refundy', { input: 'refund me', threadId: 'refund-1' });
    const [request] = await waitForPending();
    expect(request.action).toContain('refund');
    expect(request.metadata?.params).toEqual({ amount: 20 });
    expect((globalThis as any).__refunds).toEqual([]);
    expect((await post(`/approvals/${request.id}/approve`, { by: 'ada@example.com' })).status).toBe(200);
    expect((await approvedReply).status).toBe(200);
    expect((globalThis as any).__refunds).toEqual([20]);

    // Denied: the tool doesn't run, and the model is told why
    const deniedReply = post('/agents/refundy', { input: 'refund me again', threadId: 'refund-2' });
    const [second] = await waitForPending();
    expect((await post(`/approvals/${second.id}/deny`, { by: 'ada@example.com', reason: 'already refunded' })).status).toBe(200);
    expect((await deniedReply).status).toBe(200);
    expect((globalThis as any).__refunds).toEqual([20]);
    const toolMessage = ollama.requests.at(-1)!.messages.find(m => (m as any).role === 'tool');
    expect(String(toolMessage?.content)).toContain("didn't approve");

    // Decided requests can't be decided again; both show in the history
    expect((await post(`/approvals/${second.id}/approve`, {})).status).toBe(404);
    const all = (await (await fetch(`${base}/approvals`)).json()).all as Array<{ id: string; status: string; resolvedBy?: string }>;
    expect(all.filter(a => [request.id, second.id].includes(a.id)).map(a => [a.status, a.resolvedBy])).toEqual([
      ['approved', 'ada@example.com'],
      ['denied', 'ada@example.com'],
    ]);
  });

  it('tells tools which thread, user, and agent a request is for', async () => {
    const before = toolCalls().length;
    const res = await post('/agents/tooly', { input: 'who is asking?', threadId: 'thread-42', user: { id: 'user-7' } });
    expect(res.status).toBe(200);
    expect(toolCalls().slice(before)).toEqual([
      { threadId: 'thread-42', user: { id: 'user-7' }, trigger: undefined, autonomous: false, agent: 'tooly' },
    ]);
  });

  it("marks trigger runs as autonomous, honours a trigger's when(), and skips disabled triggers", async () => {
    const ping = () => app.kernel.events.publish({
      id: `evt_${Date.now()}`, eventType: 'test.ping', category: 'system', severity: 'info', timestamp: new Date().toISOString(),
      subjectId: 'test', subjectType: 'test', actorId: 'test', correlationId: 'test', data: {},
      metadata: { schemaVersion: '1.0.0', source: 'test', environment: 'test' },
    } as any);

    const before = toolCalls().length;
    ping();
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(toolCalls().length).toBe(before); // when() said no

    (globalThis as any).__allowPing = true;
    ping();
    await vi.waitFor(() => expect(toolCalls().length).toBeGreaterThan(before), { timeout: 10_000 });
    const runs = toolCalls().slice(before);
    expect(runs[0]).toEqual({ threadId: 'trigger_ping', user: undefined, trigger: 'ping', autonomous: true, agent: 'tooly' });
    expect(runs.some(r => r.trigger === 'off')).toBe(false);
  });

  it('shows Studio its agents, conversations, events and memories', async () => {
    await post('/agents/open', { input: 'hello studio', threadId: 'studio-1', user: { id: 'ama' } });
    await post('/memory', { content: 'Ama likes tea', user: 'ama' });

    expect(await get('/v1/studio')).toMatchObject({ name: 'test-app', kind: 'framework' });
    const agents = (await get('/v1/agents')).agents;
    expect(agents.find((a: any) => a.id === 'tooly')).toMatchObject({ name: 'Tooly', model: 'ollama:default-model', tools: ['whoami'] });
    expect(agents.find((a: any) => a.id === 'open').requests24h).toBeGreaterThan(0);

    expect((await get('/v1/conversations')).conversations.map((c: any) => c.id)).toContain('studio-1');
    expect((await get('/v1/conversations/studio-1')).messages.map((m: any) => m.content)).toEqual(['hello studio', 'reply from default-model']);
    const [event] = (await get('/v1/events?category=agent&limit=1')).events;
    expect(event).toMatchObject({ type: 'agent.request.completed', data: { agent: 'open', threadId: 'studio-1' } });
    expect(JSON.stringify(event)).not.toContain('hello studio');
    const found = await (await post('/v1/memory/search', { query: 'tea' })).json();
    expect(found.results).toMatchObject([{ content: 'Ama likes tea', owner: 'ama' }]);
    expect((await get('/logs')).logs.length).toBeGreaterThan(0);
  });

  it('counts a streamed answer that failed as failed', async () => {
    // The kernel's own fallbacks are out of the way: this stream ends in an error the client is told about
    const spy = vi.spyOn(app.kernel.models, 'stream').mockImplementation(async function* () { throw new Error('no model answered'); } as any);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await (await post('/agents/open/stream', { input: 'hi' })).text()).toContain('no model answered');
    spy.mockRestore();
    errors.mockRestore();
    const [event] = (await (await fetch(`${base}/v1/events?category=agent&limit=1`)).json()).events;
    expect(event).toMatchObject({ type: 'agent.request.failed', severity: 'error', data: { agent: 'open', error: 'no model answered' } });
  });

  it('refuses Studio requests from web pages, and in production without a key', async () => {
    expect((await fetch(`${base}/v1/events`, { headers: { Origin: 'https://example.com' } })).status).toBe(403);
    expect((await fetch(`${base}/v1/memory/search`, { method: 'POST', headers: { Origin: 'http://localhost:3000' }, body: '{"query":""}' })).status).toBe(403);
    vi.stubEnv('NODE_ENV', 'production');
    expect((await fetch(`${base}/v1/conversations`)).status).toBe(403);
    vi.unstubAllEnvs();
    expect((await fetch(`${base}/v1/conversations`)).status).toBe(200);
  });
});
