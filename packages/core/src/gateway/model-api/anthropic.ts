/**
 * Anthropic's Messages format: POST /models/v1/messages (and /v1/messages/count_tokens), so
 * Claude Code and other Anthropic clients can use the app's models (ANTHROPIC_BASE_URL=<app>/models)
 */

import type { CompletionRequest, ContentPart, ModelMessage, StreamChunk, ToolSpec } from '@kernova/types';
import { answeredBy, argumentsOf, dataUri, ModelApiError, sse, textOf, type FormatWriter, type ParsedCall } from './common.js';

type Body = Record<string, any>;

const STOP: Record<string, string> = { stop: 'end_turn', length: 'max_tokens', tool_call: 'tool_use', error: 'end_turn' };

function partOf(block: Body): ContentPart | undefined {
  const source = block.source as Body | undefined;
  if (!source) return undefined;
  const url = source.type === 'base64' ? dataUri(String(source.media_type), String(source.data)) : source.type === 'url' ? String(source.url) : undefined;
  if (!url) return undefined;
  if (block.type === 'image') return { type: 'image', url };
  if (block.type === 'document') return { type: 'file', url, mimeType: source.media_type ?? 'application/pdf' };
  return undefined;
}

export function readAnthropic(body: Body, target: Pick<CompletionRequest, 'provider' | 'model'>): ParsedCall {
  if (!Array.isArray(body.messages) || !body.messages.length) throw new ModelApiError(400, 'messages: Field required');
  const messages: ModelMessage[] = [];
  const system = textOf(body.system);
  if (system) messages.push({ role: 'system', content: system });

  for (const m of body.messages as Body[]) {
    if (m.role !== 'user' && m.role !== 'assistant') throw new ModelApiError(400, `Unknown message role "${m.role}"`);
    if (typeof m.content === 'string') {
      messages.push({ role: m.role, content: m.content });
      continue;
    }
    const blocks: Body[] = Array.isArray(m.content) ? m.content : [];
    if (m.role === 'assistant') {
      const toolCalls = blocks.filter(b => b.type === 'tool_use').map(b => ({ id: String(b.id), name: String(b.name), arguments: argumentsOf(b.input) }));
      messages.push({
        role: 'assistant',
        content: blocks.filter(b => b.type === 'text').map(b => String(b.text ?? '')).join(''),
        ...(toolCalls.length && { toolCalls }),
      });
      continue;
    }
    // Tool results come first in a user turn: each is its own tool message
    for (const b of blocks.filter(b => b.type === 'tool_result')) {
      const text = textOf(b.content);
      messages.push({ role: 'tool', toolCallId: String(b.tool_use_id), content: b.is_error ? `Error: ${text}` : text });
    }
    const rest = blocks.filter(b => b.type !== 'tool_result');
    if (!rest.length) continue;
    const parts: ContentPart[] = [];
    for (const b of rest) {
      if (b.type === 'text') parts.push({ type: 'text', text: String(b.text ?? '') });
      else {
        const part = partOf(b);
        if (part) parts.push(part);
      }
    }
    const content = parts.filter((p): p is Extract<ContentPart, { type: 'text' }> => p.type === 'text').map(p => p.text).join('');
    messages.push({ role: 'user', content, ...(parts.some(p => p.type !== 'text') && { parts }) });
  }

  // Server tools (web search and the like) have no input_schema: they aren't the app's to run
  const tools: ToolSpec[] | undefined = Array.isArray(body.tools)
    ? body.tools.filter((t: Body) => t.input_schema).map((t: Body) => ({ name: String(t.name), description: String(t.description ?? ''), parameters: t.input_schema }))
    : undefined;
  const thinking = body.thinking?.type === 'enabled' && typeof body.thinking.budget_tokens === 'number' ? body.thinking.budget_tokens : undefined;
  const request: CompletionRequest = {
    ...target,
    messages,
    ...(typeof body.temperature === 'number' && { temperature: body.temperature }),
    ...(typeof body.max_tokens === 'number' && { maxTokens: body.max_tokens }),
    ...(Array.isArray(body.stop_sequences) && body.stop_sequences.length && { stopSequences: body.stop_sequences.map(String) }),
    ...(tools?.length && body.tool_choice?.type !== 'none' && { tools }),
    ...(thinking !== undefined && { reasoning: { budgetTokens: thinking } }),
  };
  return { request, stream: body.stream === true };
}

/** A rough count for /v1/messages/count_tokens: about four characters a token */
export function countAnthropicTokens(body: Body): { input_tokens: number } {
  const text = JSON.stringify([body.system ?? '', body.messages ?? [], body.tools ?? []]);
  return { input_tokens: Math.ceil(text.length / 4) };
}

function errorType(status: number): string {
  if (status === 401) return 'authentication_error';
  if (status === 403) return 'permission_error';
  if (status === 404) return 'not_found_error';
  if (status === 413) return 'request_too_large';
  if (status === 429) return 'rate_limit_error';
  if (status >= 500) return 'api_error';
  return 'invalid_request_error';
}

export function anthropicWriter(): FormatWriter {
  const id = `msg_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return {
    streamType: 'text/event-stream',
    json: response => ({
      id,
      type: 'message',
      role: 'assistant',
      model: answeredBy(response),
      content: [
        ...(response.content ? [{ type: 'text', text: response.content }] : []),
        ...(response.toolCalls ?? []).map(c => ({ type: 'tool_use', id: c.id, name: c.name, input: c.arguments })),
      ],
      stop_reason: STOP[response.metadata.finishReason] ?? 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: response.usage.promptTokens, output_tokens: response.usage.completionTokens },
    }),
    async *stream(chunks: AsyncIterable<StreamChunk>) {
      let started = false;
      let index = 0;
      let textOpen = false;
      for await (const chunk of chunks) {
        if (!started) {
          started = true;
          yield sse({
            type: 'message_start',
            message: { id, type: 'message', role: 'assistant', model: answeredBy(chunk), content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } },
          }, 'message_start');
        }
        if (chunk.content) {
          if (!textOpen) {
            textOpen = true;
            yield sse({ type: 'content_block_start', index, content_block: { type: 'text', text: '' } }, 'content_block_start');
          }
          yield sse({ type: 'content_block_delta', index, delta: { type: 'text_delta', text: chunk.content } }, 'content_block_delta');
        }
        if (!chunk.done) continue;
        if (textOpen) {
          yield sse({ type: 'content_block_stop', index }, 'content_block_stop');
          index++;
          textOpen = false;
        }
        for (const call of chunk.toolCalls ?? []) {
          yield sse({ type: 'content_block_start', index, content_block: { type: 'tool_use', id: call.id, name: call.name, input: {} } }, 'content_block_start');
          yield sse({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(call.arguments) } }, 'content_block_delta');
          yield sse({ type: 'content_block_stop', index }, 'content_block_stop');
          index++;
        }
        yield sse({
          type: 'message_delta',
          delta: { stop_reason: STOP[chunk.finishReason ?? 'stop'] ?? 'end_turn', stop_sequence: null },
          usage: { input_tokens: chunk.usage?.promptTokens ?? 0, output_tokens: chunk.usage?.completionTokens ?? 0 },
        }, 'message_delta');
        yield sse({ type: 'message_stop' }, 'message_stop');
      }
    },
    error: (status, message) => ({ type: 'error', error: { type: errorType(status), message } }),
  };
}

export function anthropicModels(names: string[]): unknown {
  return {
    data: names.map(id => ({ type: 'model', id, display_name: id, created_at: '2026-01-01T00:00:00Z' })),
    has_more: false,
    first_id: names[0] ?? null,
    last_id: names.at(-1) ?? null,
  };
}
