/**
 * Tool calls written as text: each format becomes a real tool call, only offered tools can be
 * called, a broken one makes the router try the next model, and streams hold back only what
 * could be a tool call.
 */

import { describe, it, expect } from 'vitest';
import type { CompletionRequest, CompletionResponse, StreamChunk } from '@kernova/types';
import type { ModelProvider } from './provider.js';
import { ModelRouter } from './model-router.js';
import { rescueToolCalls, partialMarkerTail, indexOfToolCallMarker } from './tool-call-rescue.js';

const TOOLS = ['get_weather', 'search'];

describe('rescueToolCalls', () => {
  it('1: Kimi / DeepSeek tokens', () => {
    const text = 'Checking.<|tool_calls_section_begin|><|tool_call_begin|>functions.get_weather:0<|tool_call_argument_begin|>{"city":"Accra"}<|tool_call_end|><|tool_calls_section_end|>';
    const r = rescueToolCalls(text, TOOLS);
    expect(r).toMatchObject({ detected: true, cleanText: 'Checking.' });
    expect(r.calls).toEqual([{ id: 'call_rescued_1', name: 'get_weather', arguments: { city: 'Accra' } }]);
  });

  it('1: an opaque ID instead of the name is unreadable', () => {
    const r = rescueToolCalls('<|tool_call_begin|>chatcmpl-tool-bde5<|tool_call_argument_begin|>{"city":"Accra"}<|tool_call_end|>', TOOLS);
    expect(r).toMatchObject({ detected: true, calls: null });
  });

  it('2: Llama / Groq function tags, with and without ">"', () => {
    expect(rescueToolCalls('<function=search>{"q":"kernova"}</function>', TOOLS).calls?.[0]).toMatchObject({ name: 'search', arguments: { q: 'kernova' } });
    expect(rescueToolCalls('<function=search{"q":"kernova"}</function>', TOOLS).calls?.[0]).toMatchObject({ name: 'search', arguments: { q: 'kernova' } });
  });

  it('3: Qwen / Hermes <tool_call>, several calls', () => {
    const r = rescueToolCalls('<tool_call>{"name":"search","arguments":{"q":"a"}}</tool_call>\n<tool_call>{"name":"get_weather","parameters":"{\\"city\\":\\"Kumasi\\"}"}</tool_call>', TOOLS);
    expect(r.calls?.map(c => [c.name, c.arguments])).toEqual([['search', { q: 'a' }], ['get_weather', { city: 'Kumasi' }]]);
    expect(r.calls?.map(c => c.id)).toEqual(['call_rescued_1', 'call_rescued_2']);
  });

  it('3: a cut-off <tool_call> is unreadable', () => {
    expect(rescueToolCalls('<tool_call>{"name":"search","argu', TOOLS)).toMatchObject({ detected: true, calls: null });
  });

  it('4: the whole answer as JSON naming a tool, bare or fenced', () => {
    expect(rescueToolCalls('{"name":"search","arguments":{"q":"x"}}', TOOLS).calls?.[0].name).toBe('search');
    expect(rescueToolCalls('```json\n{"name":"search","arguments":{"q":"x"}}\n```', TOOLS).calls?.[0].name).toBe('search');
  });

  it('4: other JSON answers are left alone', () => {
    const answer = '{"name":"Ama","age":30}';
    expect(rescueToolCalls(answer, TOOLS)).toEqual({ detected: false, calls: null, cleanText: answer });
  });

  it('5: <dots_function_call> with typed parameters', () => {
    const r = rescueToolCalls('<dots_function_call><invoke name="search"><parameter name="q">\nhello world\n</parameter><parameter name="limit">5</parameter><parameter name="exact">true</parameter><parameter name="tags">["a","b"]</parameter></invoke></dots_function_call>', TOOLS);
    expect(r.calls?.[0].arguments).toEqual({ q: 'hello world', limit: 5, exact: true, tags: ['a', 'b'] });
  });

  it('6: <function_calls> with <invoke>', () => {
    const r = rescueToolCalls('Sure.\n<function_calls><invoke name="get_weather"><parameter name="city">Tamale</parameter></invoke></function_calls>', TOOLS);
    expect(r).toMatchObject({ detected: true, cleanText: 'Sure.' });
    expect(r.calls?.[0]).toMatchObject({ name: 'get_weather', arguments: { city: 'Tamale' } });
  });

  it('only tools the request offered can be called', () => {
    expect(rescueToolCalls('<tool_call>{"name":"delete_everything","arguments":{}}</tool_call>', TOOLS)).toMatchObject({ detected: true, calls: null });
    expect(rescueToolCalls('<tool_call>{"name":"search","arguments":{}}</tool_call>', [])).toMatchObject({ detected: true, calls: null });
    expect(rescueToolCalls('{"name":"delete_everything","arguments":{}}', TOOLS).detected).toBe(false);
  });

  it('leaves plain text alone', () => {
    expect(rescueToolCalls('The weather in Accra is sunny.', TOOLS)).toMatchObject({ detected: false, calls: null });
  });

  it('finds markers and partial markers', () => {
    expect(indexOfToolCallMarker('ok <tool_call>{')).toBe(3);
    expect(partialMarkerTail('ok <tool_')).toBe(6);
    expect(partialMarkerTail('a < b')).toBe(0);
  });
});

// ─── In the router ───────────────────────────────────────────────────────────

const weatherTools: CompletionRequest['tools'] = [{ name: 'get_weather', description: 'Weather for a city', parameters: { type: 'object', properties: { city: { type: 'string' } } } }];
const ask: CompletionRequest = { model: '', messages: [{ role: 'user', content: 'Weather in Accra?' }], tools: weatherTools };

/** A provider that answers with `text` (streamed in `pieces`) */
function textProvider(id: string, text: string, pieces: string[] = [text], options: { reasoning?: string } = {}) {
  const calls: CompletionRequest[] = [];
  const provider: ModelProvider & { calls: CompletionRequest[] } = {
    id, name: id, defaultModel: `${id}-model`, calls,
    isAvailable: () => true,
    async complete(request) {
      calls.push(request);
      return reply(id, request.model, text);
    },
    async *stream(request): AsyncGenerator<StreamChunk> {
      calls.push(request);
      if (options.reasoning) yield { content: '', reasoning: options.reasoning, done: false, provider: id, model: request.model };
      for (const piece of pieces) yield { content: piece, done: false, provider: id, model: request.model };
      yield { content: '', done: true, provider: id, model: request.model, finishReason: 'stop', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } };
    },
  };
  return provider;
}

function reply(provider: string, model: string, content: string): CompletionResponse {
  return { content, provider, model, usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }, metadata: { latencyMs: 1, finishReason: 'stop' } };
}

function routerFor(providers: ModelProvider[], chain = true) {
  const r = new ModelRouter({ routing: { default: { provider: providers[0].id, model: '' } }, providers });
  if (chain && providers.length > 1) r.setFallbacks({ provider: providers[0].id, model: '' }, providers.slice(1).map(p => ({ provider: p.id, model: '' })));
  return r;
}

async function collect(stream: AsyncGenerator<StreamChunk>) {
  let text = '';
  let reasoning = '';
  let final: StreamChunk | undefined;
  for await (const chunk of stream) {
    text += chunk.content;
    reasoning += chunk.reasoning ?? '';
    if (chunk.done) final = chunk;
  }
  return { text, reasoning, final };
}

describe('the router rescues tool calls', () => {
  it('a reply with a tool call as text gets a real tool call', async () => {
    const response = await routerFor([textProvider('groq', '<function=get_weather>{"city":"Accra"}</function>')]).complete(ask);
    expect(response.toolCalls).toEqual([{ id: 'call_rescued_1', name: 'get_weather', arguments: { city: 'Accra' } }]);
    expect(response.content).toBe('');
    expect(response.metadata.finishReason).toBe('tool_call');
  });

  it('a request without tools is left alone', async () => {
    const text = '<function=get_weather>{"city":"Accra"}</function>';
    const response = await routerFor([textProvider('groq', text)]).complete({ ...ask, tools: undefined });
    expect(response.content).toBe(text);
    expect(response.toolCalls).toBeUndefined();
  });

  it('a broken tool call goes to the next model', async () => {
    const broken = textProvider('groq', '<tool_call>{"name":"get_weather","argu');
    const good = textProvider('gemini', '<tool_call>{"name":"get_weather","arguments":{"city":"Accra"}}</tool_call>');
    const response = await routerFor([broken, good]).complete(ask);
    expect(response.provider).toBe('gemini');
    expect(response.toolCalls?.[0].name).toBe('get_weather');
    expect(response.metadata.fallbacks?.[0].reason).toMatch(/couldn't be read/);
  });

  it('with one model, a broken tool call is returned as it came', async () => {
    const text = '<tool_call>{"name":"get_weather","argu';
    expect((await routerFor([textProvider('groq', text)]).complete(ask)).content).toBe(text);
  });

  it('a stream sends prose at once and turns the tool call after it into a real one', async () => {
    const pieces = ['Let me check', ' the weather. <tool', '_call>{"name":"get_weather",', '"arguments":{"city":"Accra"}}</tool_call>'];
    const { text, final } = await collect(routerFor([textProvider('groq', pieces.join(''), pieces)]).stream(ask));
    // Text already sent stays sent, its trailing space included
    expect(text).toBe('Let me check the weather. ');
    expect(final?.toolCalls?.[0]).toMatchObject({ name: 'get_weather', arguments: { city: 'Accra' } });
    expect(final?.finishReason).toBe('tool_call');
  });

  it('a stream of plain prose arrives unchanged, a "<" that is no marker included', async () => {
    const pieces = ['It is 30', '°C, and 2 <', ' 3.'];
    const { text, final } = await collect(routerFor([textProvider('groq', pieces.join(''), pieces)]).stream(ask));
    expect(text).toBe('It is 30°C, and 2 < 3.');
    expect(final?.toolCalls).toBeUndefined();
  });

  it('a streamed JSON answer that is no tool call arrives whole', async () => {
    const pieces = ['{"temp"', ': 30}'];
    const { text, final } = await collect(routerFor([textProvider('groq', pieces.join(''), pieces)]).stream(ask));
    expect(text).toBe('{"temp": 30}');
    expect(final?.done).toBe(true);
  });

  it('a streamed JSON tool call becomes a real one', async () => {
    const pieces = ['```json\n{"name":"get_weather",', '"arguments":{"city":"Ho"}}\n```'];
    const { text, final } = await collect(routerFor([textProvider('groq', pieces.join(''), pieces)]).stream(ask));
    expect(text).toBe('');
    expect(final?.toolCalls?.[0].arguments).toEqual({ city: 'Ho' });
  });

  it('a broken streamed tool call goes to the next model before any text was sent', async () => {
    const broken = textProvider('groq', '<tool_call>{"name":"oops"}</tool_call>');
    const good = textProvider('gemini', 'Sunny in Accra.');
    const { text } = await collect(routerFor([broken, good]).stream(ask));
    expect(text).toBe('Sunny in Accra.');
  });

  it('reasoning is passed on while the answer is held', async () => {
    const pieces = ['<function=get_weather>{"city":"Accra"}</function>'];
    const { reasoning, final } = await collect(routerFor([textProvider('groq', pieces[0], pieces, { reasoning: 'Need the weather.' })]).stream(ask));
    expect(reasoning).toBe('Need the weather.');
    expect(final?.toolCalls?.[0].name).toBe('get_weather');
  });
});
