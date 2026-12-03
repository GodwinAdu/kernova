/**
 * defineTool — Custom tool definition.
 *
 * Usage:
 *   // agents/tools/log-workout.ts
 *   import { defineTool } from '@kernova/framework';
 *
 *   export default defineTool({
 *     name: 'log-workout',
 *     description: 'Log a workout, or list recent ones',
 *     parameters: {
 *       action: { type: 'string', description: 'log or list', required: true, enum: ['log', 'list'] },
 *       minutes: { type: 'number', description: 'How long (for log)' },
 *     },
 *     // action is 'log' | 'list', minutes is number | undefined
 *     execute: async ({ action, minutes }, ctx) => {
 *       const workouts = (await ctx.store.get<number[]>('workouts')) ?? [];
 *       if (action === 'list') return { workouts };
 *       await ctx.store.set('workouts', [...workouts, minutes ?? 0]);
 *       return { logged: true };
 *     },
 *   });
 */

import type { InferToolParams, ToolContext, ToolDefinition, ToolParameters } from './types/tool.js';

/** A tool definition whose `execute` arguments are typed from its `parameters` */
export type TypedToolDefinition<P extends ToolParameters> = Omit<ToolDefinition<InferToolParams<P>>, 'parameters' | 'execute'> & {
  parameters: P;
  execute: (params: InferToolParams<P>, context: ToolContext) => Promise<unknown>;
};

/**
 * Define a custom tool that agents can use. The arguments of `execute` are typed from
 * `parameters` (required ones and ones with a default are always present; enums become unions),
 * and they're checked before `execute` runs.
 */
export function defineTool<const P extends ToolParameters>(definition: TypedToolDefinition<P>): ToolDefinition<InferToolParams<P>>;
/** Define a tool with an explicit argument type */
export function defineTool<TParams extends Record<string, unknown> = Record<string, unknown>>(definition: ToolDefinition<TParams>): ToolDefinition<TParams>;
export function defineTool(definition: ToolDefinition<any>): ToolDefinition<any> {
  // Validate required fields
  if (!definition.name) {
    throw new Error('defineTool: "name" is required');
  }
  if (!definition.description) {
    throw new Error('defineTool: "description" is required');
  }
  if (!definition.execute) {
    throw new Error('defineTool: "execute" function is required');
  }

  return {
    requiresConfirmation: false,
    ...definition,
  };
}
