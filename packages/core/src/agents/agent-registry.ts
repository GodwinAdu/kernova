/**
 * Kernova Agent Registry
 * 
 * Manages agent definitions and instances.
 * Handles agent selection, lifecycle, and execution routing.
 */

import type {
  AgentDefinition,
  AgentInstance,
  Intent,
  IntentResult,
  ComputedContext,
  KernovaId,
  ToolSpec,
  ModelMessage,
  CompletionRequest,
  ToolCall,
} from '@kernova/types';
import { EventBus } from '../events/event-bus.js';
import { ModelRouter } from '../models/model-router.js';
import type { PluginRegistry, ToolCaller, ToolDefinition } from '../plugins/plugin-registry.js';
import { AgentCoordinator, type DelegationResult } from './coordinator.js';
import { generateId, now } from '../utils.js';
import { BudgetExceededError } from '../governance/budget-manager.js';
import { AgentTimeoutError, StreamInterruptedError, agentTimeoutMs, retryPolicy, withAgentTimeout, withModelRetries } from './agent-limits.js';

/** A model reply that asked for tools, handed to an intent in `metadata.firstModelResponse` */
interface FirstModelResponse {
  content?: string;
  toolCalls: ToolCall[];
  providerData?: Record<string, unknown>;
}

/** A tool an agent is running, for showing what it's doing */
export interface ToolStep {
  /** The tool call's ID, the same when it starts and ends */
  id: string;
  /** The tool's name, as the app defined it */
  name: string;
  state: 'running' | 'done' | 'failed';
  /** What the model asked it to do */
  arguments: Record<string, unknown>;
  /** How long it took (when it's done or failed) */
  durationMs?: number;
}

/** A model call an agent makes itself (AgentTools.turn) */
export interface ModelTurnRequest
  extends Partial<Pick<CompletionRequest, 'model' | 'provider' | 'temperature' | 'maxTokens' | 'reasoning' | 'responseFormat' | 'tools'>> {
  messages: ModelMessage[];
  /** Receives the text as it's written */
  onText?: (text: string) => void;
}

/** One model turn: its text, and the tools it asked for */
export interface ModelTurn {
  content: string;
  toolCalls?: ToolCall[];
  providerData?: Record<string, unknown>;
  usage: { promptTokens: number; completionTokens: number; totalTokens: number };
}

/** Agent executor function — the actual logic of an agent */
export type AgentExecutor = (
  intent: Intent,
  context: ComputedContext,
  tools: AgentTools,
) => Promise<IntentResult>;

/** Tools available to an agent during execution */
export interface AgentTools {
  /** Emit a sub-event */
  emit: (eventType: string, data: Record<string, unknown>) => void;

  /** Store a memory */
  remember: (content: string, layer?: string) => Promise<void>;

  /** Query memories */
  recall: (query: string) => Promise<string[]>;

  /** Log a message */
  log: (message: string) => void;

  /** Call the LLM directly (simple text completion). `system` replaces the agent's instructions */
  complete: (prompt: string, options?: { system?: string }) => Promise<string>;

  /**
   * One model call with messages and tools of your own, for an agent that runs its own loop.
   * Uses the agent's model, with its fallbacks and retries, unless the request names another.
   * Tools are only offered: run the ones in `toolCalls` yourself, add the turn and their results
   * to the messages, and call again.
   */
  turn: (request: ModelTurnRequest) => Promise<ModelTurn>;

  /** Earlier turns of the conversation, oldest first */
  conversation: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;

  /** Send text to whoever is waiting for the reply, as it's written (nothing when nobody streams it) */
  say: (text: string) => void;

  /** Whether the reply is being streamed */
  streaming: boolean;

  /** Whether part of the reply has already been sent, so it can't be started again */
  streamed: () => boolean;

  /**
   * Stream a response from the LLM token-by-token.
   * Returns an async generator yielding text chunks.
   */
  stream: (prompt: string) => AsyncGenerator<string>;

  /**
   * Stream and collect the full response as a string.
   * Convenience wrapper over stream() that concatenates all chunks.
   */
  streamToString: (prompt: string) => Promise<string>;

  /**
   * Call the LLM with tool-calling enabled.
   * The LLM can invoke registered plugin tools and reason over results.
   * Returns the final text response after all tool calls are resolved.
   * `system` replaces the agent's instructions for this call.
   */
  completeWithTools: (prompt: string, toolNames?: string[], options?: { system?: string }) => Promise<string>;

  /** Execute a plugin tool directly */
  useTool: (toolId: string, params: Record<string, unknown>) => Promise<unknown>;

  /** List available tools */
  listTools: () => ToolDefinition[];

  /** Delegate a task to a specific named agent */
  delegate: (agentName: string, goal: string) => Promise<DelegationResult>;

  /** Ask any agent (kernel picks the best one) */
  ask: (goal: string) => Promise<DelegationResult>;

  /** Broadcast to all agents, return first success */
  broadcast: (goal: string) => Promise<DelegationResult>;
}

interface RegisteredAgent {
  definition: AgentDefinition;
  executor: AgentExecutor;
}

/** Who is calling a tool: the agent, and the skills it may load (from its definition's metadata.skills) */
function toolCaller(definition: AgentDefinition, instanceId: string): ToolCaller {
  const skills = definition.metadata?.skills;
  return {
    agentId: instanceId,
    agentName: definition.name,
    skills: Array.isArray(skills) ? skills.map(String) : [],
  };
}

export class AgentRegistry {
  private agents: Map<KernovaId, RegisteredAgent> = new Map();
  private instances: Map<KernovaId, AgentInstance> = new Map();
  private eventBus: EventBus;
  private modelRouter: ModelRouter;
  private pluginRegistry: PluginRegistry | null = null;
  private memoryEngine: any = null; // Set by kernel
  private coordinator: AgentCoordinator;
  private debug = false;

  constructor(eventBus: EventBus, modelRouter: ModelRouter) {
    this.eventBus = eventBus;
    this.modelRouter = modelRouter;
    this.coordinator = new AgentCoordinator(this, eventBus);
  }

  /** Connect the plugin registry (called by kernel after construction) */
  setPluginRegistry(registry: PluginRegistry): void {
    this.pluginRegistry = registry;
  }

  /** Connect the memory engine (called by kernel after construction) */
  setMemoryEngine(memory: any): void {
    this.memoryEngine = memory;
  }

  /** The kernel's environment, carried by every agent event (kernel config, else NODE_ENV) */
  environment: string = process.env.NODE_ENV || 'development';

  /** Set the environment agent events carry (called by the kernel) */
  setEnvironment(environment: string | undefined): void {
    if (environment) this.environment = environment;
  }

  /** Print agent `log()` messages to the console (off by default; they are always emitted as events) */
  setDebug(enabled: boolean): void {
    this.debug = enabled;
  }

  async start(): Promise<void> {
    // Initialize agent system
  }

  async stop(): Promise<void> {
    // Gracefully shut down all agent instances
    for (const instance of this.instances.values()) {
      instance.state = 'offline';
    }
  }

  /**
   * Register an agent definition with its executor
   */
  register(definition: AgentDefinition, executor: AgentExecutor): void {
    this.agents.set(definition.id, { definition, executor });

    this.eventBus.publish({
      id: generateId('evt'),
      eventType: 'agent.registered',
      category: 'agent',
      severity: 'info',
      timestamp: now(),
      subjectId: definition.id,
      subjectType: 'agent_definition',
      actorId: 'system',
      correlationId: definition.id,
      data: {
        name: definition.name,
        capabilities: definition.capabilities.map(c => c.name),
      },
      metadata: {
        schemaVersion: '1.0.0',
        source: 'agent-registry',
        environment: this.environment,
      },
    });
  }

  /**
   * Select the best agent for a given intent.
   * Uses capability matching to score agents and pick the best fit.
   */
  async selectAgent(intent: Intent, context: ComputedContext): Promise<AgentInstance | null> {
    if (this.agents.size === 0) return null;

    // Score each agent based on capability match
    let bestScore = -1;
    let bestDefinition: AgentDefinition | null = null;

    for (const [_, { definition }] of this.agents) {
      const score = this.scoreAgent(definition, intent);
      if (score > bestScore) {
        bestScore = score;
        bestDefinition = definition;
      }
    }

    if (!bestDefinition) return null;
    return this.getOrCreateInstance(bestDefinition);
  }

  /**
   * Score an agent's fit for an intent (higher is better).
   * Considers capability confidence, description match, and intent type.
   */
  private scoreAgent(definition: AgentDefinition, intent: Intent): number {
    let score = 0;

    // Base score from capabilities
    for (const cap of definition.capabilities) {
      score += cap.confidence;
    }

    // Bonus if agent description mentions keywords from the goal
    const goalWords = intent.goal.toLowerCase().split(/\s+/);
    const descWords = definition.description.toLowerCase();
    for (const word of goalWords) {
      if (word.length > 3 && descWords.includes(word)) {
        score += 0.2;
      }
    }

    // Bonus for capability name matching intent type
    for (const cap of definition.capabilities) {
      if (cap.id === intent.intentType || cap.name.toLowerCase() === intent.intentType) {
        score += 0.5;
      }
    }

    return score;
  }

  /**
   * Select an agent by name (for delegation)
   */
  async selectAgentByName(name: string, intent: Intent, context: ComputedContext): Promise<AgentInstance | null> {
    for (const [id, { definition }] of this.agents) {
      if (definition.name === name) {
        return this.getOrCreateInstance(definition);
      }
    }
    return null;
  }

  /**
   * Execute an intent through a specific agent
   *
   * @param options.allowedTools - IDs of the plugin tools this execution may see and call
   *   (after tool policies). All registered tools when omitted.
   */
  async execute(
    instance: AgentInstance,
    intent: Intent,
    context: ComputedContext,
    options: { allowedTools?: string[]; onToken?: (token: string) => void; onTool?: (step: ToolStep) => void } = {},
  ): Promise<IntentResult> {
    const registered = this.agents.get(instance.definitionId);
    if (!registered) {
      throw new Error(`No executor found for agent ${instance.definitionId}`);
    }

    // Update instance state
    instance.state = 'executing';
    instance.activeIntents.push(intent.id);

    const allowed = options.allowedTools ? new Set(options.allowedTools) : null;
    const visibleTools = (): ToolDefinition[] => {
      const all = this.pluginRegistry?.listTools() ?? [];
      return allowed ? all.filter(t => allowed.has(t.id)) : all;
    };

    // Earlier turns of the conversation thread (if any) go between the instructions and the prompt
    const history: ModelMessage[] = (context.conversation ?? []).map(turn => ({
      role: turn.role,
      content: turn.content,
    }));
    // Tool calls the model already made for this request (a streamed reply that asked for tools):
    // the first tool loop starts from them instead of asking the model the same question again
    let firstResponse = intent.metadata?.firstModelResponse as FirstModelResponse | undefined;
    const takeFirstResponse = () => {
      const taken = firstResponse;
      firstResponse = undefined;
      return taken;
    };

    // What has been sent can't be taken back: a failure after that isn't answered again from the start
    let sent = false;
    const onToken = options.onToken && ((token: string) => {
      if (token) sent = true;
      options.onToken!(token);
    });

    const messagesFor = (prompt: string, system?: string): ModelMessage[] => [
      { role: 'system', content: system ?? registered.definition.instructions },
      ...history,
      { role: 'user', content: prompt },
    ];

    // Create tools interface for this execution
    const self = this;
    const tools: AgentTools = {
      emit: (eventType, data) => {
        this.eventBus.publish({
          id: generateId('evt'),
          eventType: `agent.${eventType}`,
          category: 'agent',
          severity: 'info',
          timestamp: now(),
          subjectId: instance.id,
          subjectType: 'agent_instance',
          actorId: instance.id,
          correlationId: intent.id,
          data,
          metadata: {
            schemaVersion: '1.0.0',
            source: registered.definition.name,
            environment: this.environment,
          },
        });
      },
      remember: async (content, layer) => {
        if (self.memoryEngine) {
          await self.memoryEngine.store({
            content,
            layer: (layer as any) || 'session',
            owner: intent.owner,
            source: { type: 'agent', ref: instance.id },
          });
        }
      },
      recall: async (query) => {
        if (self.memoryEngine) {
          const results = await self.memoryEngine.query({ query, ownerId: intent.owner, limit: 5 });
          return results.map((m: any) => m.content);
        }
        return [];
      },
      log: (message) => {
        tools.emit('log', { message });
        if (self.debug) console.log(`[Agent:${registered.definition.name}] ${message}`);
      },
      conversation: context.conversation ?? [],
      say: (text) => onToken?.(text),
      streaming: Boolean(onToken),
      streamed: () => sent,
      turn: async ({ onText, ...request }) => {
        const full: CompletionRequest = {
          ...self.modelSettings(registered.definition),
          ...request,
          metadata: { intentId: intent.id, agentId: instance.id, purpose: 'reasoning' },
        };
        // With nobody reading along, a reply that breaks off halfway can simply be asked for again
        const turn: ModelTurn = onText
          ? await self.streamTurn(registered, intent, full, onText)
          : await self.callModel(registered, intent.id, () => self.modelRouter.complete(full));
        instance.metrics.tokensConsumed += turn.usage.totalTokens;
        return turn;
      },
      complete: async (prompt: string, { system } = {}) => {
        if (onToken) {
          const turn = await self.streamTurn(registered, intent, {
            messages: messagesFor(prompt, system),
            ...self.modelSettings(registered.definition),
            metadata: { intentId: intent.id, agentId: instance.id, purpose: 'reasoning' },
          }, onToken);
          instance.metrics.tokensConsumed += turn.usage.totalTokens;
          return turn.content;
        }
        const response = await self.callModel(registered, intent.id, () => this.modelRouter.complete({
          messages: messagesFor(prompt, system),
          ...self.modelSettings(registered.definition),
          metadata: {
            intentId: intent.id,
            agentId: instance.id,
            purpose: 'reasoning',
          },
        }));
        instance.metrics.tokensConsumed += response.usage.totalTokens;
        return response.content;
      },
      stream: async function*(prompt: string) {
        const generator = self.modelRouter.stream({
          messages: messagesFor(prompt),
          ...self.modelSettings(registered.definition),
          metadata: {
            intentId: intent.id,
            agentId: instance.id,
            purpose: 'reasoning',
          },
        });
        for await (const chunk of generator) {
          if (chunk.content) yield chunk.content;
          if (chunk.done && chunk.usage) {
            instance.metrics.tokensConsumed += chunk.usage.totalTokens;
          }
        }
      },
      streamToString: async (prompt: string) => {
        let result = '';
        const generator = self.modelRouter.stream({
          messages: messagesFor(prompt),
          ...self.modelSettings(registered.definition),
          metadata: { intentId: intent.id, agentId: instance.id, purpose: 'reasoning' },
        });
        for await (const chunk of generator) {
          result += chunk.content;
          if (chunk.done && chunk.usage) {
            instance.metrics.tokensConsumed += chunk.usage.totalTokens;
          }
        }
        return result;
      },
      completeWithTools: async (prompt: string, toolNames?: string[], { system } = {}) => {
        return self.completeWithToolLoop(registered, instance, intent, messagesFor(prompt, system), visibleTools(), toolNames, 10, takeFirstResponse(), onToken, options.onTool);
      },
      useTool: async (toolId: string, params: Record<string, unknown>) => {
        if (!self.pluginRegistry) {
          throw new Error('Plugin registry not available. Cannot use tools.');
        }
        const tool = self.pluginRegistry.getTool(toolId);
        if (tool && allowed && !allowed.has(tool.id)) {
          throw new Error(`Tool "${toolId}" is not allowed for this agent.`);
        }
        return self.pluginRegistry.executeTool(toolId, params, toolCaller(registered.definition, instance.id));
      },
      listTools: () => visibleTools(),
      delegate: async (agentName: string, goal: string) => {
        const depth = (intent.metadata?.depth as number) || 0;
        return self.coordinator.delegate(agentName, goal, intent.id, depth, context);
      },
      ask: async (goal: string) => {
        const depth = (intent.metadata?.depth as number) || 0;
        return self.coordinator.ask(goal, intent.id, depth, context);
      },
      broadcast: async (goal: string) => {
        const depth = (intent.metadata?.depth as number) || 0;
        return self.coordinator.broadcast(goal, intent.id, depth, context);
      },
    };

    const startTime = Date.now();

    try {
      let result: IntentResult;
      try {
        result = await withAgentTimeout(
          registered.executor(intent, context, tools),
          agentTimeoutMs(registered.definition.config?.timeoutMs),
          registered.definition.name,
        );
      } catch (error) {
        if (!(error instanceof AgentTimeoutError)) throw error;
        // A timeout is the intent's failure, reported like any other
        tools.emit('timed_out', { intentId: intent.id, timeoutMs: error.timeoutMs });
        result = {
          success: false,
          summary: error.message,
          evidence: { sources: [], confidence: 0, reasoning: error.message },
          durationMs: Date.now() - startTime,
        };
      }

      // Update metrics
      instance.metrics.intentsProcessed++;
      instance.metrics.avgResponseMs =
        (instance.metrics.avgResponseMs * (instance.metrics.intentsProcessed - 1) + (Date.now() - startTime)) /
        instance.metrics.intentsProcessed;

      if (result.success) {
        instance.metrics.successRate =
          ((instance.metrics.successRate * (instance.metrics.intentsProcessed - 1)) + 1) /
          instance.metrics.intentsProcessed;
      }

      return result;
    } finally {
      // Remove from active intents
      instance.activeIntents = instance.activeIntents.filter(id => id !== intent.id);
      instance.state = instance.activeIntents.length > 0 ? 'executing' : 'idle';
    }
  }

  /**
   * Get or create an instance for a definition
   */
  private getOrCreateInstance(definition: AgentDefinition): AgentInstance {
    // Look for existing idle instance
    for (const instance of this.instances.values()) {
      if (instance.definitionId === definition.id && instance.state === 'idle') {
        return instance;
      }
    }

    // Create new instance
    const instance: AgentInstance = {
      id: generateId('agent_inst'),
      type: 'agent_instance',
      version: '1.0.0',
      owner: definition.owner,
      status: 'active',
      createdAt: now(),
      updatedAt: now(),
      metadata: {},
      definitionId: definition.id,
      state: 'idle',
      activeIntents: [],
      metrics: {
        intentsProcessed: 0,
        successRate: 0,
        avgResponseMs: 0,
        tokensConsumed: 0,
        uptimeMs: 0,
      },
    };

    this.instances.set(instance.id, instance);
    return instance;
  }

  /**
   * Unregister an agent by definition ID.
   * Removes the agent definition and any associated instances.
   */
  unregister(definitionId: KernovaId): boolean {
    const registered = this.agents.get(definitionId);
    if (!registered) return false;

    this.agents.delete(definitionId);

    // Remove associated instances
    for (const [instanceId, instance] of this.instances) {
      if (instance.definitionId === definitionId) {
        instance.state = 'offline';
        this.instances.delete(instanceId);
      }
    }

    this.eventBus.publish({
      id: generateId('evt'),
      eventType: 'agent.unregistered',
      category: 'agent',
      severity: 'info',
      timestamp: now(),
      subjectId: definitionId,
      subjectType: 'agent_definition',
      actorId: 'system',
      correlationId: definitionId,
      data: {
        name: registered.definition.name,
      },
      metadata: {
        schemaVersion: '1.0.0',
        source: 'agent-registry',
        environment: this.environment,
      },
    });

    return true;
  }

  /** Get registered agent count */
  count(): number {
    return this.agents.size;
  }

  /** List all registered agents */
  list(): AgentDefinition[] {
    return Array.from(this.agents.values()).map(a => a.definition);
  }

  /**
   * The model settings an agent's calls use: its first model reference (provider and/or model)
   * and its temperature, maxTokens, reasoning, response format, and prompt caching.
   * Without a model reference the kernel's routing decides.
   */
  private modelSettings(
    definition: AgentDefinition,
  ): Pick<CompletionRequest, 'model' | 'provider' | 'temperature' | 'maxTokens' | 'reasoning' | 'responseFormat' | 'cache'> {
    const primary = definition.models?.[0];
    const config = definition.config;
    return {
      model: primary?.model ?? '',
      ...(primary?.provider && { provider: primary.provider }),
      ...(config?.temperature !== undefined && { temperature: config.temperature }),
      ...(config?.maxTokens !== undefined && { maxTokens: config.maxTokens }),
      ...(config?.reasoning && { reasoning: config.reasoning }),
      ...(config?.responseFormat && { responseFormat: config.responseFormat }),
      ...(config?.promptCache && { cache: true }),
    };
  }

  /**
   * Tool-calling loop.
   * Sends prompt to LLM with tool definitions. If LLM requests tool calls,
   * executes them, feeds results back, and loops until LLM responds with text.
   */
  /**
   * One model turn streamed to `onToken` as it is written: the text, and any tool calls the
   * model asked for at the end. It is retried like any model call only while nothing has been
   * sent yet; after that a failure is a StreamInterruptedError, which is never retried.
   */
  private streamTurn(
    registered: RegisteredAgent,
    intent: Intent,
    request: CompletionRequest,
    onToken: (token: string) => void,
  ): Promise<ModelTurn> {
    return this.callModel(registered, intent.id, async () => {
      const turn: ModelTurn = { content: '', usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 } };
      try {
        for await (const chunk of this.modelRouter.stream(request)) {
          if (chunk.content) {
            turn.content += chunk.content;
            onToken(chunk.content);
          }
          if (chunk.done) {
            if (chunk.usage) turn.usage = chunk.usage;
            if (chunk.toolCalls?.length) turn.toolCalls = chunk.toolCalls;
            if (chunk.providerData) turn.providerData = chunk.providerData;
          }
        }
      } catch (error) {
        throw turn.content ? new StreamInterruptedError(error) : error;
      }
      return turn;
    });
  }

  /**
   * One model call for an agent, tried again after a pause when it fails for a passing reason
   * (agent-limits.ts). Each retry is published as `agent.model_retry`.
   */
  private callModel<T>(registered: RegisteredAgent, intentId: string, call: () => Promise<T>): Promise<T> {
    return withModelRetries(call, retryPolicy(registered.definition.config?.retries), (attempt, error, waitMs) => {
      this.eventBus.publish({
        id: generateId('evt'),
        eventType: 'agent.model_retry',
        category: 'agent',
        severity: 'warn',
        timestamp: now(),
        subjectId: registered.definition.id,
        subjectType: 'agent_definition',
        actorId: registered.definition.id,
        correlationId: intentId,
        data: { attempt, waitMs, error: error instanceof Error ? error.message : String(error) },
        metadata: { schemaVersion: '1.0.0', source: registered.definition.name, environment: this.environment },
      });
    });
  }

  private async completeWithToolLoop(
    registered: RegisteredAgent,
    instance: AgentInstance,
    intent: Intent,
    initialMessages: ModelMessage[],
    tools: ToolDefinition[],
    toolNames?: string[],
    maxIterations = 10,
    firstResponse?: FirstModelResponse,
    onToken?: (token: string) => void,
    onTool?: (step: ToolStep) => void,
  ): Promise<string> {
    if (!this.pluginRegistry) {
      // No plugin registry — fall back to plain completion
      const response = await this.callModel(registered, intent.id, () => this.modelRouter.complete({
        messages: initialMessages,
        ...this.modelSettings(registered.definition),
      }));
      instance.metrics.tokensConsumed += response.usage.totalTokens;
      return response.content;
    }

    // Narrow to the requested tools, if any
    let availableTools = tools;
    if (toolNames?.length) {
      availableTools = availableTools.filter(t =>
        toolNames.some(name => t.id.includes(name) || t.name === name)
      );
    }

    // Registered tool IDs already match the function-name pattern providers require
    const toolSpecs: ToolSpec[] = availableTools.map(t => ({
      name: t.id,
      description: t.description,
      parameters: t.parameters,
    }));
    const offered = new Set(toolSpecs.map(t => t.name));

    const messages: ModelMessage[] = [...initialMessages];

    // Usable only if it calls tools this loop offers (otherwise the model is asked as usual)
    const seeded = firstResponse?.toolCalls?.length && firstResponse.toolCalls.every(tc => offered.has(tc.name))
      ? {
        content: firstResponse.content ?? '',
        toolCalls: firstResponse.toolCalls,
        providerData: firstResponse.providerData,
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      }
      : undefined;

    // Streamed text of each turn reaches `onToken`; a blank line separates one turn's text from the next
    let sentText = Boolean(seeded?.content);
    let turnStarted = false;
    const streamToken = onToken && ((token: string) => {
      if (!turnStarted && sentText) onToken('\n\n');
      turnStarted = true;
      sentText = true;
      onToken(token);
    });

    // Tool-calling loop
    for (let iteration = 0; iteration < maxIterations; iteration++) {
      const request: CompletionRequest = {
        messages,
        ...this.modelSettings(registered.definition),
        tools: toolSpecs.length > 0 ? toolSpecs : undefined,
        metadata: {
          intentId: intent.id,
          agentId: instance.id,
          purpose: 'reasoning',
        },
      };
      turnStarted = false;
      const response: ModelTurn = iteration === 0 && seeded
        ? seeded
        : streamToken
          ? await this.streamTurn(registered, intent, request, streamToken)
          : await this.callModel(registered, intent.id, () => this.modelRouter.complete(request));

      instance.metrics.tokensConsumed += response.usage.totalTokens;

      // If no tool calls, return the text response
      if (!response.toolCalls || response.toolCalls.length === 0) {
        return response.content;
      }

      // LLM wants to call tools — execute them
      // Add assistant message with tool calls (for conversation history)
      // providerData carries what the provider needs back with this turn (e.g. Claude's signed thinking)
      messages.push({
        role: 'assistant',
        content: response.content || '',
        toolCalls: response.toolCalls,
        ...(response.providerData && { providerData: response.providerData }),
      });

      for (const toolCall of response.toolCalls) {
        this.eventBus.publish({
          id: generateId('evt'),
          eventType: 'agent.tool_call',
          category: 'tool',
          severity: 'info',
          timestamp: now(),
          subjectId: instance.id,
          subjectType: 'agent_instance',
          actorId: instance.id,
          correlationId: intent.id,
          data: {
            toolName: toolCall.name,
            toolCallId: toolCall.id,
            arguments: toolCall.arguments,
          },
          metadata: {
            schemaVersion: '1.0.0',
            source: registered.definition.name,
            environment: this.environment,
          },
        });

        // Execute the tool. Only tools offered to the model may run.
        let toolResult: string;
        const step = { id: toolCall.id, name: availableTools.find(t => t.id === toolCall.name)?.name ?? toolCall.name, arguments: toolCall.arguments };
        const toolStarted = Date.now();
        let failed = false;
        onTool?.({ ...step, state: 'running' });
        try {
          if (!offered.has(toolCall.name)) {
            throw new Error(`Tool "${toolCall.name}" is not available.`);
          }
          const result = await this.pluginRegistry.executeTool(
            toolCall.name, toolCall.arguments, toolCaller(registered.definition, instance.id),
          );
          toolResult = typeof result === 'string' ? result : JSON.stringify(result);
          failed = Boolean((result as { error?: unknown } | null | undefined)?.error);
        } catch (error) {
          toolResult = `Error: ${(error as Error).message}`;
          failed = true;
        }
        onTool?.({ ...step, state: failed ? 'failed' : 'done', durationMs: Date.now() - toolStarted });

        // Add tool result to messages
        messages.push({
          role: 'tool',
          content: toolResult,
          toolCallId: toolCall.id,
        });
      }
    }

    // Out of steps: an answer from what it found so far, with no more tools
    try {
      const request: CompletionRequest = {
        messages: [...messages, { role: 'user', content: 'You are out of steps, so no more tools can run. Answer now with what you have found, and say what is left to do.' }],
        ...this.modelSettings(registered.definition),
        metadata: { intentId: intent.id, agentId: instance.id, purpose: 'reasoning' },
      };
      turnStarted = false;
      const last: ModelTurn = streamToken
        ? await this.streamTurn(registered, intent, request, streamToken)
        : await this.callModel(registered, intent.id, () => this.modelRouter.complete(request));
      instance.metrics.tokensConsumed += last.usage.totalTokens;
      if (last.content.trim()) return last.content;
    } catch (error) {
      // A budget that ran out is the answer to report, not "too many tools"
      if (error instanceof StreamInterruptedError || error instanceof BudgetExceededError) throw error;
    }
    return '[Max tool iterations reached. The agent called too many tools without producing a final answer.]';
  }
}
