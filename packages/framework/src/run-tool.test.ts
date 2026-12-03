import { describe, it, expect } from 'vitest';
import { defineTool } from './define-tool.js';
import { runTool } from './run-tool.js';
import { memoryToolStore } from './server/tool-store.js';

const logWorkout = defineTool({
  name: 'log-workout',
  description: 'Log a workout, or list them',
  parameters: {
    action: { type: 'string', description: 'log or list', required: true, enum: ['log', 'list'] },
    minutes: { type: 'number', description: 'How long' },
    kind: { type: 'string', description: 'What kind', default: 'run' },
  },
  execute: async ({ action, minutes, kind }, ctx) => {
    // Typed from the parameters: action is 'log' | 'list', minutes is number | undefined, kind is string
    const workouts = (await ctx.store.get<Array<{ kind: string; minutes: number }>>('workouts')) ?? [];
    if (action === 'list') return { workouts };
    const next = [...workouts, { kind: kind.toUpperCase(), minutes: minutes ?? 0 }];
    await ctx.store.set('workouts', next);
    ctx.log(`logged ${minutes} min`);
    return { logged: next.length };
  },
});

describe('runTool', () => {
  it('runs a tool like an agent would: converted arguments, a store, and captured logs', async () => {
    const { result, logs, store } = await runTool(logWorkout, { action: 'Log', minutes: '30' });
    expect(result).toEqual({ logged: 1 });
    expect(logs).toEqual(['logged 30 min']);
    expect(await store.get('workouts')).toEqual([{ kind: 'RUN', minutes: 30 }]);
  });

  it('can share a store between runs, and pass request details', async () => {
    const store = memoryToolStore({ workouts: [{ kind: 'SWIM', minutes: 20 }] });
    const { result } = await runTool(logWorkout, { action: 'list' }, { store, threadId: 't1', autonomous: true });
    expect(result).toEqual({ workouts: [{ kind: 'SWIM', minutes: 20 }] });
  });

  it("returns the model's error, without running the tool, when arguments don't fit", async () => {
    const { result, store } = await runTool(logWorkout, { action: 'delete' });
    expect(result).toEqual({ error: 'Invalid arguments: "action" must be one of: log, list (got "delete").' });
    expect(await store.list()).toEqual([]);
  });
});
