/**
 * Agent definition types for file-based agent routing.
 */

import type { ModelMessage, ReasoningOptions, ResponseFormat, TokenUsage, ToolCall, ToolSpec } from '@kernova/types';

/** A model call from an agent's own loop (AgentContext.model) */
export interface AgentModelRequest {
  /** The whole conversation to answer: instructions (role `system`), earlier turns, and tool results */
  messages: ModelMessage[];
  /** Tools the model may ask for. They aren't run: run the ones in `toolCalls` yourself */
  tools?: ToolSpec[];
  /** A model named in kernova.config's `models`, or a model ID like `free:fast` (default: the agent's) */
  model?: string;
  temperature?: number;
  maxTokens?: number;
  reasoning?: ReasoningOptions;
  responseFormat?: ResponseFormat;
  /** Receives the text as it's written. Pass `ctx.emit` to stream it to the user */
  onText?: (text: string) => void;
}

/** What the model answered */
export interface AgentModelReply {
  content: string;
  /** The tools it asked for, when it did */
  toolCalls?: ToolCall[];
  /** Send this back with the turn (some models need it to carry on reasoning) */
  providerData?: Record<string, unknown>;
  usage: TokenUsage;
}

export interface AgentContext {
  /** The user's message or goal */
  input: string;
  /** Thread/conversation ID */
  threadId: string;
  /** User metadata */
  user?: { id: string; [key: string]: unknown };
  /** Earlier messages of the conversation, oldest first */
  history: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;
  /** What Kernova remembers about the user, ready to put in the instructions (empty when there's nothing) */
  memories: string;
  /** System messages sent to `/v1/chat/completions` (empty elsewhere): add them to your instructions to follow them */
  callerInstructions: string;
  /** The `context` sent with the request */
  data: Record<string, unknown>;
  /** The trigger that started this run, when a trigger did */
  trigger?: string;
  /** True when no person asked for this run (a trigger or schedule) */
  autonomous: boolean;
  /**
   * One model call, for an agent that runs its own loop: any provider or the free models, with
   * fallbacks and retries, counted in budgets and shown in Studio
   */
  model: (request: AgentModelRequest) => Promise<AgentModelReply>;
  /** Runs a registered tool, with its argument checks and approval */
  useTool: (name: string, params: Record<string, unknown>) => Promise<unknown>;
  /** Shows what the agent is doing ("Checking your calendar…") to whoever waits for the reply */
  status: (text: string) => void;
  /** Aborted when the person who asked is gone: they closed the page, or pressed stop */
  signal: AbortSignal;
  /** Memory recall helper */
  recall: (query: string, options?: { limit?: number }) => Promise<MemoryResult[]>;
  /** Memory store helper */
  remember: (content: string, tags?: string[]) => Promise<void>;
  /** Call another agent (basic delegation) */
  delegate: (agentName: string, input: string) => Promise<AgentResponse>;
  /**
   * Delegate a task to a specific team member.
   * Only available when running within a team context.
   * Respects delegation depth limits and team membership.
   */
  delegateTo: (agentName: string, goal: string, context?: Record<string, unknown>) => Promise<string>;
  /**
   * Shared workspace — read/write state visible to all team members.
   * Only available when running within a team context.
   */
  workspace: TeamWorkspace;
  /**
   * Ask a remote agent from another organization.
   * Uses the Kernova Agent Protocol (KAP) to communicate.
   * The remote agent must be defined with defineRemoteAgent().
   */
  askRemote: (agentName: string, input: string, options?: {
    capability?: string;
    params?: Record<string, unknown>;
    timeout?: number;
  }) => Promise<string>;
  /**
   * List of team members (available when in team context).
   * Useful for knowing who to delegate to.
   */
  teamMembers?: Array<{ agent: string; role: string; description?: string; specialization?: string[] }>;
  /** Send a piece of the reply as it's written. The text you return isn't sent again after it */
  emit: (chunk: string) => void;
  /** Log a message */
  log: (message: string) => void;
  /** Environment variables */
  env: Record<string, string | undefined>;
}

export interface TeamWorkspace {
  /** Get a value from the shared workspace */
  get: <T = unknown>(key: string) => T | undefined;
  /** Set a value in the shared workspace */
  set: (key: string, value: unknown) => void;
  /** Check if a key exists */
  has: (key: string) => boolean;
  /** Delete a key */
  delete: (key: string) => void;
  /** Get all workspace data */
  getAll: () => Record<string, unknown>;
  /** Merge data into an existing object key */
  merge: (key: string, data: Record<string, unknown>) => void;
  /** Append an item to an array key */
  append: (key: string, item: unknown) => void;
}

export interface AgentResponse {
  content: string;
  metadata?: Record<string, unknown>;
}

export interface MemoryResult {
  content: string;
  score: number;
  tags: string[];
  createdAt: Date;
}

export type AgentHandler = (context: AgentContext) => Promise<AgentResponse | string>;

export interface AgentDefinition {
  /** Agent display name */
  name: string;
  /** Human-readable description */
  description?: string;
  /** Model to use (defaults to project default) */
  model?: string;
  /** System instructions for the agent */
  instructions: string;
  /** Tools this agent can access (file paths or tool names) */
  tools?: string[];
  /** Memory configuration for this agent */
  memory?: {
    type: 'conversational' | 'persistent' | 'none';
    ttl?: string;
  };
  /** Middleware to run before/after this agent */
  middleware?: string[];
  /** Custom handler (overrides LLM-based execution) */
  handler?: AgentHandler;
  /** Max tokens for response */
  maxTokens?: number;
  /** Temperature for model */
  temperature?: number;
  /** Reasoning controls: `{ effort: 'low' | 'medium' | 'high' }`, or `{ budgetTokens }` for a thinking budget */
  reasoning?: ReasoningOptions;
  /** Answer as JSON: `{ type: 'json' }`, or `{ type: 'json_schema', schema }` to match a JSON Schema */
  responseFormat?: ResponseFormat;
  /** Prompt caching: mark the stable start of this agent's prompts as cacheable (Claude, Bedrock) */
  promptCache?: boolean;
  /** The longest one request may take in this agent, in ms (default 120000; 0: no limit) */
  timeoutMs?: number;
  /** Times a model call is tried again after a passing failure: rate limit, server error, timeout, network (default 1; 0: none) */
  retries?: number;
  /** Capabilities this agent has */
  capabilities?: string[];
  /**
   * Skills this agent can use: folder names under skills/, or npm package names.
   * A skill folder with a SKILL.md (the Agent Skills standard) adds only its name and description
   * to the instructions; the model loads the rest when a request needs it. A defineSkill()
   * module adds all of its instructions and knowledge up front.
   */
  skills?: string[];
  /** MCP servers this agent needs */
  mcp?: string[];
  /**
   * Schedule for autonomous execution. With catchUp, a time missed while the app was stopped
   * runs once at start (missed times are always logged and sent as `scheduler.job.missed`).
   */
  schedule?: string | { cron: string; goal: string; catchUp?: boolean }[];
  /** Proactive triggers */
  triggers?: Array<{
    event: string;
    goal: string;
    priority?: 'critical' | 'high' | 'medium' | 'low';
    cooldown?: number;
    /** Only fire for events whose data matches (see defineTrigger's filter) */
    filter?: Record<string, unknown>;
    /** For a cron event: run once at start for times missed while stopped */
    catchUp?: boolean;
  }>;
  /**
   * Free safety checks for this agent (overrides kernova.config's `safety`; false turns them off).
   * `true` checks what users send; options can also check answers and pick categories.
   */
  safety?: boolean | import('../server/safety.js').SafetyOptions;
  /** Budget limits for this agent */
  budget?: {
    maxTokens?: number;
    maxCostUsd?: number;
    maxRequestsPerMinute?: number;
  };
  /** Permissions (what this agent is allowed to do) */
  permissions?: string[];
  /** Channels this agent listens on */
  channels?: string[];
  /** Remote agents this agent can communicate with (cross-organization) */
  remoteAgents?: string[];
  /** Self-reflection for this agent: grade each answer and regenerate weak ones (overrides the project setting) */
  reflection?: {
    enabled: boolean;
    /** Score below which an answer is regenerated (default: 0.7) */
    threshold?: number;
    /** Maximum regenerations (default: 2) */
    maxAttempts?: number;
  };
  /** Agent loop config — enables iterative goal-oriented execution */
  loop?: {
    /** Enable loop mode (agent keeps working until goal is achieved) */
    enabled: boolean;
    /** Maximum iterations per goal (default: 10) */
    maxIterations?: number;
    /** Maximum total execution time in ms (default: 120000) */
    timeout?: number;
    /** Confidence threshold to consider goal complete (default: 0.8) */
    completionThreshold?: number;
    /** Stream intermediate steps to client (default: true) */
    streamSteps?: boolean;
    /** Allow delegation to other agents (default: true) */
    allowDelegation?: boolean;
  };
  /** Enable dynamic instructions — only sends relevant instruction sections per message (opt-in) */
  dynamicInstructions?: boolean;
}
