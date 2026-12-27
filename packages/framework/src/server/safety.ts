/**
 * The `safety` option (an agent's, or kernova.config's for every agent): free checks of what
 * users send, and optionally of what agents answer, through core's FreeModeration.
 *
 * It runs as the first middleware of each agent route. A flagged message is refused with 400
 * and the option's `message`, before the agent runs or a model is paid for; each refusal is a
 * `governance.safety.flagged` event (with the categories, never the text).
 */

import { generateId, now, SAFETY_CATEGORIES, type FreeModeration, type KernovaKernel, type SafetyCategory } from '@kernova/core';
import type { MiddlewareDefinition } from '../types/middleware.js';

export interface SafetyOptions {
  /** Check what users send (default: true) */
  input?: boolean;
  /** Check what the agent answers, when it isn't streamed (default: false) */
  output?: boolean;
  /** What counts (default: all: sexual, sexual/minors, hate, harassment, self-harm, violence, illicit) */
  categories?: SafetyCategory[];
  /** What the user sees when their message is refused */
  message?: string;
  /** What replaces a flagged answer */
  outputMessage?: string;
  /** When no check service answers: 'allow' lets the message through (default), 'block' refuses it */
  onError?: 'allow' | 'block';
}

export const DEFAULT_SAFETY_MESSAGE = "This message can't be answered: it was flagged by the app's safety check.";
export const DEFAULT_OUTPUT_MESSAGE = "The answer was withheld: it was flagged by the app's safety check.";

/** An agent's safety settings: its own, else the project's; undefined when off */
export function safetyFor(agent: boolean | SafetyOptions | undefined, project: boolean | SafetyOptions | undefined): SafetyOptions | undefined {
  const chosen = agent ?? project;
  if (!chosen) return undefined;
  return chosen === true ? {} : chosen;
}

export function safetyMiddleware(
  options: SafetyOptions,
  moderation: FreeModeration | undefined,
  kernel?: Pick<KernovaKernel, 'events'>,
): MiddlewareDefinition {
  const categories = options.categories?.length ? options.categories : SAFETY_CATEGORIES;
  let warned = false;

  /** The categories found, [] when clean or when the check failed and onError lets it through */
  const check = async (text: string, agentName: string, where: 'input' | 'output'): Promise<SafetyCategory[]> => {
    if (!moderation) {
      if (options.onError === 'block') throw Object.assign(new Error('The safety check has no service to use'), { status: 503 });
      return [];
    }
    try {
      const result = await moderation.check(text, categories);
      if (result.flagged) {
        kernel?.events.publish({
          id: generateId('evt'),
          eventType: 'governance.safety.flagged',
          category: 'governance',
          severity: 'warn',
          timestamp: now(),
          subjectId: agentName,
          subjectType: 'agent',
          actorId: 'safety',
          correlationId: agentName,
          data: { agent: agentName, where, categories: result.categories, source: result.source },
          metadata: { schemaVersion: '1.0.0', source: 'framework-safety', environment: 'runtime' },
        });
      }
      return result.flagged ? result.categories : [];
    } catch (err) {
      if (options.onError === 'block') throw Object.assign(new Error('The safety check is unavailable; try again shortly'), { status: 503 });
      if (!warned) {
        warned = true;
        console.warn(`  ⚠ Safety check unavailable, letting messages through (onError: 'allow'): ${(err as Error).message}`);
      }
      return [];
    }
  };

  return {
    name: 'kernova:safety',
    stage: 'both',
    handler: async (ctx, next) => {
      if (options.input !== false) {
        const found = await check(ctx.input, ctx.agentName, 'input');
        if (found.length) throw Object.assign(new Error(options.message ?? DEFAULT_SAFETY_MESSAGE), { status: 400 });
      }
      await next();
      if (options.output && ctx.response?.content) {
        const found = await check(ctx.response.content, ctx.agentName, 'output');
        if (found.length) ctx.response = { ...ctx.response, content: options.outputMessage ?? DEFAULT_OUTPUT_MESSAGE };
      }
    },
  };
}
