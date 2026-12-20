/**
 * defineAgent
 * 
 * The developer-facing API for creating agents.
 * This is the equivalent of Express's `app.get()` or React's `defineComponent()`.
 * 
 * Usage:
 *   import { defineAgent } from '@kernova/core';
 *   
 *   export default defineAgent({
 *     name: 'my-agent',
 *     description: 'Does cool things',
 *     capabilities: [...],
 *     tools: [],
 *     instructions: '...',
 *     async execute(intent, context, tools) {
 *       // Your logic here
 *       return { success: true, summary: '...', evidence: {...}, durationMs: 0 };
 *     }
 *   });
 */

import type {
  AgentDefinition,
  Intent,
  IntentResult,
  ComputedContext,
  Capability,
  ReasoningOptions,
  ResponseFormat,
  ToolPolicy,
  ToolReference,
} from '@kernova/types';
import type { AgentExecutor, AgentTools } from './agents/agent-registry.js';
import type { SkillLibrary } from './skills/skill-library.js';
import { generateId, now } from './utils.js';
import { DEFAULT_AGENT_TIMEOUT_MS, DEFAULT_MODEL_ATTEMPTS, DEFAULT_RETRY_BACKOFF_MS } from './agents/agent-limits.js';

/** Instructions followed by the skills catalog (names and descriptions), when there are skills */
export function withSkillCatalog(instructions: string, skills?: SkillLibrary): string {
  const catalog = skills?.catalog();
  return catalog ? `${instructions.trimEnd()}\n\n${catalog}` : instructions;
}

export interface AgentSpec {
  /** Agent name */
  name: string;

  /** What the agent does */
  description: string;

  /** What the agent is capable of */
  capabilities: Capability[];

  /** Tools the agent can use */
  tools: ToolReference[];

  /** System instructions */
  instructions: string;

  /**
   * Agent Skills this agent can use. Only their names and descriptions are added to the
   * instructions; the model loads a skill's full text when a request needs it, through the
   * skill tools (register them once with `kernel.plugins.register(skillsPlugin(library))`).
   * Give a library, or `library.only([...names])` for some of its skills.
   */
  skills?: SkillLibrary;

  /**
   * The execution function.
   * If not provided, the agent will use the default LLM-backed executor:
   * it sends the intent goal + context to the model and returns the response.
   */
  execute?: (
    intent: Intent,
    context: ComputedContext,
    tools: AgentTools,
  ) => Promise<IntentResult>;

  /** Per-agent self-reflection configuration */
  reflection?: {
    /** Whether reflection is enabled for this agent */
    enabled: boolean;
    /** Confidence score threshold (overrides global, default: 0.7) */
    threshold?: number;
    /** Maximum regeneration attempts (overrides global, default: 2) */
    maxAttempts?: number;
  };

  /**
   * Which tools this agent may use, on top of the kernel-wide `toolPolicy`.
   * Patterns match a tool's own ID (e.g. "shell-exec") or its registered ID; `*` globs are supported.
   */
  toolPolicy?: ToolPolicy;

  /**
   * Model for this agent's calls (default: the kernel's routing). Give a model ID
   * (sent to the default provider), a provider ID (its default model), or both.
   */
  model?: { provider?: string; model?: string };

  /** Sampling temperature for this agent's calls (default: the provider's) */
  temperature?: number;

  /** Maximum tokens per response for this agent's calls (default: the provider's) */
  maxTokens?: number;

  /** Reasoning controls for this agent's calls: `{ effort: 'high' }`, `{ budgetTokens: 8000 }`, ... */
  reasoning?: ReasoningOptions;

  /** Answer shape for this agent's calls: `{ type: 'json' }` or `{ type: 'json_schema', schema }` */
  responseFormat?: ResponseFormat;

  /** Prompt caching: mark the stable start of this agent's prompts as cacheable (Claude, Bedrock) */
  promptCache?: boolean;

  /**
   * The longest one intent may take in this agent, in ms; the intent then fails with "Agent … timed
   * out". Default 120000 (2 minutes); 0 turns it off. The model call in flight is not cancelled.
   */
  timeoutMs?: number;

  /**
   * How many times a model call is tried again when every model in the chain failed for a passing
   * reason (rate limit, server error, timeout, network). Default 1; 0 turns retries off. Tool
   * calls are never repeated.
   */
  retries?: number;
}

export interface DefinedAgent {
  definition: AgentDefinition;
  executor: AgentExecutor;
}

/**
 * Define a new Kernova agent
 */
export function defineAgent(spec: AgentSpec): DefinedAgent {
  const definition: AgentDefinition = {
    id: generateId('agent'),
    type: 'agent_definition',
    version: '1.0.0',
    owner: 'system',
    status: 'active',
    createdAt: now(),
    updatedAt: now(),
    metadata: {
      ...(spec.reflection && { reflection: spec.reflection }),
      ...(spec.toolPolicy && { toolPolicy: spec.toolPolicy }),
      // The skills this agent may load: the skill tools refuse any other
      ...(spec.skills && { skills: spec.skills.list().map(s => s.name) }),
    },
    name: spec.name,
    description: spec.description,
    capabilities: spec.capabilities,
    tools: spec.tools,
    models: spec.model
      ? [{ provider: spec.model.provider ?? '', model: spec.model.model ?? '', purpose: 'reasoning' }]
      : [],
    instructions: withSkillCatalog(spec.instructions, spec.skills),
    memoryConfig: {
      workingMemory: true,
      sessionMemory: true,
      longTermMemory: false,
      workingMemoryLimit: 50,
      sessionMemoryTtl: 3600,
    },
    permissions: [],
    config: {
      retries: { maxAttempts: 1 + (Number.isInteger(spec.retries) && spec.retries! >= 0 ? spec.retries! : DEFAULT_MODEL_ATTEMPTS - 1), backoffMs: DEFAULT_RETRY_BACKOFF_MS },
      timeoutMs: spec.timeoutMs ?? DEFAULT_AGENT_TIMEOUT_MS,
      ...(spec.temperature !== undefined && { temperature: spec.temperature }),
      ...(spec.maxTokens !== undefined && { maxTokens: spec.maxTokens }),
      ...(spec.reasoning && { reasoning: spec.reasoning }),
      ...(spec.responseFormat && { responseFormat: spec.responseFormat }),
      ...(spec.promptCache !== undefined && { promptCache: spec.promptCache }),
    },
  };

  // Default executor: sends the intent to the LLM via the tools.complete() helper
  const executor: AgentExecutor = spec.execute || defaultLLMExecutor;

  return {
    definition,
    executor,
  };
}

/**
 * Default LLM-backed executor.
 * Used when a developer defines an agent without a custom execute function.
 * 
 * It assembles the agent's instructions + context memories + intent goal,
 * sends it to the model router, and returns the result with evidence.
 */
const defaultLLMExecutor: AgentExecutor = async (intent, context, tools) => {
  const startTime = Date.now();

  tools.log(`Processing intent: ${intent.goal}`);

  // Build prompt from context memories and retrieved documents
  let contextBlock = '';
  if (context.memories.length > 0) {
    contextBlock = '\n\nRelevant context:\n' +
      context.memories.map(m => `- ${m.content}`).join('\n');
  }
  if (context.documents) {
    contextBlock += `\n\nRelevant documents:\n${context.documents}`;
  }

  const prompt = `${intent.goal}${contextBlock}`;

  try {
    // If tools are available, use tool-calling mode (LLM decides which tools to use)
    // Otherwise fall back to plain text completion
    const availableTools = tools.listTools();
    const response = availableTools.length > 0
      ? await tools.completeWithTools(prompt)
      : await tools.complete(prompt);

    const durationMs = Date.now() - startTime;

    tools.emit('completed', {
      intentId: intent.id,
      durationMs,
      responseLength: response.length,
    });

    return {
      success: true,
      data: response,
      summary: response,
      evidence: {
        sources: [{
          type: 'memory' as const,
          ref: 'llm-response',
          label: 'LLM completion',
          consultedAt: now(),
        }],
        confidence: 0.85,
        reasoning: `Processed by LLM in ${durationMs}ms`,
      },
      durationMs,
    };
  } catch (error) {
    const durationMs = Date.now() - startTime;
    tools.log(`Error: ${(error as Error).message}`);

    return {
      success: false,
      summary: `Failed to process: ${(error as Error).message}`,
      evidence: {
        sources: [],
        confidence: 0,
        reasoning: `LLM call failed: ${(error as Error).message}`,
      },
      durationMs,
    };
  }
};
