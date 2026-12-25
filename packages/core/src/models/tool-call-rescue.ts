/**
 * Tool calls written as text (F4 of docs/free-models-plan.md).
 *
 * Open models, free ones most of all, sometimes write a tool call into their answer as text, in
 * the format they were trained on, instead of returning a real tool call. An agent loop then
 * takes the text as the final answer and stops mid-task. This happens most after failover, when
 * a model carries on a conversation another model started.
 *
 * The formats recognized:
 *  1. Kimi / DeepSeek tokens: <|tool_call_begin|>functions.NAME:0<|tool_call_argument_begin|>{...}
 *  2. Llama / Groq function tags: <function=NAME>{...}</function> (or with no ">")
 *  3. Qwen / Hermes: <tool_call>{"name": ..., "arguments": ...}</tool_call>
 *  4. The whole answer as one JSON object, bare or in a ```json fence, naming a requested tool
 *  5. <dots_function_call><invoke name="NAME"><parameter name="k">v</parameter></invoke>...
 *  6. The same <invoke> body inside <function_calls>
 *
 * Only tools the request offered can be called. Text that looks like a tool call but can't be
 * read as one ("detected" without calls) is a broken turn: the router tries the next model
 * rather than hand it on.
 *
 * Ported from FreeLLMAPI's tool-call-rescue (github.com/tashfeenahmed/freellmapi), under its
 * license:
 *
 * MIT License
 *
 * Copyright (c) 2026 Tashfeen Ahmed
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import type { ToolCall } from '@kernova/types';

export interface RescueResult {
  /** The text has tool-call markers (or is a JSON object naming a requested tool) */
  detected: boolean;
  /** The calls, or null when detected but unreadable (a broken turn) */
  calls: ToolCall[] | null;
  /** The text without the tool-call blocks (may be '') */
  cleanText: string;
}

interface ParsedCall {
  name: string;
  args: Record<string, unknown>;
}

/** Text that starts a tool-call block */
const MARKERS = [
  '<|tool_calls_section_begin|>',
  '<|tool_call_begin|>',
  '<tool_call>',
  '<function=',
  '<dots_function_call>',
  '<function_calls>',
] as const;

/** Where the first marker starts in `text`, or -1 */
export function indexOfToolCallMarker(text: string): number {
  let first = -1;
  for (const m of MARKERS) {
    const at = text.indexOf(m);
    if (at !== -1 && (first === -1 || at < first)) first = at;
  }
  return first;
}

/** How much of the end of `text` could be the start of a marker ("<tool_"), to hold back */
export function partialMarkerTail(text: string): number {
  const from = text.lastIndexOf('<');
  if (from === -1) return 0;
  const tail = text.slice(from);
  return MARKERS.some(m => m.length > tail.length && m.startsWith(tail)) ? tail.length : 0;
}

const JSON_FENCE_HEAD = /^```(?:json)?\s*/;

/** The answer so far starts like a JSON tool call ("{" or "```json {") */
export function startsLikeJsonCall(text: string): boolean {
  const t = text.trimStart();
  if (t.startsWith('{')) return true;
  const fence = JSON_FENCE_HEAD.exec(t);
  return fence !== null && t[fence[0].length] === '{';
}

/** The answer so far is too short to tell whether it's a JSON tool call */
export function couldStartLikeJsonCall(text: string): boolean {
  const t = text.trimStart();
  if (t.length === 0) return true;
  if ('```json'.startsWith(t)) return true;
  const fence = JSON_FENCE_HEAD.exec(t);
  return fence !== null && fence[0].length === t.length;
}

/** One balanced JSON object or array starting at text[from], aware of strings */
function balancedJson(text: string, from: number): { json: string; end: number } | null {
  const open = text[from];
  if (open !== '{' && open !== '[') return null;
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return { json: text.slice(from, i + 1), end: i + 1 };
    }
  }
  return null;
}

function objectFrom(json: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(json) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

/** `{"name": ..., "arguments"|"parameters": ...}` naming a requested tool */
function namedJsonCall(json: string, tools: Set<string>): ParsedCall | null {
  const o = objectFrom(json);
  const name = typeof o?.name === 'string' ? o.name : undefined;
  if (!o || !name || !tools.has(name)) return null;
  const raw = o.arguments ?? o.parameters ?? {};
  const args = typeof raw === 'string' ? objectFrom(raw) : raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : undefined;
  return args ? { name, args } : null;
}

type Parsed = { calls: ParsedCall[] | null; cleanText: string };

function cut(text: string, spans: Array<{ from: number; to: number }>): string {
  let clean = text;
  for (const s of [...spans].reverse()) clean = clean.slice(0, s.from) + clean.slice(s.to);
  return clean;
}

/** 1: <|tool_call_begin|>functions.NAME:0<|tool_call_argument_begin|>{...}<|tool_call_end|> */
function tokenFormat(text: string, tools: Set<string>): Parsed {
  const calls: ParsedCall[] = [];
  const clean = text.replaceAll('<|tool_calls_section_begin|>', '').replaceAll('<|tool_calls_section_end|>', '');
  const re = /<\|tool_call_begin\|>\s*([\s\S]*?)\s*<\|tool_call_argument_begin\|>\s*/g;
  const spans: Array<{ from: number; to: number }> = [];
  let all = true;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean)) !== null) {
    const argStart = m.index + m[0].length;
    const jsonStart = clean.indexOf('{', argStart);
    const found = jsonStart === -1 ? null : balancedJson(clean, jsonStart);
    // The name rides in "functions.NAME:IDX"; an opaque ID leaves no way to know the tool
    const name = /^functions\.([A-Za-z0-9_.-]+):\d+$/.exec(m[1].trim())?.[1];
    const args = found ? objectFrom(found.json) : undefined;
    if (name && tools.has(name) && args) calls.push({ name, args });
    else all = false;
    const end = clean.indexOf('<|tool_call_end|>', found?.end ?? argStart);
    spans.push({ from: m.index, to: end === -1 ? (found?.end ?? argStart) : end + '<|tool_call_end|>'.length });
  }
  return { calls: all && calls.length ? calls : null, cleanText: cut(clean, spans).trim() };
}

/** 2: <function=NAME>{...}</function>, with or without the ">" */
function functionTagFormat(text: string, tools: Set<string>): Parsed {
  const calls: ParsedCall[] = [];
  const re = /<function=([A-Za-z0-9_.-]+)\s*>?\s*/g;
  const spans: Array<{ from: number; to: number }> = [];
  let all = true;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const after = m.index + m[0].length;
    const jsonStart = text[after] === '{' || text[after] === '[' ? after : text.indexOf('{', after);
    const found = jsonStart === -1 ? null : balancedJson(text, jsonStart);
    const args = found?.json.startsWith('{') ? objectFrom(found.json) : undefined;
    if (tools.has(m[1]) && args) calls.push({ name: m[1], args });
    else all = false;
    const close = text.indexOf('</function>', found?.end ?? after);
    spans.push({ from: m.index, to: close === -1 ? (found?.end ?? after) : close + '</function>'.length });
  }
  return { calls: all && calls.length ? calls : null, cleanText: cut(text, spans).trim() };
}

/** 3: <tool_call>{...}</tool_call> */
function toolCallTagFormat(text: string, tools: Set<string>): Parsed {
  const calls: ParsedCall[] = [];
  const re = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g;
  let all = true;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const call = namedJsonCall(m[1], tools);
    if (call) calls.push(call);
    else all = false;
  }
  let clean = text.replace(re, '');
  // An opening tag with no close (a cut-off answer) can't be read
  if (clean.includes('<tool_call>')) {
    all = false;
    clean = clean.slice(0, clean.indexOf('<tool_call>'));
  }
  return { calls: all && calls.length ? calls : null, cleanText: clean.trim() };
}

/**
 * A <parameter> value is plain text: drop the line breaks next to the tags (the value's own
 * spaces matter), and give JSON-looking values their type (numbers, booleans, arrays, objects)
 */
function parameterValue(raw: string): unknown {
  const value = raw.replace(/^[ \t]*\r?\n/, '').replace(/\r?\n[ \t]*$/, '');
  const t = value.trim();
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(t)) return Number(t);
  if ((t.startsWith('[') && t.endsWith(']')) || (t.startsWith('{') && t.endsWith('}'))) {
    try {
      return JSON.parse(t);
    } catch {
      // Not JSON: keep the text
    }
  }
  return value;
}

/** 5 and 6: <TAG><invoke name="NAME"><parameter name="k">v</parameter></invoke></TAG> */
function invokeFormat(text: string, tools: Set<string>, tag: 'dots_function_call' | 'function_calls'): Parsed {
  const calls: ParsedCall[] = [];
  const blockRe = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'g');
  const spans: Array<{ from: number; to: number }> = [];
  let all = true;
  let block: RegExpExecArray | null;
  while ((block = blockRe.exec(text)) !== null) {
    spans.push({ from: block.index, to: block.index + block[0].length });
    const invokeRe = /<invoke\s+name\s*=\s*(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_.-]+))\s*>([\s\S]*?)<\/invoke>/g;
    let invoke: RegExpExecArray | null;
    let any = false;
    while ((invoke = invokeRe.exec(block[1])) !== null) {
      any = true;
      const name = invoke[1] ?? invoke[2] ?? invoke[3];
      const args: Record<string, unknown> = {};
      const paramRe = /<parameter\s+name\s*=\s*(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_.-]+))\s*>([\s\S]*?)<\/parameter>/g;
      let p: RegExpExecArray | null;
      while ((p = paramRe.exec(invoke[4] ?? '')) !== null) {
        const key = p[1] ?? p[2] ?? p[3];
        if (key) args[key] = parameterValue(p[4] ?? '');
        else all = false;
      }
      if (name && tools.has(name)) calls.push({ name, args });
      else all = false;
    }
    if (!any) all = false;
  }
  let clean = cut(text, spans);
  const open = `<${tag}>`;
  if (clean.includes(open)) {
    all = false;
    clean = clean.slice(0, clean.indexOf(open));
  }
  return { calls: all && calls.length ? calls : null, cleanText: clean.trim() };
}

/**
 * Reads tool calls written as text in an answer.
 *
 * @param text   the answer
 * @param tools  the names of the tools the request offered; calls must name one
 * @param idPrefix  the IDs given to the calls ("<prefix>_1", ...)
 */
export function rescueToolCalls(text: string, tools: Iterable<string>, idPrefix = 'call_rescued'): RescueResult {
  if (!text) return { detected: false, calls: null, cleanText: text };
  const names = new Set(tools);
  const done = (parsed: Parsed): RescueResult => ({
    detected: true,
    calls: parsed.calls?.map((c, i) => ({ id: `${idPrefix}_${i + 1}`, name: c.name, arguments: c.args })) ?? null,
    cleanText: parsed.cleanText,
  });

  if (text.includes('<|tool_call_begin|>') || text.includes('<|tool_calls_section_begin|>')) return done(tokenFormat(text, names));
  if (text.includes('<function=')) return done(functionTagFormat(text, names));
  if (text.includes('<tool_call>')) return done(toolCallTagFormat(text, names));
  if (text.includes('<dots_function_call>')) return done(invokeFormat(text, names, 'dots_function_call'));
  if (text.includes('<function_calls>')) return done(invokeFormat(text, names, 'function_calls'));

  // 4: the whole answer is one JSON object naming a requested tool. Other JSON answers are left
  // alone: JSON is a normal answer too
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(trimmed);
  const candidate = (fenced ? fenced[1] : trimmed).trim();
  if (candidate.startsWith('{') && candidate.endsWith('}')) {
    const call = namedJsonCall(candidate, names);
    if (call) return done({ calls: [call], cleanText: '' });
  }
  return { detected: false, calls: null, cleanText: text };
}

/** Thrown when an answer has a tool call that can't be read, so the next model is tried */
export class BrokenToolCallError extends Error {
  /** Read by classifyModelError: the model's answer, not the provider, was at fault */
  readonly status = 422;
  constructor(readonly provider: string, readonly model: string, readonly text: string) {
    super(`${provider}/${model} wrote a tool call as text that couldn't be read: ${text.slice(0, 120)}`);
    this.name = 'BrokenToolCallError';
  }
}
