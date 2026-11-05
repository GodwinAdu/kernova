/**
 * Tool parameters, both ways: the JSON Schema the model sees, and checking the arguments the model
 * sends before a tool's `execute` runs.
 */

import type { ToolParameter, ToolParameters } from '../types/tool.js';

/**
 * The JSON Schema for a tool's parameters, with each parameter's type, description, enum,
 * default, and (for arrays) item type. Accepts a JSON Schema object as is.
 */
export function toJsonSchema(parameters: ToolParameters | Record<string, unknown> | undefined): Record<string, unknown> {
  if (!parameters) return { type: 'object', properties: {} };
  if ((parameters as Record<string, unknown>).type === 'object') return parameters as Record<string, unknown>;
  const entries = Object.entries(parameters as ToolParameters);
  return {
    type: 'object',
    properties: Object.fromEntries(entries.map(([name, p]) => {
      const type = p.type ?? 'string';
      return [name, {
        type,
        description: p.description,
        ...(p.enum && p.enum.length > 0 && { enum: [...p.enum] }),
        ...(p.default !== undefined && { default: p.default }),
        // A JSON Schema array needs an item type (OpenAI refuses one without it)
        ...(type === 'array' && { items: { type: p.items?.type ?? 'string' } }),
      }];
    })),
    required: entries.filter(([, p]) => p.required).map(([name]) => name),
  };
}

export type PreparedArguments =
  | { ok: true; params: Record<string, unknown> }
  | { ok: false; error: string };

/** A value converted to the parameter's type, or an error message */
function coerce(name: string, p: ToolParameter, value: unknown): { value: unknown } | { error: string } {
  switch (p.type) {
    case 'number': {
      const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
      return Number.isFinite(n) ? { value: n } : { error: `"${name}" must be a number` };
    }
    case 'boolean': {
      if (typeof value === 'boolean') return { value };
      const text = String(value).trim().toLowerCase();
      if (['true', 'yes', '1'].includes(text)) return { value: true };
      if (['false', 'no', '0'].includes(text)) return { value: false };
      return { error: `"${name}" must be true or false` };
    }
    case 'array': {
      let list = value;
      if (typeof value === 'string') {
        try { list = JSON.parse(value); } catch { list = value.split(',').map(s => s.trim()).filter(Boolean); }
      }
      return Array.isArray(list) ? { value: list } : { error: `"${name}" must be a list` };
    }
    case 'object': {
      let obj = value;
      if (typeof value === 'string') {
        try { obj = JSON.parse(value); } catch { /* reported below */ }
      }
      return obj && typeof obj === 'object' && !Array.isArray(obj) ? { value: obj } : { error: `"${name}" must be an object` };
    }
    default: {
      const text = typeof value === 'string' ? value : typeof value === 'object' ? JSON.stringify(value) : String(value);
      if (!p.enum || p.enum.length === 0) return { value: text };
      const match = p.enum.find(option => option === text) ?? p.enum.find(option => option.toLowerCase() === text.trim().toLowerCase());
      return match !== undefined ? { value: match } : { error: `"${name}" must be one of: ${p.enum.join(', ')} (got "${text}")` };
    }
  }
}

/**
 * Checks and normalizes the arguments a model sent for a tool: required parameters must be
 * there, defaults fill in missing ones, numbers and booleans sent as text are converted, and enum
 * values are matched (case-insensitively). Unknown arguments are passed through.
 */
export function prepareArguments(parameters: ToolParameters | Record<string, unknown> | undefined, args: Record<string, unknown> | undefined): PreparedArguments {
  const params: Record<string, unknown> = { ...(args ?? {}) };
  // A JSON Schema (from a skill or MCP server) is passed through as is
  if ((parameters as Record<string, unknown> | undefined)?.type === 'object') return { ok: true, params };
  const problems: string[] = [];
  for (const [name, p] of Object.entries((parameters ?? {}) as ToolParameters)) {
    const value = params[name];
    if (value === undefined || value === null || (value === '' && p.type !== 'string')) {
      if (p.default !== undefined) params[name] = p.default;
      else if (p.required) problems.push(`"${name}" is required`);
      else delete params[name];
      continue;
    }
    const result = coerce(name, p, value);
    if ('error' in result) problems.push(result.error);
    else params[name] = result.value;
  }
  return problems.length > 0
    ? { ok: false, error: `Invalid arguments: ${problems.join('; ')}.` }
    : { ok: true, params };
}
