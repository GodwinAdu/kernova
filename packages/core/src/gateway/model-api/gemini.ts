/**
 * The Gemini API's format: POST /models/v1beta/models/{model}:generateContent and
 * :streamGenerateContent (with ?alt=sse, or a JSON array without it)
 */

import type { CompletionRequest, ContentPart, ModelMessage, ResponseFormat, StreamChunk, ToolSpec } from '@kernova/types';
import { answeredBy, argumentsOf, dataUri, ModelApiError, sse, ToolCallIds, type FormatWriter, type ParsedCall } from './common.js';

type Body = Record<string, any>;

const FINISH: Record<string, string> = { stop: 'STOP', length: 'MAX_TOKENS', tool_call: 'STOP', error: 'OTHER' };

export function readGemini(body: Body, target: Pick<CompletionRequest, 'provider' | 'model'>, stream: boolean): ParsedCall {
  if (!Array.isArray(body.contents) || !body.contents.length) throw new ModelApiError(400, '* GenerateContentRequest.contents: contents is not specified');
  const messages: ModelMessage[] = [];
  const system = (body.systemInstruction?.parts ?? []).map((p: Body) => p.text ?? '').join('');
  if (system) messages.push({ role: 'system', content: system });
  const ids = new ToolCallIds();

  for (const c of body.contents as Body[]) {
    const parts: Body[] = Array.isArray(c.parts) ? c.parts : [];
    if (c.role === 'model') {
      const toolCalls = parts.filter(p => p.functionCall).map(p => {
        const name = String(p.functionCall.name);
        return { id: ids.call(name, p.functionCall.id), name, arguments: argumentsOf(p.functionCall.args) };
      });
      messages.push({ role: 'assistant', content: parts.filter(p => typeof p.text === 'string' && !p.thought).map(p => p.text).join(''), ...(toolCalls.length && { toolCalls }) });
      continue;
    }
    for (const p of parts.filter(p => p.functionResponse)) {
      const name = String(p.functionResponse.name);
      messages.push({ role: 'tool', toolCallId: ids.result(name, p.functionResponse.id), content: JSON.stringify(p.functionResponse.response ?? {}) });
    }
    const content: ContentPart[] = [];
    for (const p of parts) {
      if (typeof p.text === 'string') content.push({ type: 'text', text: p.text });
      else if (p.inlineData?.data) {
        const mimeType = String(p.inlineData.mimeType ?? 'application/octet-stream');
        const url = dataUri(mimeType, String(p.inlineData.data));
        content.push(mimeType.startsWith('image/') ? { type: 'image', url, mimeType } : mimeType.startsWith('audio/') ? { type: 'audio', url, mimeType } : { type: 'file', url, mimeType });
      } else if (p.fileData?.fileUri) {
        content.push({ type: 'file', url: String(p.fileData.fileUri), ...(p.fileData.mimeType && { mimeType: p.fileData.mimeType }) });
      }
    }
    if (!content.length) continue;
    const text = content.filter((p): p is Extract<ContentPart, { type: 'text' }> => p.type === 'text').map(p => p.text).join('');
    messages.push({ role: 'user', content: text, ...(content.some(p => p.type !== 'text') && { parts: content }) });
  }

  const tools: ToolSpec[] = (Array.isArray(body.tools) ? body.tools : []).flatMap((t: Body) => t.functionDeclarations ?? []).map((f: Body) => ({
    name: String(f.name),
    description: String(f.description ?? ''),
    parameters: f.parametersJsonSchema ?? f.parameters ?? { type: 'object', properties: {} },
  }));
  const config: Body = body.generationConfig ?? {};
  let responseFormat: ResponseFormat | undefined;
  const schema = config.responseJsonSchema ?? config.responseSchema;
  if (config.responseMimeType === 'application/json') responseFormat = schema ? { type: 'json_schema', schema } : { type: 'json' };
  const budget = config.thinkingConfig?.thinkingBudget;
  const toolMode = body.toolConfig?.functionCallingConfig?.mode;
  const request: CompletionRequest = {
    ...target,
    messages,
    ...(typeof config.temperature === 'number' && { temperature: config.temperature }),
    ...(typeof config.maxOutputTokens === 'number' && { maxTokens: config.maxOutputTokens }),
    ...(Array.isArray(config.stopSequences) && config.stopSequences.length && { stopSequences: config.stopSequences.map(String) }),
    ...(tools.length && toolMode !== 'NONE' && { tools }),
    ...(responseFormat && { responseFormat }),
    ...(typeof budget === 'number' && budget > 0 && { reasoning: { budgetTokens: budget } }),
  };
  return { request, stream };
}

function candidate(text: string, calls: Array<{ id: string; name: string; arguments: Record<string, unknown> }>, finish?: string) {
  const parts = [
    ...(text ? [{ text }] : []),
    ...calls.map(c => ({ functionCall: { id: c.id, name: c.name, args: c.arguments } })),
  ];
  return { content: { role: 'model', parts }, index: 0, ...(finish && { finishReason: finish }) };
}

function usageOf(usage: { promptTokens: number; completionTokens: number; totalTokens: number } | undefined) {
  return usage && { promptTokenCount: usage.promptTokens, candidatesTokenCount: usage.completionTokens, totalTokenCount: usage.totalTokens };
}

const STATUS: Record<number, string> = { 400: 'INVALID_ARGUMENT', 401: 'UNAUTHENTICATED', 403: 'PERMISSION_DENIED', 404: 'NOT_FOUND', 413: 'INVALID_ARGUMENT', 429: 'RESOURCE_EXHAUSTED' };

/** `sseFrames`: ?alt=sse; otherwise a stream is one JSON array, written as it comes */
export function geminiWriter(sseFrames: boolean): FormatWriter {
  return {
    streamType: sseFrames ? 'text/event-stream' : 'application/json',
    json: response => ({
      candidates: [candidate(response.content, response.toolCalls ?? [], FINISH[response.metadata.finishReason] ?? 'STOP')],
      usageMetadata: usageOf(response.usage),
      modelVersion: answeredBy(response),
    }),
    async *stream(chunks: AsyncIterable<StreamChunk>) {
      let model = 'kernova';
      let first = true;
      const frame = (data: unknown) => {
        const out = sseFrames ? sse(data) : `${first ? '[' : ',\n'}${JSON.stringify(data)}`;
        first = false;
        return out;
      };
      for await (const chunk of chunks) {
        if (chunk.provider || chunk.model) model = answeredBy(chunk);
        if (chunk.content && !chunk.done) yield frame({ candidates: [candidate(chunk.content, [])], modelVersion: model });
        if (!chunk.done) continue;
        yield frame({
          candidates: [candidate(chunk.content, chunk.toolCalls ?? [], FINISH[chunk.finishReason ?? 'stop'] ?? 'STOP')],
          usageMetadata: usageOf(chunk.usage),
          modelVersion: model,
        });
      }
      if (!sseFrames) yield first ? '[]' : ']';
    },
    error: (status, message) => ({ error: { code: status, message, status: STATUS[status] ?? (status >= 500 ? 'INTERNAL' : 'FAILED_PRECONDITION') } }),
  };
}

export function geminiModels(names: string[]): unknown {
  return {
    models: names.map(id => ({
      name: `models/${id}`,
      displayName: id,
      supportedGenerationMethods: ['generateContent', 'streamGenerateContent'],
    })),
  };
}
