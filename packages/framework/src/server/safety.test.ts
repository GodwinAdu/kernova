import { describe, expect, it, vi } from 'vitest';
import type { FreeModeration } from '@kernova/core';
import { MiddlewareRejection, runWithMiddleware } from './agent-runtime.js';
import { DEFAULT_OUTPUT_MESSAGE, DEFAULT_SAFETY_MESSAGE, safetyFor, safetyMiddleware } from './safety.js';
import type { MiddlewareContext } from '../types/middleware.js';

const ctx = (input: string): MiddlewareContext => ({ agentName: 'assistant', input, threadId: 't', metadata: {} });
const moderation = (bad: string[], fail = false) => ({
  check: vi.fn(async (text: string, categories: string[]) => {
    if (fail) throw new Error('down');
    const found = bad.some(b => text.includes(b)) ? ['harassment'].filter(c => categories.includes(c)) : [];
    return { flagged: found.length > 0, categories: found, source: 'test' };
  }),
}) as unknown as FreeModeration;

describe('safety option', () => {
  it('takes the agent\'s setting over the project\'s', () => {
    expect(safetyFor(undefined, true)).toEqual({});
    expect(safetyFor(false, true)).toBeUndefined();
    expect(safetyFor({ output: true }, undefined)).toEqual({ output: true });
    expect(safetyFor(undefined, undefined)).toBeUndefined();
  });

  it('refuses a flagged message before the agent runs, with an event', async () => {
    const publish = vi.fn();
    const agent = vi.fn(async () => 'hi');
    const mw = safetyMiddleware({}, moderation(['idiot']), { events: { publish } } as never);
    await expect(runWithMiddleware([mw], ctx('you idiot'), agent)).rejects.toMatchObject({ status: 400, message: DEFAULT_SAFETY_MESSAGE });
    expect(agent).not.toHaveBeenCalled();
    expect(publish.mock.calls[0][0]).toMatchObject({ eventType: 'governance.safety.flagged', data: { where: 'input', categories: ['harassment'] } });
    expect(JSON.stringify(publish.mock.calls[0][0])).not.toContain('idiot');

    const fine = ctx('hello');
    await runWithMiddleware([mw], fine, agent);
    expect(fine.response?.content).toBe('hi');
  });

  it('withholds a flagged answer when output is on', async () => {
    const mw = safetyMiddleware({ input: false, output: true }, moderation(['idiot']));
    const c = ctx('hello');
    await runWithMiddleware([mw], c, async () => 'you idiot');
    expect(c.response?.content).toBe(DEFAULT_OUTPUT_MESSAGE);
  });

  it('lets messages through when the check fails, unless onError is block', async () => {
    const allow = ctx('hello');
    await runWithMiddleware([safetyMiddleware({}, moderation([], true))], allow, async () => 'hi');
    expect(allow.response?.content).toBe('hi');
    await expect(runWithMiddleware([safetyMiddleware({ onError: 'block' }, moderation([], true))], ctx('hello'), async () => 'hi'))
      .rejects.toBeInstanceOf(MiddlewareRejection);
    await expect(runWithMiddleware([safetyMiddleware({ onError: 'block' }, undefined)], ctx('hello'), async () => 'hi'))
      .rejects.toMatchObject({ status: 503 });
  });

  it('counts only the categories asked about', async () => {
    const c = ctx('you idiot');
    await runWithMiddleware([safetyMiddleware({ categories: ['violence'] }, moderation(['idiot']))], c, async () => 'ok');
    expect(c.response?.content).toBe('ok');
  });
});
