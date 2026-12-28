/**
 * @kernova/framework
 *
 * Full-stack AI agent framework.
 * Define agents and frontends in one project, deploy with one command.
 *
 * Usage:
 *   import { defineAgent, defineTool, defineMemory, defineConfig } from '@kernova/framework';
 */

// Core definition APIs
export { defineAgent } from './define-agent.js';
export { defineTool } from './define-tool.js';
export type { TypedToolDefinition } from './define-tool.js';
export { runTool } from './run-tool.js';
export type { RunToolOptions, RunToolResult } from './run-tool.js';
export { memoryToolStore } from './server/tool-store.js';
export { prepareArguments } from './server/tool-schema.js';
export { defineMemory } from './define-memory.js';
export { defineMemoryConfig } from './memory/index.js';
export { defineConfig } from './config/index.js';
export { defineMiddleware } from './define-middleware.js';
export { defineSkill } from './skills/define-skill.js';
export { defineMCP } from './mcp/define-mcp.js';
export { defineWorkflow } from './define-workflow.js';
export { defineTrigger } from './define-trigger.js';
export { defineChannel } from './define-channel.js';
export { defineTask } from './define-task.js';
export { definePlan } from './define-plan.js';
export { defineTeam } from './define-team.js';
export { defineRemoteAgent } from './define-remote-agent.js';
export { defineLoop } from './define-loop.js';
export type { AgentLoopConfig } from './define-loop.js';

// Types
export type { ModelMessage, ToolCall, ToolSpec } from '@kernova/types';

export type {
  AgentDefinition,
  AgentContext,
  AgentHandler,
  AgentModelReply,
  AgentModelRequest,
  AgentResponse,
  TeamWorkspace,
} from './types/agent.js';

export type {
  ToolDefinition,
  ToolContext,
  ToolParameter,
  ToolParameters,
  ToolParameterValue,
  ToolStore,
  InferToolParams,
} from './types/tool.js';

export type {
  MemoryDefinition,
  MemoryField,
  MemorySchema,
} from './types/memory.js';

export type {
  MemoryV2Config,
  MemoryV2EmbeddingConfig,
  ResolvedMemoryV2Config,
} from './memory/index.js';

export type {
  KernovaFrameworkConfig,
  ModelConfig,
  AuthConfig,
  AuthRequest,
  AuthUser,
  DeployConfig,
} from './types/config.js';

export type {
  MiddlewareDefinition,
  MiddlewareContext,
  MiddlewareNext,
} from './types/middleware.js';

export type {
  WorkflowDefinition,
  WorkflowStep,
  WorkflowStepContext,
} from './define-workflow.js';

export type {
  TriggerDefinition,
} from './define-trigger.js';

export type {
  ChannelDefinition,
  ChannelMessage,
  ChannelType,
} from './define-channel.js';

export type {
  TaskDefinition,
  TaskContext,
} from './define-task.js';

export type {
  PlanDefinition,
  PlanStep,
} from './define-plan.js';

export type {
  SkillDefinition,
  SkillManifest,
} from './skills/types.js';

export type {
  MCPServerConfig,
} from './mcp/types.js';

export type {
  TeamDefinition,
  TeamMemberDefinition,
  DelegationStrategy as TeamDelegationStrategy,
} from './define-team.js';

export type {
  RemoteAgentDefinition,
  RemoteAgentAuth,
} from './define-remote-agent.js';

export type {
  ExposeAgentConfig,
  ExposeAgentCapability,
  ExposeAgentAuth,
} from './expose-agent.js';

// Server modules
export { createWebSocketServer } from './server/websocket.js';
export type { WebSocketServerConfig, WSClient } from './server/websocket.js';
export { cronMatches, getNextCronTime, getCronIntervalMs } from './server/cron.js';
export { currentRequest } from './server/request-context.js';
export type { RequestContext } from './server/request-context.js';
