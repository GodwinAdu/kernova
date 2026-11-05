import { describe, it, expect } from 'vitest';
import { prepareArguments, toJsonSchema } from './tool-schema.js';
import type { ToolParameters } from '../types/tool.js';

const parameters: ToolParameters = {
  action: { type: 'string', description: 'What to do', required: true, enum: ['log', 'list'] },
  amount: { type: 'number', description: 'How much' },
  recurring: { type: 'boolean', description: 'Repeats', default: false },
  tags: { type: 'array', description: 'Tags' },
  ids: { type: 'array', description: 'Ids', items: { type: 'number' } },
  options: { type: 'object', description: 'Options' },
  note: { type: 'string', description: 'A note' },
};

describe('toJsonSchema', () => {
  it('gives the model every parameter detail: enum, default, and array item type', () => {
    expect(toJsonSchema(parameters)).toEqual({
      type: 'object',
      properties: {
        action: { type: 'string', description: 'What to do', enum: ['log', 'list'] },
        amount: { type: 'number', description: 'How much' },
        recurring: { type: 'boolean', description: 'Repeats', default: false },
        tags: { type: 'array', description: 'Tags', items: { type: 'string' } },
        ids: { type: 'array', description: 'Ids', items: { type: 'number' } },
        options: { type: 'object', description: 'Options' },
        note: { type: 'string', description: 'A note' },
      },
      required: ['action'],
    });
  });

  it('passes a JSON Schema through, and handles no parameters', () => {
    const schema = { type: 'object', properties: { q: { type: 'string' } } };
    expect(toJsonSchema(schema)).toBe(schema);
    expect(toJsonSchema(undefined)).toEqual({ type: 'object', properties: {} });
  });
});

describe('prepareArguments', () => {
  it('converts what models often send as text, matches enums, and fills defaults', () => {
    expect(prepareArguments(parameters, {
      action: 'LOG', amount: '12.5', tags: 'food, weekly', ids: '[1, 2]', options: '{"a":1}', note: 42, extra: 'kept',
    })).toEqual({
      ok: true,
      params: { action: 'log', amount: 12.5, recurring: false, tags: ['food', 'weekly'], ids: [1, 2], options: { a: 1 }, note: '42', extra: 'kept' },
    });
    expect(prepareArguments(parameters, { action: 'list', recurring: 'yes' })).toEqual({ ok: true, params: { action: 'list', recurring: true } });
  });

  it('drops empty optional values and keeps empty strings for string parameters', () => {
    expect(prepareArguments(parameters, { action: 'list', amount: '', note: '', tags: null })).toEqual({
      ok: true, params: { action: 'list', recurring: false, note: '' },
    });
  });

  it('reports every problem at once, in words a model can act on', () => {
    expect(prepareArguments(parameters, { action: 'delete', amount: 'lots', recurring: 'maybe' })).toEqual({
      ok: false,
      error: 'Invalid arguments: "action" must be one of: log, list (got "delete"); "amount" must be a number; "recurring" must be true or false.',
    });
    expect(prepareArguments(parameters, {})).toEqual({ ok: false, error: 'Invalid arguments: "action" is required.' });
  });

  it('passes arguments for a JSON Schema through unchanged', () => {
    expect(prepareArguments({ type: 'object', properties: {} }, { anything: '1' })).toEqual({ ok: true, params: { anything: '1' } });
  });
});
