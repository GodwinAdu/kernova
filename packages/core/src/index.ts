/**
 * @kernova/core
 * 
 * The Kernova Intelligent Systems Runtime.
 * 
 * Usage:
 *   import { KernovaKernel } from '@kernova/core';
 *   
 *   const kernel = new KernovaKernel({ environment: 'development' });
 *   await kernel.start();
 *   
 *   const result = await kernel.submit({ goal: 'Summarize this document' });
 *   console.log(result);
 */

export { KernovaKernel, NexusKernel, modelFromEnv } from './kernel.js';
export type { KernelConfig, SubmitOptions } from './kernel.js';

export { EventBus } from './events/event-bus.js';
export type { EventBusConfig } from './events/event-bus.js';
export { EventStore } from './events/event-store.js';
export type { EventStoreConfig, EventQuery, EventStoreStats } from './events/event-store.js';
export { MemoryEngine } from './memory/memory-engine.js';
export type { MemoryEngineConfig } from './memory/memory-engine.js';
export { MemoryStore } from './memory/memory-store.js';
export type { MemoryStoreConfig } from './memory/memory-store.js';
export { findByWords, searchWords } from './memory/search-words.js';

export { createMemoryProvider, SqliteMemoryProvider, PostgresMemoryProvider, InMemoryProvider } from './memory/providers/index.js';
export { createConversationStore, PostgresConversationStore, SqliteConversationStore } from './memory/providers/index.js';
export type { MemoryProvider, MemoryProviderConfig, MemorySearchOptions, MemorySearchResult } from './memory/providers/index.js';
export type { MemoryEntry as ProviderMemoryEntry } from './memory/providers/types.js';
export type { ConversationStore, ConversationStoreConfig, Thread as ConversationThread, ChatMessage } from './memory/providers/index.js';

// Memory System v2 — Three-layer architecture with scoring, compaction, and pluggable adapters
export { KernovaMemoryEngine, createMemoryEngine } from './memory/v2/index.js';
export { InProcessWorkingMemory } from './memory/v2/index.js';
export { scoreResults, recencyScore, frequencyScore, normalizeWeights } from './memory/v2/index.js';
export { compact, needsCompaction, formatSummaryForPrompt } from './memory/v2/index.js';
export { PostgresMemoryAdapter, SqliteMemoryAdapter, InMemoryAdapter } from './memory/v2/adapters/index.js';
export { RedisMemoryAdapter, MongoDBMemoryAdapter, QdrantMemoryAdapter, TursoMemoryAdapter, SupabaseMemoryAdapter } from './memory/v2/adapters/index.js';
export { PineconeMemoryAdapter, WeaviateMemoryAdapter, DynamoDBMemoryAdapter, FirestoreMemoryAdapter } from './memory/v2/adapters/index.js';
export type { PostgresAdapterConfig, SqliteAdapterConfig, InMemoryAdapterConfig } from './memory/v2/adapters/index.js';
export type { RedisAdapterConfig, MongoDBAdapterConfig, QdrantAdapterConfig, TursoAdapterConfig, SupabaseAdapterConfig } from './memory/v2/adapters/index.js';
export type { PineconeAdapterConfig, WeaviateAdapterConfig, DynamoDBAdapterConfig, FirestoreAdapterConfig } from './memory/v2/adapters/index.js';
export type {
  MemoryAdapter, MemoryEntry as MemoryEntryV2, MemoryQuery, MemoryResult,
  MemoryLayer, MemoryFilter, MemoryEngineConfig as MemoryEngineConfigV2,
  ScoringConfig, WorkingMemory, MemoryHooks, CompactionConfig, ConversationSummary,
} from './memory/v2/index.js';
export { DEFAULT_SCORING, DEFAULT_COMPACTION } from './memory/v2/index.js';

export { AgentRegistry } from './agents/agent-registry.js';
export type { AgentExecutor, AgentTools, ModelTurn, ModelTurnRequest, ToolStep } from './agents/agent-registry.js';
export { AgentCoordinator } from './agents/coordinator.js';
export type { DelegationResult, CoordinatorConfig } from './agents/coordinator.js';
export { AgentTimeoutError, DEFAULT_AGENT_TIMEOUT_MS, StreamInterruptedError } from './agents/agent-limits.js';

// Agent Loop — Goal-oriented iterative execution (Think → Act → Evaluate → Repeat)
export { executeLoop } from './agent-loop/index.js';
export type { LoopExecutorDeps } from './agent-loop/index.js';
export type { LoopConfig, LoopResult, LoopStep, LoopContext, LoopStatus } from './agent-loop/index.js';
export { DEFAULT_LOOP_CONFIG } from './agent-loop/index.js';

export { ContextEngine } from './context/context-engine.js';

export { ModelRouter } from './models/model-router.js';
export type { ModelRouterConfig, EmbeddingConfig, FreeReport } from './models/model-router.js';
export { CooldownTracker, ModelFailoverError, classifyModelError, describeExhaustion } from './models/failover.js';
export type { ModelTarget, FailureKind, ModelFailure, FailoverAttempt } from './models/failover.js';
export {
  FREE_PROVIDER, FREE_PROFILES, FREE_MODELS, FREE_PROVIDERS,
  freeChain, freeTargets, fits as fitsFreeModel, needsOf, parseFreeProfile, NoFreeModelError,
} from './models/free-catalog.js';
export {
  FreeModelList, FreeListError, openFreeList, signFreeList,
  FREE_LIST_KEYS, FREE_LIST_URL, FREE_LIST_FORMAT, BUILT_IN_ISSUED_AT,
} from './models/free-list.js';
export type { SignedFreeList, FreeListPayload, OpenedFreeList, FreeModelListOptions, FreeListInfo, FreeListSource } from './models/free-list.js';
export type { FreeModel, FreeLimits, FreeProfile, FreeReset, FreeNeeds, FreeChainOptions, FreeProviderInfo } from './models/free-catalog.js';
export { KeyPoolProvider } from './models/key-pool.js';
export { rescueToolCalls, BrokenToolCallError } from './models/tool-call-rescue.js';
export { FreeScorer, PROFILE_WEIGHTS, headroomFactor } from './models/free-scoring.js';
export type { ScoreWeights, ScoreParts, ScoreOptions, FreeScorerOptions } from './models/free-scoring.js';
export type { RescueResult } from './models/tool-call-rescue.js';
export { FreeUsageTracker, InMemoryFreeUsageStore, SqliteFreeUsageStore, parseRateLimitHeaders } from './models/free-usage.js';
export { InMemoryEmbeddingChoiceStore, SqliteEmbeddingChoiceStore } from './models/embedding-choice.js';
export { ResponseCache, CACHE_MAX_TEMPERATURE, isCacheable } from './models/response-cache.js';
export type { ResponseCacheOptions, ResponseCacheStats } from './models/response-cache.js';
export type { EmbeddingChoice, EmbeddingChoiceStore } from './models/embedding-choice.js';
export type { FreeUsageStore, FreeLimitReached, LearnedLimits, UsageCount, FreeUsageTrackerOptions } from './models/free-usage.js';
export type { ModelProvider, MediaFeature, TranscriptionRequest, Transcription, SpeechRequest, SpeechAudio, ImageRequest, GeneratedImage } from './models/provider.js';
export { CloudflareAIProvider, CLOUDFLARE_TRANSCRIPTION_MODEL, CLOUDFLARE_IMAGE_MODEL } from './models/cloudflare-provider.js';
export type { CloudflareAIConfig } from './models/cloudflare-provider.js';
export { OpenAIProvider } from './models/openai-provider.js';
export type { OpenAIConfig } from './models/openai-provider.js';
export { AnthropicProvider } from './models/anthropic-provider.js';
export type { AnthropicConfig } from './models/anthropic-provider.js';
export { GeminiProvider } from './models/gemini-provider.js';
export type { GeminiConfig } from './models/gemini-provider.js';
export { OllamaProvider } from './models/ollama-provider.js';
export type { OllamaConfig } from './models/ollama-provider.js';
export { OpenAICompatibleProvider } from './models/openai-compatible-provider.js';
export type { OpenAICompatibleConfig, ReasoningFormat } from './models/openai-compatible-provider.js';
export { AzureOpenAIProvider } from './models/azure-provider.js';
export type { AzureOpenAIConfig } from './models/azure-provider.js';
export { BedrockProvider } from './models/bedrock-provider.js';
export type { BedrockConfig } from './models/bedrock-provider.js';
export { VertexAIProvider } from './models/vertex-provider.js';
export type { VertexAIConfig } from './models/vertex-provider.js';
export { GoogleAuth } from './models/google-auth.js';
export type { GoogleAuthConfig, GoogleCredentials } from './models/google-auth.js';
export { AwsCredentialChain } from './models/aws-credentials.js';
export type { AwsCredentialsConfig } from './models/aws-credentials.js';
export { signRequest as signAwsRequest } from './models/aws-sigv4.js';
export type { AwsCredentials } from './models/aws-sigv4.js';
export {
  createProvider,
  detectAvailableProviders,
  getEnvKeyForProvider,
  listPresets,
} from './models/presets.js';
export type { ProviderPreset } from './models/presets.js';
export {
  createProviderFromConfig,
  createProvidersFromConfig,
  detectProvidersFromCatalog,
  PROVIDER_CATALOG,
  PROVIDER_ALIASES,
  resolveProviderAlias,
} from './models/adapter-registry.js';

export { defineAgent, withSkillCatalog } from './define-agent.js';
export type { AgentSpec, DefinedAgent } from './define-agent.js';

export { DaemonRunner } from './daemon/index.js';
export type { DaemonConfig } from './daemon/index.js';

export { DevServer } from './dev/dev-server.js';
export type { DevServerConfig } from './dev/dev-server.js';
export { FileWatcher } from './dev/file-watcher.js';
export { AgentLoader } from './dev/agent-loader.js';
export type { AgentLoadResult } from './dev/agent-loader.js';
export { StudioServer } from './studio/studio-server.js';
export type { StudioServerConfig } from './studio/studio-server.js';

export { PluginRegistry } from './plugins/plugin-registry.js';
export type {
  KernovaPlugin,
  NexusPlugin, // deprecated alias of KernovaPlugin
  ToolDefinition,
  ToolCaller,
  MiddlewareHook,
  MiddlewareContext,
  PluginContext,
  PluginType,
} from './plugins/plugin-registry.js';

export { WorkflowEngine } from './workflows/workflow-engine.js';
export type { WorkflowEngineConfig, ApprovalHandler } from './workflows/workflow-engine.js';
export { InMemoryWorkflowRunStore, SqliteWorkflowRunStore } from './workflows/workflow-store.js';
export type { WorkflowRunStore } from './workflows/workflow-store.js';

export { AgentPlanner } from './planning/index.js';
export type { AgentPlannerConfig } from './planning/index.js';
export type { StepExecutor } from './planning/agent-planner.js';

export { SelfReflection, clampConfidence, resolveReflectionConfig } from './reflection/index.js';
export type { SelfReflectionConfig, ReflectionToggleConfig } from './reflection/index.js';

export { ConversationManager } from './conversation/index.js';
export type { ConversationManagerConfig } from './conversation/index.js';

export { RAGPipeline } from './rag/index.js';
export type { RAGPipelineConfig } from './rag/index.js';

export { AgentTestRunner } from './testing/index.js';
export { MockModelProvider } from './testing/index.js';
export { ConversationSimulator } from './testing/index.js';
export type { AgentTestRunnerConfig } from './testing/index.js';

export { ModelFallbackManager } from './fallback/index.js';
export type { ModelFallbackManagerConfig } from './fallback/index.js';

export { SubAgentManager } from './subagents/index.js';
export type { SubAgentManagerOptions } from './subagents/index.js';

export { TeamRegistry, TeamExecutor, MessageBus, SharedWorkspace } from './teams/index.js';
export type {
  TeamConfig,
  TeamMember,
  DelegationStrategy,
  TeamTask,
  AgentMessage,
  TeamExecuteOptions,
  TeamExecutionTrace,
  TeamProgressEvent,
  WorkspaceEntry,
  AgentExecutor as TeamAgentExecutor,
  AgentExecutionContext as TeamAgentContext,
  AgentExecutionResult as TeamAgentResult,
  TeamExecutorOptions,
  MessageBusOptions,
  SharedWorkspaceOptions,
  WorkspaceChangeEvent,
} from './teams/index.js';

export { RemoteAgentClient, AgentProtocolServer, AgentRegistry as KAPRegistry } from './agent-protocol/index.js';
export type {
  RemoteAgentClientOptions,
  AgentServerConfig,
  AgentRegistryConfig as KAPRegistryConfig,
  AgentCard,
  AgentAuthConfig,
  AgentCapability,
  AgentRequest,
  AgentResponse,
  AgentRegistryEntry,
  RemoteAgentConnection,
  RemoteAgentCredentials,
  DiscoveryOptions,
} from './agent-protocol/index.js';

export { TrajectoryRecorder } from './trajectory/index.js';
export type { TrajectoryRecorderConfig } from './trajectory/index.js';

export { WebhookRouter } from './webhooks/index.js';
export type { WebhookRouterConfig } from './webhooks/index.js';

export { ToolAvailabilityEngine, ToolPolicyEngine } from './tool-availability/index.js';

export { ContextEngineManager } from './context/context-engine-manager.js';
export { DefaultContextEngine } from './context/default-context-engine.js';
export type {
  ContextEnginePlugin,
  ContextEngineInfo,
  ContextMessage,
  AssembleParams,
  AssembleResult,
  CompactParams,
  CompactResult,
  IngestResult,
  BootstrapResult,
  MaintenanceResult,
} from './context/context-engine-plugin.js';

export { MCPBridge } from './mcp/index.js';
export type { MCPBridgeConfig } from './mcp/index.js';

export { RateLimiter } from './rate-limiter/index.js';
export type { RateLimiterConfig, RateLimitRule } from './rate-limiter/index.js';

export { AuthProfileManager } from './auth-profiles/index.js';
export type { AuthProfile, AuthProfileManagerConfig, KeyResult } from './auth-profiles/index.js';

export { SandboxManager } from './sandbox/index.js';
export type { SandboxConfig, SandboxPolicy } from './sandbox/index.js';

export { ConfigManager } from './config-manager/index.js';
export type { ConfigManagerOptions } from './config-manager/index.js';
export {
  parseAgentConfigFile,
  parseAgentConfigString,
  serializeAgentConfigToYaml,
  serializeAgentConfigToJson,
  validateAgentConfig,
  mergeAgentConfigs,
  loadAgentConfigWithExtends,
  discoverAgentConfigFiles,
  isAgentConfigFile,
  watchAgentConfigFiles,
  AgentConfigError,
} from './config-manager/index.js';
export type { AgentConfigLoadResult, AgentConfigLoaderOptions } from './config-manager/index.js';

export {
  ConnectorRegistry,
  WebhookChannelAdapter,
  WebSocketChannelAdapter,
  SlackAdapter,
  DiscordAdapter,
  WhatsAppAdapter,
  TelegramAdapter,
  EmailAdapter,
  TeamsAdapter,
  SmsAdapter,
  SignalAdapter,
  MatrixAdapter,
  IrcAdapter,
  VoiceAdapter,
  PushAdapter,
  RssAdapter,
} from './channels/index.js';
export type {
  ConnectorRegistryConfig,
  ChannelAdapter,
  MessageHandler,
  StateChangeHandler,
  WebhookAdapterConfig,
  WebSocketAdapterConfig,
} from './channels/index.js';

export { Scheduler, SchedulerStore, isValidCron, getNextCronDate } from './scheduler/index.js';
export type { SchedulerConfig, SchedulerStoreConfig } from './scheduler/index.js';
export { BackgroundLoopModule, LoopStore } from './background-loop/index.js';
export type { BackgroundLoopConfig, LoopStoreConfig } from './background-loop/index.js';
export { ApprovalManager } from './approval/index.js';
export type { ApprovalRequest, ApprovalStatus, ApprovalConfig } from './approval/index.js';
export { DurableExecutor, CheckpointStore } from './durability/index.js';
export type { Checkpoint, DurableTaskState, DurableOptions } from './durability/index.js';

export { BuiltInToolRegistry, DEFAULT_BUILT_IN_TOOLS, UNSAFE_BUILT_IN_TOOLS } from './built-in-tools/index.js';
export type { BuiltInToolConfig, HttpFetchOptions } from './built-in-tools/index.js';
export { SandboxViolationError } from './built-in-tools/sandbox-error.js';
export { createWebSearchTool, StubSearchProvider } from './built-in-tools/web-search.js';
export type { WebSearchProvider, SearchResult } from './built-in-tools/web-search.js';
export { FreeSearch, createFreeSearch, FREE_SEARCH_PROVIDERS } from './built-in-tools/free-search.js';
export type { FreeSearchOptions, FreeSearchProviderInfo } from './built-in-tools/free-search.js';
export { createWebReadTool, htmlToText } from './built-in-tools/web-read.js';

// Agent Skills (agentskills.io): SKILL.md folders, loaded on demand
export {
  SkillLibrary,
  parseSkillFile,
  skillNameProblem,
  SkillFileError,
  createSkillTools,
  skillsPlugin,
  SKILL_FILE,
  SKILL_TOOL_NAMES,
  SKILLS_PLUGIN_ID,
} from './skills/index.js';
export type {
  Skill,
  SkillProblem,
  OpenedSkill,
  SkillFileContent,
  SkillFrontmatter,
  ParsedSkillFile,
  SkillToolOptions,
  SkillScriptOptions,
} from './skills/index.js';

export { TaskQueue } from './task-queue/index.js';
export type { TaskQueueConfig, TaskHandler } from './task-queue/index.js';
export { QueueStore } from './task-queue/index.js';
export type { QueueStoreConfig } from './task-queue/index.js';

export { ProactiveTriggerEngine } from './triggers/index.js';
export type { TriggerEngineConfig } from './triggers/index.js';
export { TriggerStore } from './triggers/trigger-store.js';
export type { TriggerStoreConfig } from './triggers/trigger-store.js';

export { AgentGateway } from './gateway/index.js';
export type { GatewayConfig, GatewayAuthConfig } from './gateway/index.js';
export { StudioApi, studioEvent } from './gateway/index.js';
export type { StudioAgent, StudioAnswer, StudioHost, StudioMemory, StudioRequest, StudioUsage } from './gateway/index.js';
export { ModelApi, isModelApiPath, MODEL_API_PREFIX, MODEL_API_FORMATS } from './gateway/model-api/index.js';
export type { ModelApiOptions, ModelApiRequest, ModelApiAnswer, ModelApiFormat } from './gateway/model-api/index.js';

export { HotReloader } from './hot-reload/index.js';
export type { HotReloaderConfig } from './hot-reload/index.js';

export { PluginMarketplace } from './marketplace/index.js';
export type { MarketplaceConfig, PluginListing } from './marketplace/index.js';

export { SecurityAuditor } from './security-audit/index.js';
export type { AuditResult, AuditCheck, AuditSeverity } from './security-audit/index.js';

export { MetricsCollector } from './metrics/index.js';
export type { MetricsSnapshot, MetricEntry, MetricsConfig } from './metrics/index.js';

export { HealthMonitor } from './health/index.js';
export type { HealthStatus, HealthCheck, HealthMonitorConfig } from './health/index.js';

export { IdentityManager } from './identity/identity-manager.js';
export type { RegisteredIdentity, Organization, ActorType, IdentityManagerConfig } from './identity/identity-manager.js';
export { ApiKeyManager } from './identity/api-keys.js';
export type { ApiKey, CreateKeyOptions, ApiKeyValidation } from './identity/api-keys.js';
export { PermissionEngine } from './identity/permission-engine.js';
export type { PermissionCheck, PermissionResult, Role } from './identity/permission-engine.js';
export { SessionManager } from './identity/session-manager.js';
export type { Session, CreateSessionOptions } from './identity/session-manager.js';

export { BudgetManager, BudgetExceededError, InMemoryBudgetStore, SqliteBudgetStore, estimateCostUsd } from './governance/budget-manager.js';
export type { BudgetConfig, IdentityBudget, UsageRecord, BudgetCheckResult, BudgetReservation, BudgetStore, BudgetTotals, BudgetManagerOptions } from './governance/budget-manager.js';

export * from './utils.js';
export { ValidationError, QueueFullError, ConnectorError } from './errors.js';

// Free safety checks (moderation) over the services the app has keys for
export { FreeModeration, createFreeModeration, parseSafeguard, SAFETY_CATEGORIES } from './safety/free-moderation.js';
export type { SafetyCategory, ModerationResult, FreeModerationOptions } from './safety/free-moderation.js';
