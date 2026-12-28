/**
 * OpenAI's Responses format: POST /models/v1/responses (Codex speaks only this one).
 *
 * Nothing is stored: a client sends the whole conversation each time, as Codex does. Tools that
 * OpenAI runs itself (web_search, code_interpreter) aren't offered to the model.
 */

import type { CompletionRequest, ContentPart, ModelMessage, ResponseFormat, StreamChunk, ToolCall, ToolSpec } from '@kernova/types';
import { answeredBy, argumentsOf, ModelApiError, sse, textOf, type FormatWriter, type ParsedCall } from './common.js';

type Body = Record<string, any>;

/** What a tool was called in the request, for a name the model uses */
interface ToolOrigin { name: string; namespace?: string; custom?: boolean }

/**
 * The request's tools as plain functions. Two kinds need translating: a custom tool takes free
 * text (Codex's apply_patch), offered as a function with one `input` string; a namespace groups
 * functions (MCP servers), offered as namespace__name.
 */
function readTools(tools: unknown): { specs: ToolSpec[]; origins: Map<string, ToolOrigin> } {
  const specs: ToolSpec[] = [];
  const origins = new Map<string, ToolOrigin>();
  const add = (tool: Body, namespace?: string) => {
    if (typeof tool?.name !== 'string' || !tool.name) return;
    const custom = tool.type === 'custom';
    if (!custom && tool.type !== 'function') return;
    const name = joined(tool.name, namespace);
    const syntax = custom && typeof tool.format?.definition === 'string' ? `\n\nThe input must follow this grammar:\n${tool.format.definition}` : '';
    origins.set(name, { name: tool.name, ...(namespace && { namespace }), ...(custom && { custom }) });
    specs.push({
      name,
      description: `${String(tool.description ?? '')}${syntax}`,
      parameters: custom
        ? { type: 'object', properties: { input: { type: 'string', description: 'The whole input, as text' } }, required: ['input'] }
        : tool.parameters ?? { type: 'object', properties: {} },
    });
  };
  for (const tool of Array.isArray(tools) ? tools as Body[] : []) {
    if (tool?.type === 'namespace' && Array.isArray(tool.tools)) for (const inner of tool.tools as Body[]) add(inner, String(tool.name ?? ''));
    else add(tool);
  }
  return { specs, origins };
}

function joined(name: string, namespace?: unknown): string {
  if (typeof namespace !== 'string' || !namespace) return name;
  return namespace.endsWith('__') ? `${namespace}${name}` : `${namespace}__${name}`;
}

function readContent(content: unknown): Pick<ModelMessage, 'content' | 'parts'> {
  const text = textOf(content);
  if (!Array.isArray(content)) return { content: text };
  const parts: ContentPart[] = [];
  for (const part of content as Body[]) {
    if (part?.type === 'input_image') {
      const url = typeof part.image_url === 'string' ? part.image_url : part.image_url?.url;
      if (!url) throw new ModelApiError(400, 'input_image needs an image_url: uploaded files aren’t supported');
      parts.push({ type: 'image', url: String(url) });
    } else if (typeof part?.text === 'string') parts.push({ type: 'text', text: part.text });
  }
  return { content: text, ...(parts.some(p => p.type !== 'text') && { parts }) };
}

function readInput(body: Body): ModelMessage[] {
  const system: string[] = typeof body.instructions === 'string' && body.instructions ? [body.instructions] : [];
  const messages: ModelMessage[] = [];
  const items: Body[] = typeof body.input === 'string' ? [{ role: 'user', content: body.input }] : Array.isArray(body.input) ? body.input : [];

  const call = (item: Body, args: Record<string, unknown>) => {
    const toolCall: ToolCall = { id: String(item.call_id ?? item.id ?? ''), name: joined(String(item.name ?? ''), item.namespace), arguments: args };
    const last = messages.at(-1);
    // Calls made in one turn arrive as separate items, after the turn's text
    if (last?.role === 'assistant') last.toolCalls = [...(last.toolCalls ?? []), toolCall];
    else messages.push({ role: 'assistant', content: '', toolCalls: [toolCall] });
  };

  for (const item of items) {
    const type = item?.type ?? 'message';
    if (type === 'message') {
      const role = item.role === 'developer' ? 'system' : item.role;
      if (!['system', 'user', 'assistant'].includes(role)) throw new ModelApiError(400, `Unknown message role "${item.role}"`);
      // Many open models take one system message, at the start
      if (role === 'system' && !messages.length) system.push(textOf(item.content));
      else messages.push({ role, ...readContent(item.content) });
    } else if (type === 'function_call') call(item, argumentsOf(item.arguments));
    else if (type === 'custom_tool_call') call(item, { input: String(item.input ?? '') });
    else if (type === 'function_call_output' || type === 'custom_tool_call_output') {
      const output = item.output;
      const { content, parts } = readContent(output);
      messages.push({
        role: 'tool',
        toolCallId: String(item.call_id ?? ''),
        content: content || (parts || output == null || typeof output === 'string' || Array.isArray(output) ? '' : JSON.stringify(output)),
        ...(parts && { parts }),
      });
    } else if (type === 'item_reference') {
      throw new ModelApiError(400, 'Responses aren’t stored here: send the whole conversation in input');
    }
    // Others (reasoning, OpenAI's own tool calls) mean nothing to another model
  }
  if (!messages.length) throw new ModelApiError(400, 'input is required');
  const first = system.filter(Boolean).join('\n\n');
  return first ? [{ role: 'system', content: first }, ...messages] : messages;
}

export function readResponses(body: Body, target: Pick<CompletionRequest, 'provider' | 'model'>): ParsedCall {
  if (body.previous_response_id || body.conversation) {
    throw new ModelApiError(400, 'Responses aren’t stored here: send the whole conversation in input instead of previous_response_id');
  }
  const messages = readInput(body);
  const { specs } = readTools(body.tools);
  const format = body.text?.format;
  let responseFormat: ResponseFormat | undefined;
  if (format?.type === 'json_object') responseFormat = { type: 'json' };
  else if (format?.type === 'json_schema' && format.schema) {
    responseFormat = { type: 'json_schema', schema: format.schema, ...(format.name && { name: format.name }), ...(typeof format.strict === 'boolean' && { strict: format.strict }) };
  }
  const effort = body.reasoning?.effort;
  const request: CompletionRequest = {
    ...target,
    messages,
    ...(typeof body.temperature === 'number' && { temperature: body.temperature }),
    ...(typeof body.max_output_tokens === 'number' && { maxTokens: body.max_output_tokens }),
    ...(specs.length && body.tool_choice !== 'none' && { tools: specs }),
    ...(responseFormat && { responseFormat }),
    ...(['low', 'medium', 'high'].includes(effort) && { reasoning: { effort } }),
  };
  return { request, stream: body.stream === true };
}

const newId = (prefix: string) => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

/** `body` is the request, whose tools say how each call is written back */
export function responsesWriter(body: Body | null): FormatWriter {
  const { origins } = readTools(body?.tools);
  const id = newId('resp');
  const created = Math.floor(Date.now() / 1000);

  const messageItem = (itemId: string, text: string, status = 'completed') => ({
    id: itemId, type: 'message', status, role: 'assistant',
    content: status === 'completed' ? [{ type: 'output_text', text, annotations: [] }] : [],
  });
  const callItem = (call: ToolCall) => {
    const origin = origins.get(call.name) ?? { name: call.name };
    const base = { call_id: call.id || newId('call'), name: origin.name, status: 'completed' };
    if (!origin.custom) {
      return { id: newId('fc'), type: 'function_call', ...base, ...(origin.namespace && { namespace: origin.namespace }), arguments: JSON.stringify(call.arguments ?? {}) };
    }
    const input = call.arguments?.input;
    return { id: newId('ctc'), type: 'custom_tool_call', ...base, ...(origin.namespace && { namespace: origin.namespace }), input: typeof input === 'string' ? input : JSON.stringify(call.arguments ?? {}) };
  };
  const usageOf = (usage?: { promptTokens: number; completionTokens: number; totalTokens: number }) => usage
    ? {
      input_tokens: usage.promptTokens, input_tokens_details: { cached_tokens: 0 },
      output_tokens: usage.completionTokens, output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: usage.totalTokens,
    }
    : null;
  const response = (status: string, model: string, output: unknown[], extra: Record<string, unknown> = {}) => ({
    id, object: 'response', created_at: created, status, model, output,
    error: null, incomplete_details: null, usage: null, store: false, parallel_tool_calls: true, tools: [], tool_choice: 'auto', ...extra,
  });
  const ending = (finish?: string) => finish === 'length'
    ? { status: 'incomplete', extra: { incomplete_details: { reason: 'max_output_tokens' } } }
    : { status: 'completed', extra: {} };

  let sequence = 0;
  const event = (type: string, data: Record<string, unknown>) => sse({ type, sequence_number: sequence++, ...data }, type);

  return {
    streamType: 'text/event-stream',
    json: answer => {
      const output = [
        ...(answer.content ? [messageItem(newId('msg'), answer.content)] : []),
        ...(answer.toolCalls ?? []).map(callItem),
      ];
      const { status, extra } = ending(answer.metadata.finishReason);
      return response(status, answeredBy(answer), output, { ...extra, usage: usageOf(answer.usage) });
    },
    async *stream(chunks: AsyncIterable<StreamChunk>) {
      const output: unknown[] = [];
      const messageId = newId('msg');
      let model = 'kernova';
      let text = '';
      let begun = false;
      let usage: StreamChunk['usage'];
      let finish: string | undefined;
      let calls: ToolCall[] = [];
      const at = { item_id: messageId, output_index: 0, content_index: 0 };
      for await (const chunk of chunks) {
        if (chunk.provider || chunk.model) model = answeredBy(chunk);
        if (!begun) {
          begun = true;
          yield event('response.created', { response: response('in_progress', model, []) });
        }
        if (chunk.content) {
          if (!text) {
            yield event('response.output_item.added', { output_index: 0, item: messageItem(messageId, '', 'in_progress') });
            yield event('response.content_part.added', { ...at, part: { type: 'output_text', text: '', annotations: [] } });
          }
          text += chunk.content;
          yield event('response.output_text.delta', { ...at, delta: chunk.content });
        }
        if (chunk.usage) usage = chunk.usage;
        if (chunk.finishReason) finish = chunk.finishReason;
        if (chunk.done && chunk.toolCalls) calls = chunk.toolCalls;
      }
      if (!begun) yield event('response.created', { response: response('in_progress', model, []) });
      if (text) {
        const item = messageItem(messageId, text);
        yield event('response.output_text.done', { ...at, text });
        yield event('response.content_part.done', { ...at, part: item.content[0] });
        yield event('response.output_item.done', { output_index: 0, item });
        output.push(item);
      }
      for (const call of calls) {
        const item = callItem(call);
        const index = output.length;
        const [field, kind] = 'input' in item ? ['input', 'custom_tool_call_input'] : ['arguments', 'function_call_arguments'];
        const value = (item as Record<string, unknown>)[field];
        yield event('response.output_item.added', { output_index: index, item: { ...item, status: 'in_progress', [field]: '' } });
        yield event(`response.${kind}.delta`, { item_id: item.id, output_index: index, delta: value });
        yield event(`response.${kind}.done`, { item_id: item.id, output_index: index, [field]: value });
        yield event('response.output_item.done', { output_index: index, item });
        output.push(item);
      }
      const { status, extra } = ending(finish);
      yield event(`response.${status}`, { response: response(status, model, output, { ...extra, usage: usageOf(usage) }) });
    },
    error: (status, message) => ({ error: { message, type: status < 500 ? 'invalid_request_error' : 'api_error', code: null, param: null } }),
    streamError: (status, message) => event('response.failed', {
      response: response('failed', 'kernova', [], { error: { code: status === 429 ? 'rate_limit_exceeded' : 'server_error', message } }),
    }),
  };
}
