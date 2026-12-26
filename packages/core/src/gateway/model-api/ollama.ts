/** Ollama's format: POST /models/api/chat (streams NDJSON unless stream: false), GET /models/api/tags */

import type { CompletionRequest, ContentPart, ModelMessage, ResponseFormat, StreamChunk, ToolSpec } from '@kernova/types';
import { answeredBy, argumentsOf, dataUri, ModelApiError, ToolCallIds, type FormatWriter, type ParsedCall } from './common.js';
import { fromBase64, imageTypeOf } from '../../models/media.js';

type Body = Record<string, any>;

export function readOllama(body: Body, target: Pick<CompletionRequest, 'provider' | 'model'>): ParsedCall {
  if (!Array.isArray(body.messages) || !body.messages.length) throw new ModelApiError(400, 'messages is required');
  const ids = new ToolCallIds();
  const messages: ModelMessage[] = body.messages.map((m: Body): ModelMessage => {
    if (!['system', 'user', 'assistant', 'tool'].includes(m.role)) throw new ModelApiError(400, `invalid role "${m.role}"`);
    const content = typeof m.content === 'string' ? m.content : '';
    if (m.role === 'tool') return { role: 'tool', content, toolCallId: ids.result(m.tool_name ?? m.name, m.tool_call_id) };
    const message: ModelMessage = { role: m.role, content };
    if (Array.isArray(m.images) && m.images.length) {
      const parts: ContentPart[] = [{ type: 'text', text: content }];
      for (const image of m.images.map(String)) {
        const mimeType = imageTypeOf(fromBase64(image.slice(0, 64)));
        parts.push({ type: 'image', url: dataUri(mimeType, image), mimeType });
      }
      message.parts = parts;
    }
    if (Array.isArray(m.tool_calls) && m.tool_calls.length) {
      message.toolCalls = m.tool_calls.map((c: Body) => {
        const name = String(c.function?.name ?? '');
        return { id: ids.call(name, c.id), name, arguments: argumentsOf(c.function?.arguments) };
      });
    }
    return message;
  });

  const tools: ToolSpec[] | undefined = Array.isArray(body.tools)
    ? body.tools.filter((t: Body) => t.function).map((t: Body) => ({
      name: String(t.function.name),
      description: String(t.function.description ?? ''),
      parameters: t.function.parameters ?? { type: 'object', properties: {} },
    }))
    : undefined;
  const options: Body = body.options ?? {};
  let responseFormat: ResponseFormat | undefined;
  if (body.format === 'json') responseFormat = { type: 'json' };
  else if (body.format && typeof body.format === 'object') responseFormat = { type: 'json_schema', schema: body.format };
  const stop = typeof options.stop === 'string' ? [options.stop] : Array.isArray(options.stop) ? options.stop.map(String) : undefined;
  const request: CompletionRequest = {
    ...target,
    messages,
    ...(typeof options.temperature === 'number' && { temperature: options.temperature }),
    ...(typeof options.num_predict === 'number' && options.num_predict > 0 && { maxTokens: options.num_predict }),
    ...(stop?.length && { stopSequences: stop }),
    ...(tools?.length && { tools }),
    ...(responseFormat && { responseFormat }),
  };
  // Ollama streams unless told not to
  return { request, stream: body.stream !== false };
}

export function ollamaWriter(): FormatWriter {
  const created = () => new Date().toISOString();
  const calls = (list: Array<{ id: string; name: string; arguments: Record<string, unknown> }> | undefined) =>
    list?.length ? { tool_calls: list.map(c => ({ id: c.id, function: { name: c.name, arguments: c.arguments } })) } : {};
  return {
    streamType: 'application/x-ndjson',
    json: response => ({
      model: answeredBy(response),
      created_at: created(),
      message: { role: 'assistant', content: response.content, ...calls(response.toolCalls) },
      done: true,
      done_reason: response.metadata.finishReason === 'length' ? 'length' : 'stop',
      prompt_eval_count: response.usage.promptTokens,
      eval_count: response.usage.completionTokens,
    }),
    async *stream(chunks: AsyncIterable<StreamChunk>) {
      let model = 'kernova';
      for await (const chunk of chunks) {
        if (chunk.provider || chunk.model) model = answeredBy(chunk);
        if (!chunk.done) {
          if (chunk.content) yield `${JSON.stringify({ model, created_at: created(), message: { role: 'assistant', content: chunk.content }, done: false })}\n`;
          continue;
        }
        yield `${JSON.stringify({
          model,
          created_at: created(),
          message: { role: 'assistant', content: chunk.content, ...calls(chunk.toolCalls) },
          done: true,
          done_reason: chunk.finishReason === 'length' ? 'length' : 'stop',
          prompt_eval_count: chunk.usage?.promptTokens ?? 0,
          eval_count: chunk.usage?.completionTokens ?? 0,
        })}\n`;
      }
    },
    error: (_status, message) => ({ error: message }),
  };
}

export function ollamaTags(names: string[]): unknown {
  return {
    models: names.map(name => ({ name, model: name, modified_at: '2026-01-01T00:00:00Z', size: 0, digest: '', details: { family: 'kernova', format: 'api' } })),
  };
}
