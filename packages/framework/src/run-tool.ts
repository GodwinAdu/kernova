/**
 * runTool — run a tool the way an agent would, for tests and quick checks.
 *
 *   import { runTool } from '@kernova/framework';
 *   import logWorkout from '../agents/tools/log-workout';
 *
 *   const { result, store } = await runTool(logWorkout, { action: 'log', minutes: '30' });
 *   // minutes arrived as text and was converted to 30, as it would be in a real run
 *   expect(await store.get('workouts')).toEqual([30]);
 */

import type { ToolContext, ToolDefinition, ToolStore } from './types/tool.js';
import { prepareArguments } from './server/tool-schema.js';
import { memoryToolStore } from './server/tool-store.js';

export interface RunToolOptions extends Partial<Omit<ToolContext, 'log' | 'store'>> {
  /** The store the tool sees (default: a new in-memory store) */
  store?: ToolStore;
}

export interface RunToolResult {
  /** What `execute` returned, or `{ error }` when the arguments didn't fit the parameters */
  result: unknown;
  /** Everything the tool passed to ctx.log */
  logs: string[];
  /** The store the tool used, to check what it saved */
  store: ToolStore;
}

/**
 * Runs `tool` with `args`, checked and converted exactly as in a real run (so an invalid argument
 * returns `{ error }` without calling `execute`), with an in-memory store unless one is given.
 */
export async function runTool(tool: ToolDefinition<any>, args: Record<string, unknown> = {}, options: RunToolOptions = {}): Promise<RunToolResult> {
  const logs: string[] = [];
  const { store = memoryToolStore(), env = {}, ...rest } = options;
  const prepared = prepareArguments(tool.parameters, args);
  if (!prepared.ok) return { result: { error: prepared.error }, logs, store };
  const result = await tool.execute(prepared.params, { ...rest, env, store, log: (message: string) => logs.push(message) });
  return { result, logs, store };
}
