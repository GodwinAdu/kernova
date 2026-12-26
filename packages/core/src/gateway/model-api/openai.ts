/** OpenAI's Chat Completions format: POST /models/v1/chat/completions */

import type { CompletionRequest, ContentPart, ModelMessage, ResponseFormat, StreamChunk, ToolSpec } from '@kernova/types';
import { answeredBy, argumentsOf, ModelApiError, sse, textOf, type FormatWriter, type ParsedCall } from './common.js';

type Body = Record<string, any>;

const FINISH: Record<string, string> = { stop: 'stop', length: 'length', tool_call: 'tool_calls', error: 'stop' };

export function readOpenAI(body: Body, target: Pick<CompletionRequest, 'provider' | 'model'>): ParsedCall {
  if (!Array.isArray(body.messages) || !body.messages.length) throw new ModelApiError(400, 'messages is required');
  const messages: ModelMessage[] = body.messages.map((m: Body): ModelMessage => {
    const role = m.role === 'developer' ? 'system' : m.role;
    if (!['system', 'user', 'assistant', 'tool'].includes(role)) throw new ModelApiError(400, `Unknown message role "${m.role}"`);
    const message: ModelMessage = { role, content: textOf(m.content) };
    if (Array.isArray(m.content)) {
      const parts: ContentPart[] = [];
      for (const part of m.content as Body[]) {
        if (part.type === 'text') parts.push({ type: 'text', text: String(part.text ?? '') });
        else if (part.type === 'image_url') parts.push({ type: 'image', url: String(part.image_url?.url ?? part.image_url ?? '') });
        else if (part.type === 'input_audio' && part.input_audio?.data) {
          parts.push({ type: 'audio', url: `data:audio/${part.input_audio.format ?? 'wav'};base64,${part.input_audio.data}` });
        }
      }
      if (parts.some(p => p.type !== 'text')) message.parts = parts;
    }
    if (role === 'tool') message.toolCallId = String(m.tool_call_id ?? '');
    if (Array.isArray(m.tool_calls) && m.tool_calls.length) {
      message.toolCalls = m.tool_calls.map((c: Body) => ({ id: String(c.id ?? ''), name: String(c.function?.name ?? ''), arguments: argumentsOf(c.function?.arguments) }));
    }
    return message;
  });

  const tools: ToolSpec[] | undefined = Array.isArray(body.tools)
    ? body.tools.filter((t: Body) => t.type === 'function' || t.function).map((t: Body) => ({
      name: String(t.function.name),
      description: String(t.function.description ?? ''),
      parameters: t.function.parameters ?? { type: 'object', properties: {} },
    }))
    : undefined;

  let responseFormat: ResponseFormat | undefined;
  if (body.response_format?.type === 'json_object') responseFormat = { type: 'json' };
  else if (body.response_format?.type === 'json_schema' && body.response_format.json_schema?.schema) {
    const s = body.response_format.json_schema;
    responseFormat = { type: 'json_schema', schema: s.schema, ...(s.name && { name: s.name }), ...(s.strict !== undefined && { strict: Boolean(s.strict) }) };
  }

  const stop = typeof body.stop === 'string' ? [body.stop] : Array.isArray(body.stop) ? body.stop.map(String) : undefined;
  const maxTokens = body.max_completion_tokens ?? body.max_tokens;
  const effort = body.reasoning_effort;
  const request: CompletionRequest = {
    ...target,
    messages,
    ...(typeof body.temperature === 'number' && { temperature: body.temperature }),
    ...(typeof maxTokens === 'number' && { maxTokens }),
    ...(stop?.length && { stopSequences: stop }),
    ...(tools?.length && body.tool_choice !== 'none' && { tools }),
    ...(responseFormat && { responseFormat }),
    ...(['low', 'medium', 'high'].includes(effort) && { reasoning: { effort } }),
  };
  return { request, stream: body.stream === true };
}

export function openAIWriter(includeUsage: boolean): FormatWriter {
  const id = `chatcmpl-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const created = Math.floor(Date.now() / 1000);
  return {
    streamType: 'text/event-stream',
    json: response => ({
      id,
      object: 'chat.completion',
      created,
      model: answeredBy(response),
      choices: [{
        index: 0,
        message: {
          role: 'assistant',
          content: response.toolCalls?.length && !response.content ? null : response.content,
          ...(response.toolCalls?.length && {
            tool_calls: response.toolCalls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.arguments) } })),
          }),
        },
        finish_reason: FINISH[response.metadata.finishReason] ?? 'stop',
      }],
      usage: {
        prompt_tokens: response.usage.promptTokens,
        completion_tokens: response.usage.completionTokens,
        total_tokens: response.usage.totalTokens,
      },
    }),
    async *stream(chunks: AsyncIterable<StreamChunk>) {
      let model = 'kernova';
      const frame = (delta: Record<string, unknown>, finish: string | null = null) =>
        sse({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta, finish_reason: finish }] });
      let first = true;
      for await (const chunk of chunks) {
        if (chunk.provider || chunk.model) model = answeredBy(chunk);
        if (first) {
          yield frame({ role: 'assistant', content: '' });
          first = false;
        }
        if (chunk.content) yield frame({ content: chunk.content });
        if (!chunk.done) continue;
        const calls = chunk.toolCalls ?? [];
        if (calls.length) {
          yield frame({
            tool_calls: calls.map((c, index) => ({ index, id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.arguments) } })),
          });
        }
        yield frame({}, FINISH[chunk.finishReason ?? 'stop'] ?? 'stop');
        if (includeUsage && chunk.usage) {
          yield sse({
            id, object: 'chat.completion.chunk', created, model, choices: [],
            usage: { prompt_tokens: chunk.usage.promptTokens, completion_tokens: chunk.usage.completionTokens, total_tokens: chunk.usage.totalTokens },
          });
        }
      }
      yield 'data: [DONE]\n\n';
    },
    error: (status, message) => ({ error: { message, type: status < 500 ? 'invalid_request_error' : 'api_error', code: null } }),
  };
}

export function openAIModels(names: string[]): unknown {
  return { object: 'list', data: names.map(id => ({ id, object: 'model', created: 0, owned_by: 'kernova' })) };
}
