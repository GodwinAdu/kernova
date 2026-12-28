import { afterEach, describe, expect, it } from 'vitest';
import type { CompletionRequest, StreamChunk, ToolCall } from '@kernova/types';
import { KernovaKernel } from '../../kernel.js';
import type { GatewayConfig } from '../agent-gateway.js';
import type { ModelProvider } from '../../models/provider.js';
import { targetFor } from './common.js';
import { ModelApi } from './index.js';

/** Answers "hello" in two streamed pieces, or calls `weather` when the request offers it and no result came back yet */
function provider() {
  const calls: CompletionRequest[] = [];
  const answer = (req: CompletionRequest): { content: string; toolCalls?: ToolCall[] } =>
    req.tools?.some(t => t.name === 'weather') && !req.messages.some(m => m.role === 'tool')
      ? { content: '', toolCalls: [{ id: 'call_w', name: 'weather', arguments: { city: 'Accra' } }] }
      : { content: 'hello' };
  const p: ModelProvider & { calls: CompletionRequest[] } = {
    calls,
    id: 'rec',
    name: 'Recorder',
    defaultModel: 'rec-1',
    isAvailable: () => true,
    async complete(req) {
      calls.push(req);
      const a = answer(req);
      return {
        ...a,
        model: req.model,
        provider: 'rec',
        usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
        metadata: { latencyMs: 1, finishReason: a.toolCalls ? 'tool_call' : 'stop' },
      };
    },
    async *stream(req): AsyncGenerator<StreamChunk> {
      calls.push(req);
      const a = answer(req);
      if (a.content) {
        yield { content: 'hel', done: false, provider: 'rec', model: req.model };
        yield { content: 'lo', done: false };
      }
      yield {
        content: '', done: true, provider: 'rec', model: req.model,
        finishReason: a.toolCalls ? 'tool_call' : 'stop',
        ...(a.toolCalls && { toolCalls: a.toolCalls }),
        usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
      };
    },
  };
  return p;
}

const kernels: KernovaKernel[] = [];
afterEach(async () => {
  while (kernels.length) await kernels.pop()!.stop();
});

async function start(gateway: Partial<GatewayConfig> = { models: true }) {
  const rec = provider();
  const port = 20000 + Math.floor(Math.random() * 20000);
  // Production: the keyless free providers (LLM7, AI Horde) stay off, so nothing here reaches the internet
  const kernel = new KernovaKernel({ environment: 'production', ephemeral: true, providers: [rec], gateway: { port, auth: { tokens: ['t'] }, ...gateway } });
  kernels.push(kernel);
  await kernel.start();
  await kernel.gateway.start();
  const call = (path: string, body?: unknown, headers: Record<string, string> = { Authorization: 'Bearer t' }) =>
    fetch(`http://127.0.0.1:${port}/models${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
  return { rec, call, port };
}

const weatherTool = { name: 'weather', description: 'Weather for a city', schema: { type: 'object', properties: { city: { type: 'string' } } } };

/** The data of each SSE event */
async function events(res: Response): Promise<Array<{ event?: string; data: any }>> {
  const text = await res.text();
  return text.split('\n\n').filter(Boolean).map(block => {
    const event = /^event: (.*)$/m.exec(block)?.[1];
    const data = /^data: (.*)$/m.exec(block)![1];
    return { event, data: data === '[DONE]' ? data : JSON.parse(data) };
  });
}

describe('model API', () => {
  it('is off unless the gateway turns it on', async () => {
    const { call } = await start({});
    expect((await call('/v1/chat/completions', { messages: [{ role: 'user', content: 'hi' }] })).status).toBe(404);
  });

  it('needs the gateway token, which Anthropic and Gemini clients may send in their own headers', async () => {
    const { call, port } = await start();
    const body = { model: 'x', max_tokens: 10, messages: [{ role: 'user', content: 'hi' }] };
    expect((await call('/v1/messages', body, {})).status).toBe(401);
    expect((await call('/v1/messages', body, { 'x-api-key': 'wrong' })).status).toBe(401);
    expect((await call('/v1/messages', body, { 'x-api-key': 't' })).status).toBe(200);
    expect((await call('/v1beta/models', undefined, { 'x-goog-api-key': 't' })).status).toBe(200);
    // Only on the model API
    expect((await fetch(`http://127.0.0.1:${port}/health`, { headers: { 'x-api-key': 't' } })).status).toBe(401);
  });

  describe('OpenAI', () => {
    it('reads messages, tools and settings, and answers in its shape', async () => {
      const { rec, call } = await start();
      const res = await call('/v1/chat/completions', {
        model: 'gpt-4o',
        temperature: 0.1,
        max_completion_tokens: 50,
        stop: 'END',
        response_format: { type: 'json_object' },
        tools: [{ type: 'function', function: { name: 'weather', description: 'Weather for a city', parameters: weatherTool.schema } }],
        messages: [
          { role: 'developer', content: 'Be brief.' },
          { role: 'user', content: [{ type: 'text', text: 'Weather?' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } }] },
          { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'weather', arguments: '{"city":"Accra"}' } }] },
          { role: 'tool', tool_call_id: 'c1', content: 'Sunny' },
        ],
      });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toMatchObject({ object: 'chat.completion', model: 'rec/rec-1', choices: [{ message: { role: 'assistant', content: 'hello' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } });
      const req = rec.calls[0];
      expect(req).toMatchObject({ model: 'rec-1', temperature: 0.1, maxTokens: 50, stopSequences: ['END'], responseFormat: { type: 'json' } });
      expect(req.tools).toEqual([{ name: 'weather', description: 'Weather for a city', parameters: weatherTool.schema }]);
      expect(req.messages[0]).toEqual({ role: 'system', content: 'Be brief.' });
      expect(req.messages[1].parts).toEqual([{ type: 'text', text: 'Weather?' }, { type: 'image', url: 'data:image/png;base64,AA==' }]);
      expect(req.messages[2].toolCalls).toEqual([{ id: 'c1', name: 'weather', arguments: { city: 'Accra' } }]);
      expect(req.messages[3]).toEqual({ role: 'tool', content: 'Sunny', toolCallId: 'c1' });
    });

    it('streams chunks, tool calls and usage, then [DONE]', async () => {
      const { call } = await start();
      const text = await events(await call('/v1/chat/completions', { model: 'x', stream: true, stream_options: { include_usage: true }, messages: [{ role: 'user', content: 'hi' }] }));
      expect(text.map(e => e.data === '[DONE]' ? '' : e.data.choices[0]?.delta?.content ?? '').join('')).toBe('hello');
      expect(text.at(-1)!.data).toBe('[DONE]');
      expect(text.at(-2)!.data.usage).toEqual({ prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 });
      expect(text.at(-3)!.data.choices[0].finish_reason).toBe('stop');

      const tools = await events(await call('/v1/chat/completions', {
        model: 'x', stream: true, messages: [{ role: 'user', content: 'weather?' }],
        tools: [{ type: 'function', function: { name: 'weather', parameters: weatherTool.schema } }],
      }));
      const withCalls = tools.find(e => e.data !== '[DONE]' && e.data.choices[0]?.delta?.tool_calls);
      expect(withCalls!.data.choices[0].delta.tool_calls).toEqual([{ index: 0, id: 'call_w', type: 'function', function: { name: 'weather', arguments: '{"city":"Accra"}' } }]);
      expect(tools.at(-2)!.data.choices[0].finish_reason).toBe('tool_calls');
    });

    it('lists the app’s models', async () => {
      const { call } = await start();
      const body = await (await call('/v1/models')).json();
      expect(body.data.map((m: { id: string }) => m.id)).toEqual(['default', 'rec']);
    });
  });

  it('tells who answered, once, streamed or not, and why when nothing did', async () => {
    const rec = provider();
    const kernel = new KernovaKernel({ environment: 'production', ephemeral: true, providers: [rec] });
    const api = new ModelApi(kernel.models);
    const res = { writeHead() {}, write() {}, end() {} } as never;
    const told: unknown[] = [];
    const ask = (body: Record<string, unknown>) => api.handle({ method: 'POST', path: '/v1/chat/completions', query: new URLSearchParams(), headers: {}, body, onAnswer: a => told.push(a) }, res);
    const messages = [{ role: 'user', content: 'hi' }];
    await ask({ model: 'x', messages });
    await ask({ model: 'x', messages, stream: true });
    await ask({ model: 'x', messages: [] });
    expect(told).toEqual([{ provider: 'rec', model: 'rec-1', tokens: 15 }, { provider: 'rec', model: 'rec-1', tokens: 15 }, { error: 'messages is required' }]);
  });

  describe('OpenAI Responses (Codex)', () => {
    const user = (text: string) => ({ type: 'message', role: 'user', content: [{ type: 'input_text', text }] });

    it('reads a Codex conversation: instructions, tools of each kind, calls and their results', async () => {
      const { rec, call } = await start();
      const res = await call('/v1/responses', {
        model: 'gpt-5-codex',
        instructions: 'You are a coding agent.',
        max_output_tokens: 50,
        reasoning: { effort: 'low' },
        text: { format: { type: 'json_schema', name: 'out', strict: true, schema: { type: 'object' } } },
        tools: [
          { type: 'function', name: 'shell', description: 'Run a command', parameters: weatherTool.schema, strict: false },
          { type: 'custom', name: 'apply_patch', description: 'Edit files', format: { type: 'grammar', syntax: 'lark', definition: 'start: patch' } },
          { type: 'namespace', name: 'mcp__docs', tools: [{ type: 'function', name: 'search', parameters: weatherTool.schema }] },
          { type: 'web_search' },
        ],
        input: [
          { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'Be brief.' }] },
          { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Fix it' }, { type: 'input_image', image_url: 'data:image/png;base64,AA==' }] },
          { type: 'reasoning', summary: [], encrypted_content: 'x' },
          { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Looking.' }] },
          { type: 'function_call', call_id: 'c1', name: 'shell', arguments: '{"city":"Accra"}' },
          { type: 'custom_tool_call', call_id: 'c2', name: 'apply_patch', input: '*** Begin Patch' },
          { type: 'function_call', call_id: 'c3', name: 'search', namespace: 'mcp__docs', arguments: '{}' },
          { type: 'function_call_output', call_id: 'c1', output: 'ok' },
          { type: 'custom_tool_call_output', call_id: 'c2', output: [{ type: 'input_text', text: 'Done' }] },
        ],
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        object: 'response', status: 'completed', model: 'rec/rec-1',
        output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'hello' }] }],
        usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
      });
      const req = rec.calls[0];
      expect(req).toMatchObject({ maxTokens: 50, reasoning: { effort: 'low' }, responseFormat: { type: 'json_schema', name: 'out', strict: true } });
      expect(req.tools!.map(t => t.name)).toEqual(['shell', 'apply_patch', 'mcp__docs__search']);
      expect(req.tools![1].description).toContain('start: patch');
      expect(req.messages).toEqual([
        { role: 'system', content: 'You are a coding agent.\n\nBe brief.' },
        { role: 'user', content: 'Fix it', parts: [{ type: 'text', text: 'Fix it' }, { type: 'image', url: 'data:image/png;base64,AA==' }] },
        {
          role: 'assistant', content: 'Looking.', toolCalls: [
            { id: 'c1', name: 'shell', arguments: { city: 'Accra' } },
            { id: 'c2', name: 'apply_patch', arguments: { input: '*** Begin Patch' } },
            { id: 'c3', name: 'mcp__docs__search', arguments: {} },
          ],
        },
        { role: 'tool', toolCallId: 'c1', content: 'ok' },
        { role: 'tool', toolCallId: 'c2', content: 'Done' },
      ]);
    });

    it('streams text, numbered, ending with response.completed', async () => {
      const { call } = await start();
      const all = await events(await call('/v1/responses', { model: 'x', stream: true, input: 'hi' }));
      expect(all.map(e => e.event)).toEqual([
        'response.created', 'response.output_item.added', 'response.content_part.added', 'response.output_text.delta', 'response.output_text.delta',
        'response.output_text.done', 'response.content_part.done', 'response.output_item.done', 'response.completed',
      ]);
      expect(all.every((e, i) => e.data.type === e.event && e.data.sequence_number === i)).toBe(true);
      expect(all.at(-1)!.data.response).toMatchObject({ status: 'completed', output: [{ content: [{ text: 'hello' }] }], usage: { total_tokens: 15 } });
    });

    it('streams a call back as the kind of tool it was', async () => {
      const { call } = await start();
      const done = async (tool: unknown) => (await events(await call('/v1/responses', { model: 'x', stream: true, input: [user('weather?')], tools: [tool] })))
        .find(e => e.event === 'response.output_item.done')!.data.item;
      expect(await done({ type: 'function', name: 'weather', parameters: weatherTool.schema })).toMatchObject({ type: 'function_call', call_id: 'call_w', name: 'weather', arguments: '{"city":"Accra"}' });
      expect(await done({ type: 'custom', name: 'weather' })).toMatchObject({ type: 'custom_tool_call', call_id: 'call_w', name: 'weather', input: '{"city":"Accra"}' });
    });

    it('refuses what needs stored responses, and empty input', async () => {
      const { call } = await start();
      const res = await call('/v1/responses', { model: 'x', previous_response_id: 'resp_1', input: 'hi' });
      expect(res.status).toBe(400);
      expect((await res.json()).error.message).toMatch(/whole conversation/);
      expect((await call('/v1/responses', { model: 'x', input: [] })).status).toBe(400);
    });
  });

  describe('Anthropic (Claude Code)', () => {
    it('reads system, tool use and tool results, and answers with a tool_use block', async () => {
      const { rec, call } = await start();
      const res = await call('/v1/messages?beta=true', {
        model: 'claude-sonnet-4-5',
        max_tokens: 1024,
        system: [{ type: 'text', text: 'You are a coding agent.' }],
        tools: [{ name: 'weather', description: 'Weather for a city', input_schema: weatherTool.schema }, { type: 'web_search_20250305', name: 'web_search' }],
        messages: [
          { role: 'user', content: 'Weather in Accra?' },
        ],
      }, { 'x-api-key': 't', 'anthropic-version': '2023-06-01' });
      const body = await res.json();
      expect(body).toMatchObject({
        type: 'message', role: 'assistant', model: 'rec/rec-1', stop_reason: 'tool_use',
        content: [{ type: 'tool_use', id: 'call_w', name: 'weather', input: { city: 'Accra' } }],
        usage: { input_tokens: 10, output_tokens: 5 },
      });
      expect(rec.calls[0]).toMatchObject({ maxTokens: 1024, messages: [{ role: 'system', content: 'You are a coding agent.' }, { role: 'user', content: 'Weather in Accra?' }] });
      expect(rec.calls[0].tools!.map(t => t.name)).toEqual(['weather']);

      await call('/v1/messages', {
        model: 'claude-sonnet-4-5',
        max_tokens: 1024,
        messages: [
          { role: 'user', content: 'Weather in Accra?' },
          { role: 'assistant', content: [{ type: 'text', text: 'Checking.' }, { type: 'tool_use', id: 'toolu_1', name: 'weather', input: { city: 'Accra' } }] },
          { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: [{ type: 'text', text: 'Sunny' }] }, { type: 'text', text: 'Thanks' }] },
        ],
      }, { 'x-api-key': 't' });
      expect(rec.calls[1].messages.slice(1)).toEqual([
        { role: 'assistant', content: 'Checking.', toolCalls: [{ id: 'toolu_1', name: 'weather', arguments: { city: 'Accra' } }] },
        { role: 'tool', toolCallId: 'toolu_1', content: 'Sunny' },
        { role: 'user', content: 'Thanks' },
      ]);
    });

    it('streams the event sequence Anthropic clients expect', async () => {
      const { call } = await start();
      const text = await events(await call('/v1/messages', { model: 'x', max_tokens: 10, stream: true, messages: [{ role: 'user', content: 'hi' }] }, { 'x-api-key': 't' }));
      expect(text.map(e => e.event)).toEqual([
        'message_start', 'content_block_start', 'content_block_delta', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop',
      ]);
      expect(text.filter(e => e.event === 'content_block_delta').map(e => e.data.delta.text).join('')).toBe('hello');
      expect(text[5].data).toMatchObject({ delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } });

      const tools = await events(await call('/v1/messages', {
        model: 'x', max_tokens: 10, stream: true, messages: [{ role: 'user', content: 'weather?' }],
        tools: [{ name: 'weather', input_schema: weatherTool.schema }],
      }, { 'x-api-key': 't' }));
      expect(tools.map(e => e.event)).toEqual(['message_start', 'content_block_start', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop']);
      expect(tools[1].data.content_block).toEqual({ type: 'tool_use', id: 'call_w', name: 'weather', input: {} });
      expect(JSON.parse(tools[2].data.delta.partial_json)).toEqual({ city: 'Accra' });
      expect(tools[4].data.delta.stop_reason).toBe('tool_use');
    });

    it('estimates tokens, and gives errors in its shape', async () => {
      const { call } = await start();
      const count = await (await call('/v1/messages/count_tokens', { messages: [{ role: 'user', content: 'x'.repeat(400) }] }, { 'x-api-key': 't' })).json();
      expect(count.input_tokens).toBeGreaterThan(100);
      const bad = await call('/v1/messages', { model: 'x', max_tokens: 1 }, { 'x-api-key': 't' });
      expect(bad.status).toBe(400);
      expect(await bad.json()).toEqual({ type: 'error', error: { type: 'invalid_request_error', message: 'messages: Field required' } });
    });
  });

  describe('Gemini', () => {
    it('reads contents, function calls and their responses, and answers with candidates', async () => {
      const { rec, call } = await start();
      const res = await call('/v1beta/models/gemini-3-flash:generateContent', {
        systemInstruction: { parts: [{ text: 'Be brief.' }] },
        contents: [
          { role: 'user', parts: [{ text: 'Weather?' }] },
          { role: 'model', parts: [{ functionCall: { name: 'weather', args: { city: 'Accra' } } }] },
          { role: 'user', parts: [{ functionResponse: { name: 'weather', response: { sky: 'sunny' } } }] },
        ],
        tools: [{ functionDeclarations: [{ name: 'weather', description: 'Weather for a city', parameters: weatherTool.schema }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 64, responseMimeType: 'application/json' },
      }, { 'x-goog-api-key': 't' });
      const body = await res.json();
      expect(body).toMatchObject({ candidates: [{ content: { role: 'model', parts: [{ text: 'hello' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 } });
      const [system, user, model, result] = rec.calls[0].messages;
      expect(system).toEqual({ role: 'system', content: 'Be brief.' });
      expect(user).toEqual({ role: 'user', content: 'Weather?' });
      expect(result).toEqual({ role: 'tool', toolCallId: model.toolCalls![0].id, content: '{"sky":"sunny"}' });
      expect(rec.calls[0]).toMatchObject({ temperature: 0, maxTokens: 64, responseFormat: { type: 'json' } });
    });

    it('streams with alt=sse, or as one JSON array without it', async () => {
      const { call } = await start();
      const body = { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] };
      const sseFrames = await events(await call('/v1beta/models/gemini-3-flash:streamGenerateContent?alt=sse', body, { 'x-goog-api-key': 't' }));
      expect(sseFrames.map(e => e.data.candidates[0].content.parts.map((p: { text?: string }) => p.text ?? '').join('')).join('')).toBe('hello');
      const array = await (await call('/v1beta/models/default:streamGenerateContent', body, { 'x-goog-api-key': 't' })).json();
      expect(array.at(-1)).toMatchObject({ candidates: [{ finishReason: 'STOP' }] });
    });
  });

  describe('Ollama', () => {
    it('streams NDJSON by default, answers JSON with stream: false, and lists tags', async () => {
      const { rec, call } = await start();
      const lines = (await (await call('/api/chat', { model: 'llama3:latest', messages: [{ role: 'user', content: 'hi' }], options: { temperature: 0.2, num_predict: 30 } })).text())
        .trim().split('\n').map(l => JSON.parse(l));
      expect(lines.map(l => l.message.content).join('')).toBe('hello');
      expect(lines.at(-1)).toMatchObject({ done: true, done_reason: 'stop', eval_count: 5 });
      expect(rec.calls[0]).toMatchObject({ temperature: 0.2, maxTokens: 30 });

      const single = await (await call('/api/chat', {
        model: 'x', stream: false, messages: [{ role: 'user', content: 'weather?' }],
        tools: [{ type: 'function', function: { name: 'weather', parameters: weatherTool.schema } }],
      })).json();
      expect(single.message.tool_calls).toEqual([{ id: 'call_w', function: { name: 'weather', arguments: { city: 'Accra' } } }]);

      const tags = await (await call('/api/tags')).json();
      expect(tags.models.map((m: { name: string }) => m.name)).toEqual(['default', 'rec']);
    });
  });

  it('says so, in the format, when no model can answer', async () => {
    const { call } = await start();
    const res = await call('/v1/chat/completions', { model: 'free', messages: [{ role: 'user', content: 'hi' }] });
    expect(res.status).toBe(503);
    expect((await res.json()).error.message).toMatch(/free/i);
    // Streamed too: nothing was sent yet, so the status still says so
    const streamed = await call('/v1/messages', { model: 'free', max_tokens: 5, stream: true, messages: [{ role: 'user', content: 'hi' }] }, { 'x-api-key': 't' });
    expect(streamed.status).toBe(503);
    expect((await streamed.json()).type).toBe('error');
  });

  it('can offer only some formats', async () => {
    const { call } = await start({ models: { formats: ['anthropic'] } });
    expect((await call('/v1/chat/completions', { messages: [{ role: 'user', content: 'hi' }] })).status).toBe(404);
    expect((await call('/v1/messages', { model: 'x', messages: [{ role: 'user', content: 'hi' }] })).status).toBe(200);
  });
});

describe('model names', () => {
  const isProvider = (id: string) => id === 'groq';
  it('names the app’s models, and sends any other name to its default', () => {
    expect(targetFor('free', isProvider)).toEqual({ provider: 'free', model: '' });
    expect(targetFor('free:fast', isProvider)).toEqual({ provider: 'free', model: 'fast' });
    expect(targetFor('groq:openai/gpt-oss-120b', isProvider)).toEqual({ provider: 'groq', model: 'openai/gpt-oss-120b' });
    expect(targetFor('groq:latest', isProvider)).toEqual({ provider: 'groq', model: '' });
    expect(targetFor('claude-sonnet-4-5', isProvider)).toEqual({ model: '' });
    expect(targetFor('openai:gpt-4o', isProvider)).toEqual({ model: '' });
    expect(targetFor(undefined, isProvider)).toEqual({ model: '' });
  });
});
