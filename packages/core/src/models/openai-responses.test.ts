/**
 * OpenAI's Responses API: used where Chat Completions can't do tools with reasoning (gpt-5.4+),
 * learned when Chat Completions says so, and replaying the model's encrypted reasoning across a
 * tool loop. fetch is mocked; nothing leaves the machine.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import type { CompletionRequest, StreamChunk } from '@kernova/types';
import { OpenAIProvider } from './openai-provider.js';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockFetch(...responses: Array<() => Response>) {
  const calls: Array<{ url: string; body: any }> = [];
  globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return responses[Math.min(calls.length - 1, responses.length - 1)]();
  }) as typeof fetch;
  return calls;
}

const tools = [{ name: 'weather', description: 'Weather for a city', parameters: { type: 'object', properties: { city: { type: 'string' } } } }];

const toolReply = {
  id: 'resp_1',
  model: 'gpt-5.5-2026-04-23',
  status: 'completed',
  output: [
    { type: 'reasoning', id: 'rs_1', summary: [{ type: 'summary_text', text: 'Need the weather first.' }], encrypted_content: 'ENCRYPTED' },
    { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'weather', arguments: '{"city":"Kumasi"}', status: 'completed' },
  ],
  usage: { input_tokens: 50, output_tokens: 20, total_tokens: 70, output_tokens_details: { reasoning_tokens: 12 } },
};

const textReply = {
  id: 'resp_2',
  model: 'gpt-5.5-2026-04-23',
  status: 'completed',
  output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Take an umbrella.' }] }],
  usage: { input_tokens: 80, output_tokens: 5, total_tokens: 85 },
};

const ask = (model: string, extra: Partial<CompletionRequest> = {}): CompletionRequest => ({
  model,
  messages: [{ role: 'system', content: 'You are Aura.' }, { role: 'user', content: 'Umbrella in Kumasi?' }],
  tools,
  reasoning: { effort: 'medium' },
  ...extra,
});

describe('OpenAI Responses API', () => {
  it('sends tools with reasoning on gpt-5.5 to /responses, statelessly', async () => {
    const calls = mockFetch(() => Response.json(toolReply));
    const response = await new OpenAIProvider({ apiKey: 'k' }).complete(ask('gpt-5.5'));

    expect(calls[0].url).toBe('https://api.openai.com/v1/responses');
    expect(calls[0].body).toMatchObject({
      model: 'gpt-5.5',
      instructions: 'You are Aura.',
      input: [{ role: 'user', content: 'Umbrella in Kumasi?' }],
      tools: [{ type: 'function', name: 'weather', description: 'Weather for a city', parameters: tools[0].parameters }],
      reasoning: { effort: 'medium' },
      store: false,
      include: ['reasoning.encrypted_content'],
      max_output_tokens: 16384,
    });
    expect(calls[0].body.temperature).toBeUndefined();

    expect(response.toolCalls).toEqual([{ id: 'call_1', name: 'weather', arguments: { city: 'Kumasi' } }]);
    expect(response.reasoning).toBe('Need the weather first.');
    expect(response.metadata.finishReason).toBe('tool_call');
    expect(response.usage).toMatchObject({ totalTokens: 70, reasoningTokens: 12 });
  });

  it('sends the reasoning and tool call back with the tool result, as they were', async () => {
    const calls = mockFetch(() => Response.json(toolReply), () => Response.json(textReply));
    const provider = new OpenAIProvider({ apiKey: 'k' });
    const first = await provider.complete(ask('gpt-5.5'));

    const second = await provider.complete(ask('gpt-5.5', {
      messages: [
        ...ask('gpt-5.5').messages,
        { role: 'assistant', content: first.content, toolCalls: first.toolCalls, providerData: first.providerData },
        { role: 'tool', toolCallId: 'call_1', content: '{"rain":80}' },
      ],
    }));

    expect(calls[1].body.input.slice(1)).toEqual([
      { type: 'reasoning', id: 'rs_1', summary: [{ type: 'summary_text', text: 'Need the weather first.' }], encrypted_content: 'ENCRYPTED' },
      { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'weather', arguments: '{"city":"Kumasi"}' },
      { type: 'function_call_output', call_id: 'call_1', output: '{"rain":80}' },
    ]);
    expect(second.content).toBe('Take an umbrella.');
  });

  it('keeps models that take tools with reasoning on Chat Completions', async () => {
    const calls = mockFetch(() => Response.json({ id: 'c', model: 'gpt-5.2', choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }] }));
    await new OpenAIProvider({ apiKey: 'k' }).complete(ask('gpt-5.2'));
    expect(calls[0].url).toBe('https://api.openai.com/v1/chat/completions');
  });

  it('switches a model to /responses when Chat Completions asks, and remembers it', async () => {
    const refusal = () => Response.json(
      { error: { message: 'Function tools with reasoning_effort are not supported for gpt-5.9 in /v1/chat/completions. To use function tools, use /v1/responses' } },
      { status: 400 },
    );
    const calls = mockFetch(refusal, () => Response.json(textReply), () => Response.json(textReply));
    const provider = new OpenAIProvider({ apiKey: 'k' });

    expect((await provider.complete(ask('gpt-6-experimental'))).content).toBe('Take an umbrella.');
    await provider.complete(ask('gpt-6-experimental'));
    expect(calls.map(c => c.url.split('/v1/')[1])).toEqual(['chat/completions', 'responses', 'responses']);
  });

  it('streams text, reasoning summaries, and tool calls', async () => {
    const events = [
      { type: 'response.reasoning_summary_text.delta', delta: 'Checking…' },
      { type: 'response.output_text.delta', delta: 'Take ' },
      { type: 'response.output_text.delta', delta: 'an umbrella.' },
      { type: 'response.output_item.done', item: toolReply.output[1] },
      { type: 'response.completed', response: { ...toolReply, output: [...toolReply.output] } },
    ];
    const sse = events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
    mockFetch(() => new Response(sse, { headers: { 'content-type': 'text/event-stream' } }));

    const chunks: StreamChunk[] = [];
    for await (const chunk of new OpenAIProvider({ apiKey: 'k' }).stream(ask('gpt-5.4-mini'))) chunks.push(chunk);

    expect(chunks.map(c => c.content).join('')).toBe('Take an umbrella.');
    expect(chunks[0].reasoning).toBe('Checking…');
    const done = chunks.at(-1)!;
    expect(done).toMatchObject({ done: true, finishReason: 'tool_call', toolCalls: [{ id: 'call_1', name: 'weather' }] });
    expect((done.providerData?.openai as { responseItems: unknown[] }).responseItems).toHaveLength(2);
  });

  it('asks for structured output in the Responses format', async () => {
    const calls = mockFetch(() => Response.json({ ...textReply, output: [{ type: 'message', content: [{ type: 'output_text', text: '{"take":true}' }] }] }));
    const response = await new OpenAIProvider({ apiKey: 'k', api: 'responses' }).complete({
      model: 'gpt-5.5',
      messages: [{ role: 'user', content: 'Umbrella?' }],
      responseFormat: { type: 'json_schema', name: 'answer', schema: { type: 'object', properties: { take: { type: 'boolean' } } }, strict: true },
    });
    expect(calls[0].body.text).toEqual({ format: { type: 'json_schema', name: 'answer', schema: { type: 'object', properties: { take: { type: 'boolean' } } }, strict: true } });
    expect(response.parsed).toEqual({ take: true });
  });
});
