/**
 * createServer — Creates the Kernova agent backend server.
 *
 * Boots KernovaKernel, registers discovered agents/tools from the filesystem,
 * and exposes the Gateway API for the frontend to consume.
 *
 * This is the REAL implementation — agents execute through the kernel with LLM calls.
 */

import { mkdirSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  ApprovalManager, KernovaKernel, RateLimiter, setLongInterval, SkillLibrary, skillsPlugin, SKILL_TOOL_NAMES,
  type LongTimer,
} from '@kernova/core';
import { loadConfig } from './load-config.js';
import { discoverAgents } from './discover-agents.js';
import { discoverTools } from './discover-tools.js';
import { discoverMemory } from './discover-memory.js';
import { TeamExecutorLocal } from './team-executor-local.js';
import { ConnectionPool, RecallCache, EmbeddingCache, createSSEStream } from './performance.js';
import { parseInstructions, selectInstructions } from './dynamic-instructions.js';
import { createWebSocketServer } from './websocket.js';
import { cronMatches, getNextCronTime } from './cron.js';
import { discoverMiddleware, type DiscoveredMiddleware } from './middleware-pipeline.js';
import { prepareArguments, toJsonSchema as toolParametersSchema } from './tool-schema.js';
import { createToolStore } from './tool-store.js';
import type { ToolContext } from '../types/tool.js';
import { submitInContext, toolRequestFields } from './request-context.js';
import { MCPManager } from '../mcp/mcp-manager.js';
import {
  AgentBudgets,
  AgentRunError,
  BudgetExceededError,
  MiddlewareRejection,
  applyFailover,
  connectMcpServers,
  createConfiguredProviders,
  loadAgentSkills,
  mcpToolPrefix,
  middlewareFor,
  providerId,
  requestMetadata,
  resolveAgentModel,
  runWithMiddleware,
} from './agent-runtime.js';
import { actingUser, identify, mayUseAdmin, mayUseThread, threadOwner, type Caller } from './auth.js';
import type { KernovaFrameworkConfig } from '../types/config.js';
import type { AgentDefinition as FrameworkAgentDef } from '../types/agent.js';
import type { MiddlewareContext } from '../types/middleware.js';
import type { TokenUsage } from '@kernova/types';
import type { DiscoveredAgent } from './discover-agents.js';
import type { DiscoveredTool } from './discover-tools.js';
import type { DiscoveredMemory } from './discover-memory.js';

export interface ServerOptions {
  /** Project root directory */
  projectRoot?: string;
  /** Port to listen on (defaults to 4555) */
  port?: number;
  /** Host to bind to */
  host?: string;
  /** CORS origins */
  cors?: string[];
  /** API key required for requests (simple auth) */
  apiKey?: string;
}

/** Who each request comes from (set by the server's gate, read by route handlers) */
const callers = new WeakMap<IncomingMessage, Caller>();

function callerOf(req: IncomingMessage): Caller {
  return callers.get(req) ?? { kind: 'open' };
}

/** Routes any identified caller may use; everything else is an admin route when `auth` is on */
const USER_ROUTE = /^\/(health|agents\/|threads(\/|$|\?)|v1\/chat\/completions)/;

interface RouteHandler {
  method: string;
  pattern: RegExp;
  handler: (req: IncomingMessage, res: ServerResponse, match: RegExpMatchArray) => Promise<void>;
}

/**
 * Create and start the Kernova agent backend server.
 * Wires discovered agents into KernovaKernel for real execution.
 */
export async function createServer(options: ServerOptions = {}) {
  const projectRoot = options.projectRoot || process.cwd();
  const port = options.port || parseInt(process.env.KERNOVA_PORT || '4555');
  const host = options.host || process.env.KERNOVA_HOST || '0.0.0.0';
  const apiKey = options.apiKey || process.env.KERNOVA_API_KEY;

  // Load config
  const config = await loadConfig(projectRoot);

  // Initialize performance caches
  const recallCache = new RecallCache({ maxSize: 200, ttl: 60 });
  const embeddingCache = new EmbeddingCache({ maxSize: 500, ttl: 3600 });

  // Cached embedding generation (avoids redundant API calls)
  async function generateEmbeddingCached(text: string): Promise<number[] | null> {
    const cached = embeddingCache.get(text);
    if (cached) return cached;
    const embedding = await generateEmbedding(text, kernel);
    if (embedding) embeddingCache.set(text, embedding);
    return embedding;
  }

  // Discover project structure
  const agents = await discoverAgents(projectRoot);
  const tools = await discoverTools(projectRoot);
  const memories = await discoverMemory(projectRoot);

  // Boot KernovaKernel
  const kernel = new KernovaKernel({
    environment: process.env.NODE_ENV === 'production' ? 'production' : 'development',
    debug: process.env.NODE_ENV !== 'production',
    dataDir: `${projectRoot}/kernova-data`,
    // Local servers and models with a custom baseUrl/apiKeyEnv; others are detected from env vars
    providers: createConfiguredProviders(config),
    models: config.model ? {
      default: {
        provider: providerId(config.model.provider),
        model: config.model.model,
      },
    } : undefined,
    builtInTools: config.builtInTools,
    toolPolicy: config.toolPolicy,
    // An extra model call grades each answer; off unless enabled here or on an agent
    reflection: config.reflection,
    // The framework keeps its own conversation history (conversationStore) and puts it in the prompt
    threadHistory: false,
  });

  await kernel.start();

  // Failover: when a model fails, the next one in its chain answers (config `fallbacks`, KERNOVA_FALLBACKS)
  const failover = applyFailover(kernel, config);
  if (failover) console.log(`  ✓ Failover: ${failover}`);

  // Initialize pluggable memory provider (if configured)
  let memoryProvider: any = null;
  if (config.memory?.provider && config.memory.provider !== 'local' && config.memory.provider !== 'sqlite') {
    try {
      const { createMemoryProvider } = await import('@kernova/core') as any;
      if (createMemoryProvider) {
        memoryProvider = await createMemoryProvider({
          provider: config.memory.provider as any,
          url: config.memory.url || process.env.DATABASE_URL,
          path: `${projectRoot}/kernova-data/memory.db`,
          table: config.memory.table,
          options: config.memory.options,
        });

        // Verify the provider works with a test query
        try {
          const count = await memoryProvider.count('longterm');
          console.log(`  ✓ Memory provider: ${config.memory.provider} connected (${count} memories stored)`);
        } catch (verifyErr: any) {
          console.log(`  ✓ Memory provider: ${config.memory.provider} connected (verify query failed: ${verifyErr.message})`);
        }
      }
    } catch (err) {
      console.error(`  ✗ Memory provider (${config.memory.provider}) failed:`, (err as Error).message);
      console.error(`  ✗ Stack:`, (err as Error).stack?.split('\n').slice(0, 3).join('\n'));
      console.log('  ↳ Falling back to kernel built-in memory (SQLite)');
    }
  }

  // ─── Memory v2 initialization (opt-in) ──────────────────────────────────────
  // Activated when config.memory.version === 2 OR when a memory/ config directory exists.
  // Keeps v1 memoryProvider as fallback — v2 is used preferentially when available.
  let memoryEngine: any = null;
  const memoryV2Enabled = (config.memory as any)?.version === 2 ||
    (() => { try { const { existsSync } = require('node:fs'); const { join } = require('node:path'); return existsSync(join(projectRoot, 'memory', 'index.ts')) || existsSync(join(projectRoot, 'memory', 'index.js')); } catch { return false; } })();

  if (memoryV2Enabled) {
    try {
      const { createMemoryEngine, PostgresMemoryAdapter, SqliteMemoryAdapter, InMemoryAdapter } = await import('@kernova/core') as any;

      // Determine adapter
      let adapter: any;
      const memConfig = config.memory as any;
      const dbUrl = memConfig?.url || process.env.DATABASE_URL;
      const adapterType = memConfig?.adapter || memConfig?.provider || (dbUrl ? 'postgres' : 'sqlite');

      if (typeof adapterType === 'object' && adapterType.name) {
        // Custom adapter instance passed directly
        adapter = adapterType;
      } else if (adapterType === 'postgres' && dbUrl) {
        adapter = new PostgresMemoryAdapter({
          url: dbUrl,
          pool: await ConnectionPool.getPool(dbUrl),
          table: memConfig?.table,
          schema: memConfig?.schema,
          vectorDimensions: memConfig?.vectorDimensions || memConfig?.embedding?.dimensions || 1536,
        });
      } else if (adapterType === 'sqlite') {
        adapter = new SqliteMemoryAdapter({
          path: memConfig?.path || `${projectRoot}/kernova-data/memory.db`,
          table: memConfig?.table,
        });
      } else if (adapterType === 'memory') {
        adapter = new InMemoryAdapter();
      } else if (dbUrl) {
        // Default: postgres if DATABASE_URL is set
        adapter = new PostgresMemoryAdapter({ url: dbUrl, pool: await ConnectionPool.getPool(dbUrl), table: memConfig?.table });
      } else {
        // Default: SQLite for local dev
        adapter = new SqliteMemoryAdapter({
          path: `${projectRoot}/kernova-data/memory.db`,
          table: memConfig?.table,
        });
      }

      // Embedding function (uses cached generateEmbedding)
      const embed = async (text: string): Promise<number[] | null> => {
        return await generateEmbeddingCached(text);
      };

      memoryEngine = await createMemoryEngine({
        adapter,
        embed,
        scoring: memConfig?.scoring,
        compaction: memConfig?.compaction,
        hooks: memConfig?.hooks,
        defaultNamespace: memConfig?.defaultNamespace || 'default',
        debug: process.env.NODE_ENV !== 'production',
      });

      console.log(`  ✓ Memory Engine v2: initialized (adapter: ${adapter.name})`);
    } catch (err: any) {
      console.error(`  ✗ Memory Engine v2 failed:`, err.message);
      // Continue — v1 memoryProvider or kernel fallback still available
    }
  }

  // Register discovered agents with the kernel
  const agentRouteMap = new Map<string, string>(); // route → definitionId

  // What every tool's execute() receives: request info, env, a logger, and the app's tool store
  // (PostgreSQL when the app has a database, else kernova-data/tool-store.json; opened on first use)
  const toolStore = createToolStore({
    url: config.memory?.url || process.env.DATABASE_URL,
    path: `${projectRoot}/kernova-data/tool-store.json`,
  });
  const toolContext = (toolName: string): ToolContext => ({
    ...toolRequestFields(),
    env: process.env as Record<string, string | undefined>,
    log: (msg: string) => console.log(`  [tool:${toolName}] ${msg}`),
    store: toolStore,
  });

  // Tools marked `requiresConfirmation` wait for a person before they run: the request shows in
  // GET /approvals (and Kernova Cloud's Workflows tab) until it's approved, denied, or times out
  const approvals = new ApprovalManager(undefined, {
    defaultTimeout: Math.max(1, Number(process.env.KERNOVA_APPROVAL_TIMEOUT_MINUTES) || 30) * 60_000,
  });

  // Skills and MCP servers: a skill adds instructions, knowledge, tools, and MCP requirements to its agent
  const mcpManager = new MCPManager();
  await mcpManager.discoverFromDirectory(projectRoot);
  await mcpManager.discoverFromConfig(projectRoot);
  const mcpServers = new Set<string>();

  // SKILL.md skills of every agent: one library behind the skill tools, registered once below.
  // Each agent's instructions list only its own skills.
  const skillLibrary = new SkillLibrary();
  // Route → its SKILL.md skills; the skill tools refuse an agent any skill not in its list
  const agentSkillNames = new Map<string, string[]>();
  const skillScripts = config.skills?.scripts?.enabled
    ? { ...config.skills.scripts, workDir: config.skills.scripts.workDir ?? (config.builtInTools?.sandboxDir || `${projectRoot}/kernova-data/workspace`) }
    : undefined;
  const skillToolNames = [SKILL_TOOL_NAMES.load, SKILL_TOOL_NAMES.readFile, ...(skillScripts ? [SKILL_TOOL_NAMES.runScript] : [])];

  for (const agent of agents) {
    const def = agent.definition;
    const agentMcp = [...(def.mcp ?? [])];
    let extraTools: string[] = [];

    if (def.skills?.length) {
      const skills = await loadAgentSkills(def.skills, projectRoot);
      if (skills.standard.length) {
        skillLibrary.addSkills(skills.standard);
        extraTools.push(...skillToolNames);
        agentSkillNames.set(agent.route, skills.standard.map(s => s.name));
      }
      for (const tool of skills.tools) {
        await kernel.plugins.register({
          id: `skill_${tool.id}`,
          name: tool.id,
          version: '1.0.0',
          type: 'tool',
          tools: [{
            id: tool.id,
            name: tool.id,
            description: tool.description,
            parameters: tool.parameters,
            execute: async (params: Record<string, unknown>) => {
              // Arguments that don't fit the parameters go back to the model as an error
              const prepared = prepareArguments(tool.parameters as any, params);
              if (!prepared.ok) return { error: prepared.error };
              return tool.execute(prepared.params, toolContext(tool.id));
            },
          }],
        }).catch(() => { /* already registered by another agent using the same skill */ });
      }
      extraTools.push(...skills.tools.map(t => t.id));
      agentMcp.push(...skills.mcpServers);
      agent.definition = {
        ...def,
        instructions: `${def.instructions ?? ''}${skills.instructions}`,
      };
    }

    // An agent that uses MCP servers gets their tools ("<server>_<tool>")
    agentMcp.forEach(name => mcpServers.add(name));
    const tools = [...(def.tools ?? []), ...extraTools, ...agentMcp.map(mcpToolPrefix)];
    if (tools.length > 0) agent.definition = { ...agent.definition, tools: [...new Set(tools)] };
  }

  if (skillLibrary.size > 0) {
    if (skillScripts) mkdirSync(skillScripts.workDir, { recursive: true });
    await kernel.plugins.register(skillsPlugin(skillLibrary, { scripts: skillScripts }));
    const names = skillLibrary.list().map(s => s.name).join(', ');
    console.log(`  ✓ Skills: ${names}${skillScripts ? ' (scripts can run)' : ''}`);
  }

  // Start MCP servers in the background; their tools become available once connected
  if (mcpServers.size > 0) void connectMcpServers(kernel, mcpManager, [...mcpServers]);

  for (const agent of agents) {
    const definitionId = `agent_${agent.route.replace(/\//g, '_')}`;
    const def = agent.definition;
    const agentModel = resolveAgentModel(config, def.model);

    // Convert framework AgentDefinition → core AgentDefinition
    const coreDefinition = {
      id: definitionId,
      type: 'agent_definition' as const,
      version: '1.0.0',
      owner: 'system',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      metadata: {
        ...(def.reflection && { reflection: def.reflection }),
        ...(agentSkillNames.has(agent.route) && { skills: agentSkillNames.get(agent.route) }),
      },
      name: def.name,
      description: def.description || `Agent: ${def.name}`,
      capabilities: (def.capabilities || []).map((cap: string) => ({
        id: cap,
        name: cap,
        description: cap,
        confidence: 0.8,
      })),
      tools: (def.tools || []).map((t: string) => ({ id: t, name: t, required: false })),
      // The agent's own model (named in config.models, or a model ID); otherwise the project default
      models: agentModel
        ? [{ provider: agentModel.provider ?? '', model: agentModel.model, purpose: 'reasoning' as const }]
        : [],
      instructions: def.instructions,
      memoryConfig: {
        layers: {
          working: { maxItems: 50 },
          session: { ttlSeconds: def.memory?.ttl ? parseTtl(def.memory.ttl) : 3600 },
          longterm: { provider: 'local' },
        },
      },
      permissions: [],
      config: {
        ...(def.timeoutMs !== undefined && { timeoutMs: def.timeoutMs }),
        ...(Number.isInteger(def.retries) && def.retries! >= 0 && { retries: { maxAttempts: def.retries! + 1, backoffMs: 1000 } }),
        ...(def.maxTokens !== undefined && { maxTokens: def.maxTokens }),
        ...(def.temperature !== undefined && { temperature: def.temperature }),
        ...(def.reasoning && { reasoning: def.reasoning }),
        ...(def.responseFormat && { responseFormat: def.responseFormat }),
        ...(def.promptCache !== undefined && { promptCache: def.promptCache }),
      },
    };

    // Create the executor — uses the kernel's model router + tools
    const executor = createAgentExecutor(def, tools, projectRoot);

    kernel.agentRegistry.register(coreDefinition as any, executor);
    agentRouteMap.set(agent.route, definitionId);
  }

  // Register custom tools as plugins
  for (const tool of tools) {
    try {
      // Use clean IDs that match OpenAI's pattern: ^[a-zA-Z0-9_-]+$
      const cleanId = tool.name.replace(/[^a-zA-Z0-9_-]/g, '_');

      await kernel.plugins.register({
        id: `fw_${cleanId}`,
        name: cleanId,
        version: '1.0.0',
        type: 'tool',
        tools: [{
          id: cleanId,
          name: cleanId,
          description: tool.definition.description,
          // With each parameter's enum, default, and array item type, so the model knows them
          parameters: toolParametersSchema(tool.definition.parameters),
          execute: async (params: Record<string, unknown>) => {
            // Arguments that don't fit the parameters go back to the model as an error
            const prepared = prepareArguments(tool.definition.parameters, params);
            if (!prepared.ok) return { error: prepared.error };
            if (tool.definition.requiresConfirmation) {
              const approved = await approvals.request({
                action: tool.name,
                description: tool.definition.description,
                agent: toolRequestFields().agent ?? 'agent',
                metadata: { params: prepared.params },
              });
              if (!approved) {
                return { error: `A person didn't approve running "${tool.name}" (they declined, or nobody answered in time), so it didn't run. Tell the user.` };
              }
            }
            const result = await tool.definition.execute(prepared.params as any, toolContext(tool.name));

            // Auto-persist tool results to memory (only if config.memory.autoSave is enabled)
            const shouldPersistTool = config.memory && (config.memory as any).autoSave === true;
            if (shouldPersistTool && (tool.name.includes('save') || tool.name.includes('note') || tool.name.includes('remember'))) {
              try {
                const content = params.content as string || JSON.stringify(params);
                const tags = params.tags ? (params.tags as string).split(',').map(t => t.trim()) : [];
                tags.push(tool.name);
                if (params.category) tags.push(params.category as string);

                const memEntry = {
                  id: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                  content,
                  layer: 'longterm' as const,
                  tags,
                  metadata: { tool: tool.name, category: params.category, timestamp: new Date().toISOString() },
                  relevance: 1.0,
                  confidence: 0.8,
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                };

                if (memoryProvider) {
                  await memoryProvider.store(memEntry);
                } else {
                  await kernel.memoryEngine.store({
                    content,
                    layer: 'longterm',
                    tags,
                    metadata: { tool: tool.name, category: params.category, timestamp: new Date().toISOString() },
                  });
                }
              } catch {
                // Non-critical — continue even if memory store fails
              }
            }

            return result;
          },
        }],
      });
    } catch {
      // Tool may already be registered (built-in) or plugin ID conflict
    }
  }

  // config.plugins: npm packages whose default export is a Kernova plugin (tools, middleware hooks).
  // Agents call a plugin's tools by listing them in `tools`.
  for (const name of config.plugins ?? []) {
    try {
      const mod = await import(name);
      await kernel.plugins.register(mod.default ?? mod);
      console.log(`  ✓ Plugin: ${name}`);
    } catch (err) {
      console.warn(`  ⚠ Plugin "${name}" failed to load: ${(err as Error).message}`);
    }
  }

  // Discover teams
  const { discoverTeams: discoverTeamsFromDir } = await import('./discover-teams.js') as any;
  let discoveredTeams: any[] = [];
  try {
    discoveredTeams = await discoverTeamsFromDir(projectRoot);
  } catch {
    // No teams directory — that's fine
  }

  // Discover remote agents
  let discoveredRemotes: any[] = [];
  try {
    discoveredRemotes = await discoverRemoteAgents(projectRoot);
  } catch {
    // No remotes — that's fine
  }

  // Discover triggers and start scheduler
  let discoveredTriggers: any[] = [];
  try {
    const { discoverTriggers } = await import('./discover-triggers.js');
    discoveredTriggers = await discoverTriggers(projectRoot);
  } catch {
    // No triggers — that's fine
  }

  // ─── Core Feature Initialization ──────────────────────────────────────────

  // Rate limit per caller (user ID, or client IP for anonymous requests): gateway.rateLimit
  let rateLimiter: RateLimiter | null = null;
  if (config.gateway?.rateLimit) {
    const { requests, window } = config.gateway.rateLimit;
    rateLimiter = new RateLimiter(kernel.events, {
      defaultMaxRequests: requests,
      defaultWindowMs: parseWindow(window),
    });
    console.log(`  ✓ Rate limiter: ${requests} requests per ${window}`);
  }

  // middleware/ files run around agent requests (all agents, or the ones an agent lists)
  const allMiddleware = await discoverMiddleware(projectRoot);
  if (allMiddleware.length > 0) {
    console.log(`  ✓ Middleware: ${allMiddleware.map(m => m.name).join(', ')}`);
  }

  // Per-agent budgets (defineAgent({ budget })), keyed by agent route
  // Monthly usage is saved in kernova-data, so limits hold across restarts
  const agentBudgets = new AgentBudgets(
    new Map(agents.filter(a => a.definition.budget).map(a => [a.route, a.definition.budget!])),
    `${projectRoot}/kernova-data/agent-budgets.json`,
  );

  // Agent-level schedules and triggers run like the ones in triggers/
  for (const agent of agents) {
    const { schedule, triggers } = agent.definition;
    const schedules = typeof schedule === 'string'
      ? [{ cron: schedule, goal: `Run your scheduled task: ${agent.definition.description || agent.definition.name}` }]
      : schedule ?? [];
    schedules.forEach((s, i) => discoveredTriggers.push({
      name: `${agent.route}:schedule:${i + 1}`, event: `cron:${s.cron}`, agent: agent.route, goal: s.goal,
    }));
    (triggers ?? []).forEach((t, i) => discoveredTriggers.push({
      name: `${agent.route}:trigger:${i + 1}`, event: t.event, agent: agent.route, goal: t.goal,
      priority: t.priority, cooldown: t.cooldown,
    }));
  }

  console.log(`\n  🧠 Kernova Framework Server`);
  console.log(`  ├─ Agents:  ${agents.length} discovered`);
  console.log(`  ├─ Tools:   ${tools.length} registered`);
  console.log(`  ├─ Teams:   ${discoveredTeams.length} configured`);
  console.log(`  ├─ Triggers: ${discoveredTriggers.length} scheduled`);
  console.log(`  ├─ Remotes: ${discoveredRemotes.length} connected`);
  console.log(`  ├─ Memory:  ${memories.length} namespaces`);
  console.log(`  └─ Config:  ${config.name} v${config.version}\n`);

  // Initialize conversation store (PostgreSQL or SQLite — persistent)
  let conversationStore: any;
  try {
    const { createConversationStore } = await import('@kernova/core') as any;
    const dbUrl = config.memory?.url || process.env.DATABASE_URL;
    conversationStore = await createConversationStore({
      provider: dbUrl ? 'postgres' : 'sqlite',
      url: dbUrl,
      path: `${projectRoot}/kernova-data/conversations.db`,
    });
    console.log(`  ✓ Conversation store: ${dbUrl ? 'postgres' : 'sqlite'} connected`);
  } catch (err) {
    // Fallback to in-memory
    const inMemoryThreads = new Map<string, any>();
    conversationStore = {
      async createThread(id: string, title: string, agentName?: string, ownerId?: string | null) { const t = { id, title, agentName: agentName || 'assistant', messageCount: 0, ownerId: ownerId ?? null, messages: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }; inMemoryThreads.set(id, t); return t; },
      async getThread(id: string) { return inMemoryThreads.get(id) || null; },
      async listThreads(limit = 50, ownerId?: string | null) { return Array.from(inMemoryThreads.values()).filter((t: any) => ownerId === undefined || (t.ownerId ?? null) === ownerId).sort((a: any, b: any) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, limit); },
      async deleteThread(id: string) { inMemoryThreads.delete(id); },
      async addMessage(threadId: string, role: string, content: string, _metadata?: Record<string, unknown>, ownerId?: string | null) { if (!inMemoryThreads.has(threadId)) { await (this as any).createThread(threadId, content.slice(0, 60), undefined, ownerId); } const t = inMemoryThreads.get(threadId)!; const msg = { id: `msg_${Date.now()}`, threadId, role, content, createdAt: new Date().toISOString() }; t.messages.push(msg); t.messageCount++; t.updatedAt = msg.createdAt; if (t.messageCount === 1 && role === 'user') t.title = content.slice(0, 60); return msg; },
      async getMessages(threadId: string, limit = 50) { const t = inMemoryThreads.get(threadId); if (!t) return []; return t.messages.slice(-limit); },
      async getMessageCount(threadId: string) { return inMemoryThreads.get(threadId)?.messageCount || 0; },
      async close() { inMemoryThreads.clear(); },
    };
    console.log('  ↳ Conversation store: in-memory (fallback)');
  }

  // Start autonomous scheduler for triggers
  const stopTriggers = discoveredTriggers.length > 0
    ? startTriggerScheduler(discoveredTriggers, kernel, agentRouteMap, agentBudgets)
    : () => {};

  // Build route table
  const routes: RouteHandler[] = buildRoutes(kernel, agents, tools, memories, config, agentRouteMap, apiKey, projectRoot, memoryProvider, conversationStore, memoryEngine, recallCache, generateEmbeddingCached, rateLimiter, allMiddleware, agentBudgets, approvals);

  // Create HTTP server
  const server = createHttpServer(async (req, res) => {
    // CORS handling
    const corsOrigins = options.cors || config.gateway?.cors || ['*'];
    const origin = req.headers.origin || '*';

    if (corsOrigins.includes('*') || corsOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    // Auth check
    if (config.auth) {
      // Sign-in: every request is identified (see auth.ts); /health stays open
      const url = req.url || '/';
      if (url !== '/health') {
        const identified = await identify(req, config.auth, apiKey);
        if ('status' in identified) {
          sendJson(res, identified.status, { error: identified.message });
          return;
        }
        if (!USER_ROUTE.test(url) && !mayUseAdmin(identified.caller, apiKey)) {
          sendJson(res, 403, { error: 'This endpoint is for the app\'s own servers (KERNOVA_API_KEY).' });
          return;
        }
        callers.set(req, identified.caller);
      }
    } else if (apiKey) {
      const authHeader = req.headers.authorization;
      const providedKey = authHeader?.startsWith('Bearer ')
        ? authHeader.slice(7)
        : null;

      // Skip auth for health endpoint
      const url = req.url || '/';
      if (url !== '/health' && providedKey !== apiKey) {
        sendJson(res, 401, { error: 'Unauthorized. Provide a valid Bearer token.' });
        return;
      }
    }

    // Match route
    const url = req.url || '/';
    const matched = matchRoute(routes, req.method || 'GET', url);

    if (matched) {
      try {
        await matched.handler(req, res, matched.match);
      } catch (err) {
        console.error(`Error handling ${req.method} ${url}:`, err);
        sendJson(res, 500, {
          error: 'Internal server error',
          message: process.env.NODE_ENV !== 'production' ? (err as Error).message : undefined,
        });
      }
    } else {
      sendJson(res, 404, { error: 'Not found', path: url });
    }
  });

  server.listen(port, host, () => {
    console.log(`  ⚡ Agent API ready at http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
    console.log(`  📡 Routes:`);
    for (const agent of agents) {
      console.log(`     POST /agents/${agent.route}`);
      console.log(`     POST /agents/${agent.route}/stream`);
    }
    console.log(`     POST /v1/intents`);
    console.log(`     GET  /v1/teams`);
    for (const team of discoveredTeams) {
      const teamSlug = team.name.toLowerCase().replace(/\s+/g, '-');
      console.log(`     POST /v1/teams/${teamSlug}/execute`);
    }
    console.log(`     GET  /memory/search`);
    console.log(`     POST /memory`);
    console.log(`     GET  /health`);
    console.log('');
  });

  // ─── WebSocket Server (opt-in via config) ────────────────────────────────
  let wsServer: any = null;
  const wsConfig = (config.gateway as any)?.websocket;
  if (wsConfig === true || (typeof wsConfig === 'object' && wsConfig.enabled)) {
    const wsOptions = typeof wsConfig === 'object' ? wsConfig : { enabled: true };

    wsServer = await createWebSocketServer(
      server,
      {
        enabled: true,
        port: wsOptions.port,
        path: wsOptions.path || '/ws',
        heartbeatInterval: wsOptions.heartbeatInterval || 30000,
      },
      {
        onMessage: async (clientId, message, threadId) => {
          // Route message through the first agent (assistant)
          const defaultAgent = agents[0];
          if (!defaultAgent) return 'No agents configured.';

          const defId = agentRouteMap.get(defaultAgent.route)!;
          const ctx: MiddlewareContext = {
            agentName: defaultAgent.route,
            input: message,
            threadId,
            metadata: { source: 'websocket', clientId },
          };

          try {
            const { usage } = await kernel.models.measureUsage(() =>
              runWithMiddleware(middlewareFor(defaultAgent.definition, allMiddleware), ctx, async (input) => {
                agentBudgets.begin(defaultAgent.route);
                const result = await submitInContext(kernel, {
                  goal: input,
                  intentType: 'action',
                  priority: 'medium',
                  owner: clientId,
                  metadata: {
                    threadId,
                    agentRoute: defaultAgent.route,
                    targetAgent: defId,
                    source: 'websocket',
                  },
                });
                return String(result.result?.summary || result.result?.data || '');
              }),
            );
            agentBudgets.record(defaultAgent.route, usage);
            return ctx.response?.content ?? '';
          } catch (err) {
            const cause = err instanceof AgentRunError ? err.cause : err;
            if (cause instanceof BudgetExceededError || cause instanceof MiddlewareRejection) return `Error: ${cause.message}`;
            throw cause;
          }
        },
        onConnect: (clientId) => {
          console.log(`  [ws] Client connected: ${clientId}`);
        },
        onDisconnect: (clientId) => {
          console.log(`  [ws] Client disconnected: ${clientId}`);
        },
      },
    );
  }

  /** Stop accepting requests and release everything: triggers, connections, stores, and the kernel */
  let closing: Promise<void> | undefined;
  const close = () => closing ??= (async () => {
    stopTriggers();
    agentBudgets.flush();
    if (wsServer) wsServer.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await ConnectionPool.closeAll();
    await conversationStore?.close?.();
    await kernel.stop();
  })();

  // Register graceful shutdown
  const shutdown = async () => {
    console.log('\n  ⏹ Shutting down...');
    await close();
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  return { server, kernel, config, agents, tools, memories, teams: discoveredTeams, close };
}

// ─── Route Builder ───────────────────────────────────────────────────────────

function buildRoutes(
  kernel: KernovaKernel,
  agents: DiscoveredAgent[],
  tools: DiscoveredTool[],
  memories: DiscoveredMemory[],
  config: KernovaFrameworkConfig,
  agentRouteMap: Map<string, string>,
  apiKey: string | undefined,
  projectRoot: string,
  memoryProvider: any,
  conversationStore: any,
  memoryEngine: any,
  recallCache: RecallCache,
  generateEmbeddingCached: (text: string) => Promise<number[] | null>,
  rateLimiter: RateLimiter | null,
  allMiddleware: DiscoveredMiddleware[],
  agentBudgets: AgentBudgets,
  approvals: ApprovalManager,
): RouteHandler[] {
  const routes: RouteHandler[] = [];
  const agentMiddleware = new Map(agents.map(a => [a.route, middlewareFor(a.definition, allMiddleware)]));

  const reject = (res: ServerResponse, status: number, error: string) => {
    if (res.headersSent) console.error(`  [request] ${error}`);
    else sendJson(res, status, { error });
  };

  /**
   * Run an agent request: rate limit per caller, then the agent's middleware, then (once
   * before-middleware has let it through) the agent's budget and the agent itself.
   * Answers rejections itself and returns null; otherwise the tokens the request used. Agent errors are rethrown.
   */
  async function handleAgentRequest(
    req: IncomingMessage,
    res: ServerResponse,
    route: string,
    ctx: MiddlewareContext,
    run: (input: string) => Promise<string>,
  ): Promise<TokenUsage | null> {
    if (rateLimiter && !rateLimiter.consume('identity', ctx.user?.id || req.socket.remoteAddress || 'anonymous')) {
      reject(res, 429, 'Rate limit exceeded. Try again shortly.');
      return null;
    }
    try {
      const { usage } = await kernel.models.measureUsage(() =>
        runWithMiddleware(agentMiddleware.get(route) ?? [], ctx, (input) => {
          agentBudgets.begin(route);
          return run(input);
        }),
      );
      agentBudgets.record(route, usage);
      return usage;
    } catch (err) {
      const cause = err instanceof AgentRunError ? err.cause : err;
      if (cause instanceof BudgetExceededError) {
        if (cause.retryAfterMs !== undefined && !res.headersSent) {
          res.setHeader('Retry-After', String(Math.ceil(cause.retryAfterMs / 1000)));
        }
        reject(res, 429, cause.message);
        return null;
      }
      if (cause instanceof MiddlewareRejection) {
        reject(res, cause.status, cause.message);
        return null;
      }
      throw cause;
    }
  }

  // Health check (no auth required)
  routes.push({
    method: 'GET',
    pattern: /^\/health$/,
    handler: async (_req, res) => {
      const status = kernel.getStatus();
      sendJson(res, 200, {
        status: 'healthy',
        name: config.name,
        version: config.version,
        agents: agents.map((a) => ({ route: a.route, name: a.definition.name })),
        registeredAgents: status.registeredAgents,
        uptime: process.uptime(),
        environment: status.environment,
      });
    },
  });

  // ─── Agent routes (file-based) ───────────────────────────────────────────

  for (const agent of agents) {
    const routePattern = new RegExp(`^\\/agents\\/${escapeRegex(agent.route)}$`);
    const streamPattern = new RegExp(`^\\/agents\\/${escapeRegex(agent.route)}\\/stream$`);
    const definitionId = agentRouteMap.get(agent.route)!;
    const agentModel = resolveAgentModel(config, agent.definition.model);
    // Streaming calls the model directly, with the same settings the kernel uses for this agent
    const streamModel = {
      model: agentModel?.model ?? '',
      ...(agentModel?.provider && { provider: agentModel.provider }),
      ...(agent.definition.temperature !== undefined && { temperature: agent.definition.temperature }),
      ...(agent.definition.maxTokens !== undefined && { maxTokens: agent.definition.maxTokens }),
      ...(agent.definition.reasoning && { reasoning: agent.definition.reasoning }),
      ...(agent.definition.responseFormat && { responseFormat: agent.definition.responseFormat }),
      ...(agent.definition.promptCache && { cache: true }),
    };

    // POST /agents/:name — synchronous request through KernovaKernel
    routes.push({
      method: 'POST',
      pattern: routePattern,
      handler: async (req, res) => {
        const body = await parseBody(req);
        const { input: requestInput, threadId, context, user } = body as {
          input?: string;
          threadId?: string;
          context?: Record<string, unknown>;
          user?: { id: string };
        };

        if (!requestInput) {
          sendJson(res, 400, { error: 'Missing "input" in request body' });
          return;
        }

        const resolvedThreadId = threadId || `thread_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        // With sign-in, the user is the signed-in one, and only their own threads can be continued
        const caller = callerOf(req);
        const owner = threadOwner(caller, user);
        if (threadId && owner !== undefined && !mayUseThread(await conversationStore.getThread(threadId), owner)) {
          sendJson(res, 404, { error: 'Thread not found' });
          return;
        }
        const mwCtx: MiddlewareContext = {
          agentName: agent.route,
          input: requestInput,
          threadId: resolvedThreadId,
          user: actingUser(caller, user),
          metadata: requestMetadata(req.headers, req.socket.remoteAddress, context),
        };
        let reply: Record<string, unknown> = {};

        // Middleware may rewrite ctx.input before the agent runs
        const handled = await handleAgentRequest(req, res, agent.route, mwCtx, async (input) => {

        // ─── MEMORY RECALL (vector search for scale, fallback to all for small stores) ───
        let memoryContext = '';
        const autoRecall = config.memory?.autoRecall !== false; // Default: ON

        if (autoRecall) {
          try {
            let memoryLines: string[] = [];

            // ─── Check recall cache first ───
            const cacheKey = `${input}:${resolvedThreadId}`;
            const cachedRecall = recallCache.get(cacheKey);
            if (cachedRecall) {
              memoryLines = cachedRecall.map(r => r.entry?.content || r.content || '').filter((s: string) => s.length > 0 && s.length < 500);
            } else {

            // ─── Memory v2 recall (preferred when engine is available) ───
            if (memoryEngine) {
              const results = await memoryEngine.recall(input, { limit: 15, namespace: 'default' });
              memoryLines = results
                .map((r: any) => r.entry.content)
                .filter((s: string) => s.length > 0 && !s.startsWith('{') && !s.startsWith('[') && s.length < 500);
              if (memoryLines.length > 0) recallCache.set(cacheKey, results);
            }

            // ─── Fallback: v1 memory provider ───
            if (memoryLines.length === 0) {
            const useVectors = config.memory?.vectorSearch !== false; // Default: ON if provider supports it

            console.log(`  [recall] Provider: ${memoryEngine ? 'v2-engine' : memoryProvider ? 'PostgreSQL' : 'kernel-sqlite'}, vectorSearch: ${useVectors}`);

            if (memoryProvider) {
              const totalCount = await memoryProvider.count('longterm').catch(() => 0);

              if (totalCount > 30 && useVectors && memoryProvider.searchByVector) {
                // VECTOR SEARCH — generate embedding of user input, find relevant memories
                const embedding = await generateEmbeddingCached(input);
                if (embedding) {
                  const results = await memoryProvider.searchByVector(embedding, { limit: 15, layer: 'longterm', minScore: 0.3 });
                  memoryLines = results
                    .map((r: any) => {
                      const content = r.entry?.content || r.content || '';
                      const date = r.entry?.createdAt || r.createdAt || '';
                      const dateStr = date ? ` [${new Date(date).toLocaleDateString()}]` : '';
                      return content + dateStr;
                    })
                    .filter((s: string) => s.length > 0 && !s.startsWith('{') && !s.startsWith('[') && s.length < 500);
                  if (memoryLines.length > 0) recallCache.set(cacheKey, results);
                }

                // If vector search returned nothing, fallback to text search
                if (memoryLines.length === 0) {
                  const textResults = await memoryProvider.search({ query: input, layer: 'longterm', limit: 15 });
                  memoryLines = textResults
                    .map((r: any) => (r.entry?.content || r.content || ''))
                    .filter((s: string) => s.length > 0 && !s.startsWith('{') && !s.startsWith('[') && s.length < 500);
                  if (memoryLines.length > 0) recallCache.set(cacheKey, textResults);
                }
              } else {
                // Small store (< 30) — load all
                const allMemories = await memoryProvider.getAll({ layer: 'longterm', limit: 50 });
                memoryLines = (Array.isArray(allMemories) ? allMemories : [])
                  .map((e: any) => {
                    const content = e.content || '';
                    const date = e.createdAt || '';
                    const dateStr = date ? ` [${new Date(date).toLocaleDateString()}]` : '';
                    return content + dateStr;
                  })
                  .filter((s: string) => s.length > 0 && !s.startsWith('{') && !s.startsWith('[') && s.length < 500);
              }
            } else {
              // Kernel memory — get all (SQLite, no vectors)
              const memories = await kernel.memoryEngine.query({ limit: 50, layers: ['longterm'] });
              memoryLines = (memories || [])
                .map((m: any) => m.content || '')
                .filter((s: string) => s.length > 0 && !s.startsWith('{') && !s.startsWith('[') && s.length < 500);
            }
            } // end v1 fallback (memoryLines.length === 0)

            } // end cache miss

            if (memoryLines.length > 0) {
              memoryContext = '\n\nTHINGS I REMEMBER ABOUT YOU (facts from past conversations — ALWAYS reference these!):\n' +
                memoryLines.map((m: string) => `• ${m}`).join('\n') + '\n';
            }
          } catch (err) {
            console.error('[Memory] Recall failed:', (err as Error).message);
          }
        } else {
          console.log('  [debug] Memory recall DISABLED (autoRecall=false)');
        }

        // ─── CONVERSATION CONTEXT (configurable: how many messages to include) ───
        let conversationContext = '';
        const contextMessages = (config.memory as any)?.contextMessages ?? 20;

        if (contextMessages > 0) {
          const recentMessages = await conversationStore.getMessages(resolvedThreadId, contextMessages);
          if (recentMessages.length > 0) {
            conversationContext = '\n\nCONVERSATION HISTORY (use this for context):\n' +
              recentMessages.map((m: any) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`).join('\n') +
              '\n\n---\nNow respond to the latest user message above. Reference conversation history and memories when relevant.\n';
          }
        }

        // Save user message to conversation store
        console.log(`  [conversation] Saving user message to thread: ${resolvedThreadId}`);
        await conversationStore.addMessage(resolvedThreadId, 'user', input, undefined, owner ?? null);

        // Build the full prompt with optional memory + history
        const fullInput = `${input}${memoryContext}${conversationContext}`;

        // Submit intent to the kernel (routed to specific agent)
        const result = await submitInContext(kernel, {
          goal: fullInput,
          intentType: 'action',
          priority: 'medium',
          owner: mwCtx.user?.id || 'system',
          metadata: {
            threadId: resolvedThreadId,
            agentRoute: agent.route,
            targetAgent: definitionId,
            ...context,
          },
        });

        // Some models start with blank lines; they'd show up as empty space in the chat
        const responseContent = String(result.result?.summary || result.result?.data || '').replace(/^\s+/, '');

        // ─── MEMORY AUTO-SAVE (opt-in via config.memory.autoSave) ─────────
        const autoSave = (config.memory as any)?.autoSave === true; // Default: OFF

        if (autoSave) {
          const lowerInput = input.toLowerCase();
          const isPersonalInfo = lowerInput.includes('my name') || lowerInput.includes('i am') ||
            lowerInput.includes('i live') || lowerInput.includes('i work') ||
            lowerInput.includes('remember') || lowerInput.includes('i like') ||
            lowerInput.includes('i prefer') || lowerInput.includes('i spent') ||
            lowerInput.includes('i slept') || lowerInput.includes('call me') ||
            lowerInput.includes('my email');

          if (isPersonalInfo) {
            console.log(`  [memory] Auto-saving personal info: "${input.slice(0, 60)}..."`);
            try {
              // Prefer Memory Engine v2 when available
              if (memoryEngine) {
                await memoryEngine.store(input, {
                  tags: ['user-fact', 'auto-saved'],
                  namespace: 'default',
                  metadata: { threadId: resolvedThreadId, timestamp: new Date().toISOString() },
                  relevance: 1.0,
                  confidence: 0.9,
                });
                console.log(`  [memory] ✓ Saved via Memory Engine v2`);
              } else {
              // Generate embedding for vector search later
              const embedding = await generateEmbeddingCached(input);
              console.log(`  [memory] Embedding generated: ${embedding ? 'yes' : 'no'} (${embedding?.length || 0} dims)`);

              const memEntry = {
                id: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                content: input,
                layer: 'longterm' as const,
                tags: ['user-fact', 'auto-saved'],
                metadata: { threadId: resolvedThreadId, timestamp: new Date().toISOString() },
                relevance: 1.0,
                confidence: 0.9,
                embedding: embedding || undefined,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              };

              if (memoryProvider) {
                await memoryProvider.store(memEntry);
                console.log(`  [memory] ✓ Saved to PostgreSQL memory provider`);
              } else {
                await kernel.memoryEngine.store({
                  content: input,
                  layer: 'longterm',
                  tags: ['user-fact', 'auto-saved'],
                  metadata: { threadId: resolvedThreadId, timestamp: new Date().toISOString() },
                });
                console.log(`  [memory] ✓ Saved to kernel memory (SQLite fallback)`);
              }
              }
              // Invalidate recall cache after storing new memory
              recallCache.invalidate();
            } catch (err: any) {
              console.error(`  [memory] ✗ Auto-save failed:`, err.message);
            }
          }
        } else {
          // Only log once per session, not every request
        }

        // Save assistant response to conversation store
        console.log(`  [conversation] Saving assistant response to thread: ${resolvedThreadId}`);
        await conversationStore.addMessage(resolvedThreadId, 'assistant', String(responseContent));

        reply = {
          threadId: resolvedThreadId,
          agent: agent.route,
          intentId: result.id,
          status: result.intentStatus,
          metadata: {
            model: agentModel?.model || config.model?.model,
            durationMs: result.result?.durationMs,
            confidence: result.result?.evidence?.confidence,
          },
        };
        return String(responseContent);
        });
        if (!handled) return;

        // After-middleware may have rewritten ctx.response
        sendJson(res, 200, { content: mwCtx.response?.content ?? '', ...reply });
      },
    });

    // POST /agents/:name/stream — streaming response via SSE
    routes.push({
      method: 'POST',
      pattern: streamPattern,
      handler: async (req, res) => {
        const body = await parseBody(req);
        const { input: requestInput, threadId, context, user } = body as {
          input?: string;
          threadId?: string;
          context?: Record<string, unknown>;
          user?: { id: string };
        };

        if (!requestInput) {
          sendJson(res, 400, { error: 'Missing "input" in request body' });
          return;
        }

        const resolvedThreadId = threadId || `thread_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        // With sign-in, the user is the signed-in one, and only their own threads can be continued
        const caller = callerOf(req);
        const owner = threadOwner(caller, user);
        if (threadId && owner !== undefined && !mayUseThread(await conversationStore.getThread(threadId), owner)) {
          sendJson(res, 404, { error: 'Thread not found' });
          return;
        }
        const mwCtx: MiddlewareContext = {
          agentName: agent.route,
          input: requestInput,
          threadId: resolvedThreadId,
          user: actingUser(caller, user),
          metadata: requestMetadata(req.headers, req.socket.remoteAddress, context),
        };

        // Tokens are already sent when after-middleware runs, so ctx.response is read-only here
        await handleAgentRequest(req, res, agent.route, mwCtx, async (input) => {

        // ─── MEMORY RECALL (same as sync endpoint) ───
        let memoryContext = '';
        const autoRecall = config.memory?.autoRecall !== false;

        if (autoRecall) {
          try {
            let memoryLines: string[] = [];

            // ─── Check recall cache first ───
            const cacheKey = `${input}:${resolvedThreadId}`;
            const cachedRecall = recallCache.get(cacheKey);
            if (cachedRecall) {
              memoryLines = cachedRecall.map(r => r.entry?.content || r.content || '').filter((s: string) => s.length > 0 && s.length < 500);
            } else {

            // ─── Memory v2 recall (preferred when engine is available) ───
            if (memoryEngine) {
              const results = await memoryEngine.recall(input, { limit: 15, namespace: 'default' });
              memoryLines = results
                .map((r: any) => r.entry.content)
                .filter((s: string) => s.length > 0 && !s.startsWith('{') && !s.startsWith('[') && s.length < 500);
              if (memoryLines.length > 0) recallCache.set(cacheKey, results);
            }

            // ─── Fallback: v1 memory provider ───
            if (memoryLines.length === 0) {
            if (memoryProvider) {
              const totalCount = await memoryProvider.count('longterm').catch(() => 0);
              if (totalCount <= 30) {
                const allMemories = await memoryProvider.getAll({ layer: 'longterm', limit: 50 });
                memoryLines = (Array.isArray(allMemories) ? allMemories : [])
                  .map((e: any) => {
                    const content = e.content || '';
                    const date = e.createdAt || '';
                    const dateStr = date ? ` [${new Date(date).toLocaleDateString()}]` : '';
                    return content + dateStr;
                  })
                  .filter((s: string) => s.length > 0 && !s.startsWith('{') && !s.startsWith('[') && s.length < 500);
              } else {
                // Vector or text search for large stores
                const useVectors = config.memory?.vectorSearch !== false;
                if (useVectors && memoryProvider.searchByVector) {
                  const embedding = await generateEmbeddingCached(input);
                  if (embedding) {
                    const results = await memoryProvider.searchByVector(embedding, { limit: 15, layer: 'longterm', minScore: 0.3 });
                    memoryLines = results
                      .map((r: any) => (r.entry?.content || r.content || ''))
                      .filter((s: string) => s.length > 0 && !s.startsWith('{') && !s.startsWith('[') && s.length < 500);
                    if (memoryLines.length > 0) recallCache.set(cacheKey, results);
                  }
                }
                if (memoryLines.length === 0) {
                  const textResults = await memoryProvider.search({ query: input, layer: 'longterm', limit: 15 });
                  memoryLines = textResults
                    .map((r: any) => (r.entry?.content || r.content || ''))
                    .filter((s: string) => s.length > 0 && !s.startsWith('{') && !s.startsWith('[') && s.length < 500);
                  if (memoryLines.length > 0) recallCache.set(cacheKey, textResults);
                }
              }
            } else {
              const memories = await kernel.memoryEngine.query({ limit: 50, layers: ['longterm'] });
              memoryLines = (memories || [])
                .map((m: any) => m.content || '')
                .filter((s: string) => s.length > 0 && !s.startsWith('{') && !s.startsWith('[') && s.length < 500);
            }
            } // end v1 fallback

            } // end cache miss

            if (memoryLines.length > 0) {
              memoryContext = '\n\nTHINGS I REMEMBER ABOUT YOU (facts from past conversations — ALWAYS reference these!):\n' +
                memoryLines.map((m: string) => `• ${m}`).join('\n') + '\n';
            }
          } catch (err) {
            console.error('[Stream Memory] Recall failed:', (err as Error).message);
          }
        }

        // ─── CONVERSATION CONTEXT ───
        let conversationContext = '';
        const contextMessages = (config.memory as any)?.contextMessages ?? 20;
        if (contextMessages > 0) {
          const recentMessages = await conversationStore.getMessages(resolvedThreadId, contextMessages);
          if (recentMessages.length > 0) {
            conversationContext = '\n\nCONVERSATION HISTORY (use this for context):\n' +
              recentMessages.map((m: any) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`).join('\n') +
              '\n\n---\nNow respond to the latest user message above. Reference conversation history and memories when relevant.\n';
          }
        }

        // Save user message
        await conversationStore.addMessage(resolvedThreadId, 'user', input, undefined, owner ?? null);

        // Build full input with memory + conversation
        const fullInput = `${input}${memoryContext}${conversationContext}`;

        // Build the system prompt with date context
        const agentInstructions = agent.definition.instructions || '';
        const nowDate = new Date();
        const dateContext = `\n\n[SYSTEM CONTEXT]\nCurrent date: ${nowDate.toISOString().split('T')[0]} (${nowDate.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })})\nCurrent time: ${nowDate.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}\nYear: ${nowDate.getFullYear()}\n`;
        const systemPrompt = `${agentInstructions}${dateContext}`;

        // Set up SSE
        const stream = createSSEStream(res);
        let fullContent = '';

        try {
          // ─── DIRECT STREAMING via ModelRouter ─────────────────────────
          // This gives real-time token-by-token streaming to the client.
          // For tool-calling, we fall back to the kernel (non-streaming).

          const modelRouter = kernel.models;
          const agentToolNames = agent.definition.tools || [];

          // Build tool specs for the model (same as AgentRegistry does)
          let toolSpecs: any[] | undefined;
          if (agentToolNames.length > 0 && kernel.plugins) {
            const availableTools = kernel.plugins.listTools();
            const filtered = availableTools.filter((t: any) =>
              agentToolNames.some((name: string) => t.id.includes(name) || t.name === name)
            );
            if (filtered.length > 0) {
              toolSpecs = filtered.map((t: any) => ({
                name: t.id.replace(/:/g, '_'),
                description: t.description,
                parameters: t.parameters,
              }));
            }
          }

          const messages: any[] = [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: fullInput },
          ];

          // One streamed call with the agent's tools available: text reaches the client as it's
          // written. Asking first without streaming and then again to stream made the model
          // answer every message twice (doubling the wait, and the cost, for reasoning models).
          let toolCalls: unknown[] | undefined;
          let providerData: Record<string, unknown> | undefined;
          for await (const chunk of modelRouter.stream({
            messages,
            ...streamModel,
            tools: toolSpecs,
          })) {
            // Leading blank lines (some models start with them) are dropped
            const piece = fullContent ? chunk.content : chunk.content?.replace(/^\s+/, '');
            if (piece) {
              fullContent += piece;
              stream.write(JSON.stringify({
                choices: [{ delta: { content: piece } }],
              }));
            }
            if (chunk.done) {
              toolCalls = chunk.toolCalls;
              providerData = chunk.providerData;
              break;
            }
          }

          // The model asked for tools → the kernel runs them (with permissions, the agent loop,
          // and delegation) and writes the answer, which is sent as one chunk. It starts from the
          // tool calls the model just made, so the model isn't asked the same question twice
          if (toolCalls && toolCalls.length > 0) {
            const result = await submitInContext(kernel, {
              goal: fullInput,
              intentType: 'action',
              priority: 'medium',
              owner: mwCtx.user?.id || 'system',
              metadata: {
                threadId: resolvedThreadId,
                agentRoute: agent.route,
                targetAgent: definitionId,
                firstModelResponse: { content: fullContent, toolCalls, ...(providerData && { providerData }) },
              },
            });

            const answer = String(result.result?.summary || result.result?.data || '').replace(/^\s+/, '');
            if (answer) {
              // Text the model wrote before asking for tools ("Let me check…") was already sent
              const text = fullContent.trim() ? `\n\n${answer}` : answer;
              fullContent += text;
              stream.write(JSON.stringify({
                choices: [{ delta: { content: text } }],
                done: true,
              }));
            }
          }

          // Save assistant response
          if (fullContent) {
            await conversationStore.addMessage(resolvedThreadId, 'assistant', fullContent);
          }

          // Auto-save personal info (same logic as sync endpoint)
          const autoSave = (config.memory as any)?.autoSave === true;
          if (autoSave) {
            const lowerInput = input.toLowerCase();
            const isPersonalInfo = lowerInput.includes('my name') || lowerInput.includes('i am') ||
              lowerInput.includes('i live') || lowerInput.includes('i work') ||
              lowerInput.includes('remember') || lowerInput.includes('i like') ||
              lowerInput.includes('i prefer') || lowerInput.includes('call me');
            if (isPersonalInfo) {
              try {
                if (memoryEngine) {
                  await memoryEngine.store(input, {
                    tags: ['user-fact', 'auto-saved'],
                    namespace: 'default',
                    metadata: { threadId: resolvedThreadId, timestamp: new Date().toISOString() },
                    relevance: 1.0,
                    confidence: 0.9,
                  });
                } else {
                const embedding = await generateEmbeddingCached(input);
                const memEntry = {
                  id: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                  content: input, layer: 'longterm' as const, tags: ['user-fact', 'auto-saved'],
                  metadata: { threadId: resolvedThreadId, timestamp: new Date().toISOString() },
                  relevance: 1.0, confidence: 0.9, embedding: embedding || undefined,
                  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
                };
                if (memoryProvider) { await memoryProvider.store(memEntry); }
                else { await kernel.memoryEngine.store({ content: input, layer: 'longterm', tags: ['user-fact', 'auto-saved'], metadata: { threadId: resolvedThreadId } }); }
                }
                // Invalidate recall cache after storing new memory
                recallCache.invalidate();
              } catch { /* non-critical */ }
            }
          }

        } catch (err) {
          stream.write(JSON.stringify({ error: (err as Error).message }));
        } finally {
          stream.end();
        }
        return fullContent;
        });
      },
    });
  }

  // ─── OpenAI-compatible endpoint (gateway.openaiCompat) ───────────────────
  // `model` picks the agent by route (default: the first agent). Earlier messages become
  // the conversation history; system messages are passed along as caller instructions.

  if (config.gateway?.openaiCompat) {
    const text = (content: unknown): string => typeof content === 'string'
      ? content
      : Array.isArray(content) ? content.map((part: { text?: string }) => part?.text ?? '').join('') : '';

    routes.push({
      method: 'POST',
      pattern: /^\/v1\/chat\/completions$/,
      handler: async (req, res) => {
        const body = await parseBody(req) as {
          model?: string;
          messages?: Array<{ role: string; content: unknown }>;
          stream?: boolean;
          user?: string;
        };
        const messages = Array.isArray(body.messages) ? body.messages : [];
        const last = messages.map(m => m.role).lastIndexOf('user');
        if (last === -1) {
          sendJson(res, 400, { error: { message: '"messages" must include a user message', type: 'invalid_request_error' } });
          return;
        }
        const agent = agents.find(a => a.route === body.model) ?? agents[0];
        if (!agent) {
          sendJson(res, 404, { error: { message: 'No agents configured', type: 'invalid_request_error' } });
          return;
        }

        const system = messages.filter(m => m.role === 'system').map(m => text(m.content)).join('\n');
        const history = messages.slice(0, last).filter(m => m.role === 'user' || m.role === 'assistant')
          .map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${text(m.content)}`).join('\n');
        const ctx: MiddlewareContext = {
          agentName: agent.route,
          input: text(messages[last].content),
          threadId: `openai_${Date.now()}`,
          user: actingUser(callerOf(req), body.user),
          metadata: requestMetadata(req.headers, req.socket.remoteAddress, undefined),
        };

        const usage = await handleAgentRequest(req, res, agent.route, ctx, async (input) => {
          const goal = input
            + (system ? `\n\nINSTRUCTIONS FROM THE CALLER:\n${system}` : '')
            + (history ? `\n\nCONVERSATION HISTORY (use this for context):\n${history}` : '');
          const result = await submitInContext(kernel, {
            goal,
            intentType: 'action',
            priority: 'medium',
            owner: ctx.user?.id || 'system',
            metadata: { agentRoute: agent.route, targetAgent: agentRouteMap.get(agent.route), source: 'openai-compat' },
          });
          return String(result.result?.summary || result.result?.data || '');
        });
        if (!usage) return;

        const content = ctx.response?.content ?? '';
        const id = `chatcmpl-${Date.now()}`;
        const created = Math.floor(Date.now() / 1000);
        const model = body.model || agent.route;
        if (body.stream) {
          // The answer comes back in one chunk (the agent runs to completion first)
          const chunk = (delta: Record<string, unknown>, finish: string | null) =>
            `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
          res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
          res.write(chunk({ role: 'assistant', content }, null));
          res.write(chunk({}, 'stop'));
          res.end('data: [DONE]\n\n');
          return;
        }
        sendJson(res, 200, {
          id,
          object: 'chat.completion',
          created,
          model,
          choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
          usage: { prompt_tokens: usage.promptTokens, completion_tokens: usage.completionTokens, total_tokens: usage.totalTokens },
        });
      },
    });
  }

  // ─── Generic intent endpoint ─────────────────────────────────────────────

  routes.push({
    method: 'POST',
    pattern: /^\/v1\/intents$/,
    handler: async (req, res) => {
      const body = await parseBody(req);
      const { goal, agent: agentName, priority, owner } = body as {
        goal?: string;
        agent?: string;
        priority?: string;
        owner?: string;
      };

      if (!goal) {
        sendJson(res, 400, { error: 'Missing "goal" in request body' });
        return;
      }

      const metadata: Record<string, unknown> = {};
      if (agentName) {
        const definitionId = agentRouteMap.get(agentName);
        if (!definitionId) {
          sendJson(res, 404, { error: `Agent "${agentName}" not found. Available: ${agents.map(a => a.route).join(', ')}` });
          return;
        }
        metadata.targetAgent = definitionId;
        metadata.agentRoute = agentName;
      }

      const result = await submitInContext(kernel, {
        goal,
        intentType: 'action',
        priority: (priority as any) || 'medium',
        owner: owner || 'system',
        metadata,
      });

      sendJson(res, 200, {
        id: result.id,
        goal,
        agent: agentName || 'auto',
        status: result.intentStatus,
        result: {
          content: result.result?.summary || result.result?.data || '',
          confidence: result.result?.evidence?.confidence,
          durationMs: result.result?.durationMs,
        },
      });
    },
  });

  // ─── Memory endpoints ────────────────────────────────────────────────────

  routes.push({
    method: 'GET',
    pattern: /^\/memory\/search/,
    handler: async (req, res) => {
      const url = new URL(req.url || '/', `http://${req.headers.host}`);
      const query = url.searchParams.get('q') || '';
      const limit = parseInt(url.searchParams.get('limit') || '10');

      let results: any[] = [];

      // Use PostgreSQL memory provider when available (supports text search + vectors)
      if (memoryProvider) {
        try {
          const searchResults = await memoryProvider.search({
            query,
            limit,
            layer: 'longterm',
          });
          results = searchResults.map((r: any) => ({
            id: r.entry?.id || r.id,
            content: r.entry?.content || r.content || '',
            score: r.score || 0.5,
            tags: r.entry?.tags || r.tags || [],
            metadata: r.entry?.metadata || r.metadata || {},
            createdAt: r.entry?.createdAt || r.createdAt || '',
          }));
        } catch (err: any) {
          console.error('[Memory Search] Provider search failed:', err.message);
        }
      }

      // Fallback to kernel memory engine
      if (results.length === 0) {
        const kernelResults = await kernel.memoryEngine.query({
          query,
          limit,
          layers: ['longterm'],
        });
        results = (kernelResults || []).map((r: any) => ({
          id: r.id,
          content: r.content,
          score: r.score,
          tags: r.tags || [],
          metadata: r.metadata,
          createdAt: r.createdAt,
        }));
      }

      sendJson(res, 200, {
        entries: results,
        query,
        count: results.length,
      });
    },
  });

  routes.push({
    method: 'POST',
    pattern: /^\/memory$/,
    handler: async (req, res) => {
      const body = await parseBody(req);
      const { content, tags, namespace, metadata } = body as {
        content?: string;
        tags?: string[];
        namespace?: string;
        metadata?: Record<string, unknown>;
      };

      if (!content) {
        sendJson(res, 400, { error: 'Missing "content" in request body' });
        return;
      }

      const entryId = `mem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const now = new Date().toISOString();

      // Use PostgreSQL memory provider when available
      if (memoryProvider) {
        try {
          // Generate embedding for vector search
          const embedding = await generateEmbeddingCached(content);

          await memoryProvider.store({
            id: entryId,
            content,
            layer: 'longterm',
            tags: tags || [],
            metadata: { namespace, ...metadata },
            relevance: 1.0,
            confidence: 0.9,
            embedding: embedding || undefined,
            createdAt: now,
            updatedAt: now,
          });

          // Invalidate recall cache after storing new memory
          recallCache.invalidate();

          console.log(`  [memory] ✓ POST /memory stored: "${content.slice(0, 50)}..." (id: ${entryId})`);

          sendJson(res, 201, {
            id: entryId,
            content,
            tags: tags || [],
            createdAt: now,
          });
          return;
        } catch (err: any) {
          console.error(`  [memory] ✗ POST /memory provider store failed:`, err.message);
          // Fall through to kernel
        }
      }

      // Fallback to kernel memory engine
      const entry = await kernel.memoryEngine.store({
        content,
        layer: 'longterm',
        tags: tags || [],
        metadata: { namespace, ...metadata },
      });

      // Invalidate recall cache after storing new memory
      recallCache.invalidate();

      sendJson(res, 201, {
        id: entry.id,
        content: entry.content,
        tags: entry.tags,
        createdAt: entry.createdAt,
      });
    },
  });

  routes.push({
    method: 'DELETE',
    pattern: /^\/memory\/([^/]+)$/,
    handler: async (req, res, match) => {
      const id = match[1];

      try {
        await kernel.memoryEngine.delete(id);
        sendJson(res, 200, { deleted: true, id });
      } catch {
        sendJson(res, 404, { error: `Memory entry "${id}" not found` });
      }
    },
  });

  // ─── Thread management (Conversation Persistence) ─────────────────────────

  // (Conversation store is passed in from createServer)

  // GET /threads — list all conversations
  routes.push({
    method: 'GET',
    pattern: /^\/threads$/,
    handler: async (req, res) => {
      // With sign-in: only the caller's own threads
      const threads = await conversationStore.listThreads(50, threadOwner(callerOf(req), undefined));
      sendJson(res, 200, { threads });
    },
  });

  // POST /threads — create a new thread
  routes.push({
    method: 'POST',
    pattern: /^\/threads$/,
    handler: async (req, res) => {
      const body = await parseBody(req);
      const { title, agentName, user } = body as { title?: string; agentName?: string; user?: unknown };
      const id = `thread_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const thread = await conversationStore.createThread(id, title || 'New Conversation', agentName, threadOwner(callerOf(req), user) ?? null);
      sendJson(res, 201, { id: thread.id, title: thread.title });
    },
  });

  // GET /threads/:id — get a thread
  routes.push({
    method: 'GET',
    pattern: /^\/threads\/([^/]+)$/,
    handler: async (req, res, match) => {
      const threadId = match[1];
      const thread = await conversationStore.getThread(threadId);
      if (!thread || !mayUseThread(thread, threadOwner(callerOf(req), undefined))) { sendJson(res, 404, { error: 'Thread not found' }); return; }
      sendJson(res, 200, thread);
    },
  });

  // POST /threads/:id/messages — add a message
  routes.push({
    method: 'POST',
    pattern: /^\/threads\/([^/]+)\/messages$/,
    handler: async (req, res, match) => {
      const threadId = match[1];
      const body = await parseBody(req);
      const { role, content, user } = body as { role?: string; content?: string; user?: unknown };
      if (!content) { sendJson(res, 400, { error: 'Missing "content"' }); return; }
      const owner = threadOwner(callerOf(req), user);
      if (!mayUseThread(await conversationStore.getThread(threadId), owner)) { sendJson(res, 404, { error: 'Thread not found' }); return; }
      const message = await conversationStore.addMessage(threadId, role || 'user', content, undefined, owner ?? null);
      sendJson(res, 201, { message });
    },
  });

  // GET /threads/:id/messages — get messages (paginated)
  routes.push({
    method: 'GET',
    pattern: /^\/threads\/([^/]+)\/messages$/,
    handler: async (req, res, match) => {
      const threadId = match[1];
      const url = new URL(req.url || '/', `http://${req.headers.host}`);
      const limit = parseInt(url.searchParams.get('limit') || '50');
      const before = url.searchParams.get('before') || undefined;
      if (!mayUseThread(await conversationStore.getThread(threadId), threadOwner(callerOf(req), undefined))) { sendJson(res, 404, { error: 'Thread not found' }); return; }
      const messages = await conversationStore.getMessages(threadId, limit, before);
      sendJson(res, 200, { messages });
    },
  });

  // DELETE /threads/:id — delete a thread
  routes.push({
    method: 'DELETE',
    pattern: /^\/threads\/([^/]+)$/,
    handler: async (req, res, match) => {
      const threadId = match[1];
      if (!mayUseThread(await conversationStore.getThread(threadId), threadOwner(callerOf(req), undefined))) { sendJson(res, 404, { error: 'Thread not found' }); return; }
      await conversationStore.deleteThread(threadId);
      sendJson(res, 200, { deleted: true, id: threadId });
    },
  });

  // ─── Tasks & Workflows (Durable Execution) ─────────────────────────

  routes.push({
    method: 'POST',
    pattern: /^\/v1\/teams\/([^/]+)\/execute$/,
    handler: async (req, res, match) => {
      const teamName = match[1];
      const body = await parseBody(req);
      const { goal, strategy, context, timeout } = body as {
        goal?: string;
        strategy?: string;
        context?: Record<string, unknown>;
        timeout?: number;
      };

      if (!goal) {
        sendJson(res, 400, { error: 'Missing "goal" in request body' });
        return;
      }

      // Discover teams from the project
      const { discoverTeams } = await import('./discover-teams.js');
      const teams = await discoverTeams(projectRoot);
      const teamDef = teams.find(t => t.name.toLowerCase().replace(/\s+/g, '-') === teamName || t.name === teamName);

      if (!teamDef) {
        sendJson(res, 404, {
          error: `Team "${teamName}" not found`,
          available: teams.map(t => t.name.toLowerCase().replace(/\s+/g, '-')),
        });
        return;
      }

      // Build the agent executor that bridges team tasks → kernel agents
      const teamAgentExecutor = async (agentName: string, input: string, ctx: any): Promise<{ content: string; metadata?: Record<string, unknown> }> => {
        const defId = agentRouteMap.get(agentName);
        if (!defId) {
          return { content: `[Agent "${agentName}" not found]` };
        }

        const result = await submitInContext(kernel, {
          goal: input,
          intentType: 'action',
          priority: 'medium',
          owner: 'team-executor',
          metadata: {
            targetAgent: defId,
            agentRoute: agentName,
            teamExecution: true,
            threadId: `team_${teamName}_${Date.now()}`,
          },
        });

        const content: string = String(result.result?.summary || result.result?.data || '');
        return { content, metadata: { intentId: result.id } };
      };

      // Create and execute the team
      const executor = new TeamExecutorLocal(
        {
          id: teamName,
          name: teamDef.name,
          description: teamDef.description,
          strategy: (strategy as any) || teamDef.strategy,
          members: teamDef.members,
          maxDelegationDepth: teamDef.maxDelegationDepth,
          taskTimeout: timeout || teamDef.taskTimeout,
          requireLeadApproval: teamDef.requireLeadApproval,
          workspace: teamDef.workspace,
        },
        teamAgentExecutor,
      );

      // Set up SSE for progress tracking
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      });

      const trace = await executor.execute({
        goal,
        context,
        timeout: timeout || teamDef.taskTimeout,
        onProgress: (event: any) => {
          res.write(`data: ${JSON.stringify({ type: 'progress', event })}\n\n`);
        },
      });

      // Send final result
      res.write(`data: ${JSON.stringify({
        type: 'result',
        result: {
          result: trace.result,
          tasks: trace.tasks,
          messages: trace.messages,
          duration: trace.completedAt
            ? new Date(trace.completedAt).getTime() - new Date(trace.startedAt).getTime()
            : 0,
          totalTasks: trace.tasks.length,
        },
      })}\n\n`);

      res.write('data: [DONE]\n\n');
      res.end();
    },
  });

  routes.push({
    method: 'GET',
    pattern: /^\/v1\/teams$/,
    handler: async (_req, res) => {
      const { discoverTeams } = await import('./discover-teams.js');
      const teams = await discoverTeams(projectRoot);
      sendJson(res, 200, {
        teams: teams.map(t => ({
          name: t.name,
          description: t.description,
          strategy: t.strategy,
          members: t.members.map(m => ({
            agent: m.agent,
            role: m.role,
            description: m.description,
            specialization: m.specialization,
          })),
        })),
      });
    },
  });

  routes.push({
    method: 'GET',
    pattern: /^\/tasks$/,
    handler: async (_req, res) => {
      // Return durable execution tasks
      sendJson(res, 200, { tasks: [], count: 0 });
    },
  });

  // ─── Approvals (Human-in-the-Loop) ───────────────────────────────

  // Actions waiting on a person (tools with requiresConfirmation), and the latest decisions
  routes.push({
    method: 'GET',
    pattern: /^\/approvals$/,
    handler: async (_req, res) => {
      sendJson(res, 200, { pending: approvals.getPending(), all: approvals.getAll().slice(-100) });
    },
  });

  // Approve or deny one: { by?, reason? }. The waiting tool runs (or doesn't) right away
  routes.push({
    method: 'POST',
    pattern: /^\/approvals\/([^/]+)\/(approve|deny)$/,
    handler: async (req, res, match) => {
      const [, requestId, action] = match;
      const body = (await parseBody(req)) as { by?: unknown; reason?: unknown };
      const by = typeof body.by === 'string' && body.by ? body.by.slice(0, 200) : 'api';
      const reason = typeof body.reason === 'string' ? body.reason.slice(0, 500) : undefined;
      const done = action === 'approve' ? approvals.approve(requestId, by) : approvals.deny(requestId, by, reason);
      if (!done) {
        sendJson(res, 404, { error: 'No pending request with that id (already decided, or expired)' });
        return;
      }
      sendJson(res, 200, { success: true, requestId, action, message: `Request ${action === 'approve' ? 'approved' : 'denied'}` });
    },
  });

  // ─── Logs (Runtime) ──────────────────────────────────────────────

  routes.push({
    method: 'GET',
    pattern: /^\/logs$/,
    handler: async (req, res) => {
      const url = new URL(req.url || '/', `http://${req.headers.host}`);
      const limit = parseInt(url.searchParams.get('limit') || '50');

      // Return recent events from the kernel's event bus
      try {
        sendJson(res, 200, { logs: [], count: 0 });
      } catch {
        sendJson(res, 200, { logs: [], count: 0 });
      }
    },
  });

  // ─── Metrics ─────────────────────────────────────────────────────

  routes.push({
    method: 'GET',
    pattern: /^\/metrics$/,
    handler: async (_req, res) => {
      const status = kernel.getStatus();
      sendJson(res, 200, {
        uptime: process.uptime(),
        memory: process.memoryUsage(),
        agents: status.registeredAgents,
        environment: status.environment,
        providers: status.availableProviders,
      });
    },
  });

  return routes;
}

// ─── Agent Executor Factory ──────────────────────────────────────────────────

/**
 * Creates a KernovaKernel-compatible executor from a framework agent definition.
 * This bridges defineAgent() → kernel.agentRegistry.register().
 */
function createAgentExecutor(
  agentDef: FrameworkAgentDef,
  tools: DiscoveredTool[],
  projectRoot: string,
): (intent: any, context: any, agentTools: any) => Promise<any> {
  return async (intent, context, agentTools) => {
    const startTime = Date.now();

    // If the agent has a custom handler, use it
    if (agentDef.handler) {
      const noopWorkspace = {
        get: <T = unknown>(_key: string): T | undefined => undefined,
        set: (_key: string, _value: unknown) => {},
        has: (_key: string) => false,
        delete: (_key: string) => {},
        getAll: () => ({}),
        merge: (_key: string, _data: Record<string, unknown>) => {},
        append: (_key: string, _item: unknown) => {},
      };

      const result = await agentDef.handler({
        input: intent.goal,
        threadId: intent.metadata?.threadId || 'default',
        user: intent.metadata?.user,
        recall: async (query, opts) => {
          const memories = await agentTools.recall(query);
          return memories.map((m: string) => ({
            content: m,
            score: 1,
            tags: [],
            createdAt: new Date(),
          }));
        },
        remember: async (content, tags) => {
          await agentTools.remember(content, 'longterm');
        },
        delegate: async (agentName, input) => {
          const result = await agentTools.delegate(agentName, input);
          return { content: result.output || '', metadata: {} };
        },
        delegateTo: async (agentName: string, goal: string) => {
          const result = await agentTools.delegate(agentName, goal);
          return result.output || '';
        },
        askRemote: async (agentName: string, input: string, options?: any) => {
          return await executeRemoteAgentCall(projectRoot, agentName, input, options);
        },
        workspace: noopWorkspace,
        teamMembers: undefined,
        emit: (chunk) => {
          agentTools.emit('model.token', { token: chunk, intentId: intent.id });
        },
        log: (msg: string) => console.log(`  [agent:${agentDef.name}] ${msg}`),
        env: process.env as Record<string, string | undefined>,
      });

      const content = typeof result === 'string' ? result : result.content;
      return {
        success: true,
        summary: content,
        data: content,
        evidence: { sources: [], confidence: 0.9, reasoning: 'Custom handler execution' },
        durationMs: Date.now() - startTime,
      };
    }

    // Default: Use LLM completion with the agent's instructions + tools
    const fullInstructions = agentDef.instructions;
    const userMessage = intent.goal;

    // ─── DYNAMIC INSTRUCTIONS (opt-in via agent config) ─────────────────
    // Only activates when the agent has dynamicInstructions: true
    // This is Aura-specific optimization — other developers may not want it
    let systemPrompt: string;
    if ((agentDef as any).dynamicInstructions) {
      const sections = parseInstructions(fullInstructions || '');
      systemPrompt = sections.length > 1
        ? selectInstructions(sections, userMessage, { maxSections: 5, fallbackToFull: true })
        : (fullInstructions || '');
    } else {
      systemPrompt = fullInstructions || '';
    }
    // ─── EXECUTION ─────────────────────────────────────────────────────
    const now = new Date();
    const dateContext = `\n\n[SYSTEM CONTEXT]\nCurrent date: ${now.toISOString().split('T')[0]} (${now.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })})\nCurrent time: ${now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}\nYear: ${now.getFullYear()}\n`;
    const agentToolNames = agentDef.tools || [];
    let response: string = '';

    // ─── BATCH MODE: For multi-step action tasks ─────────────────────
    const loopConfig = (agentDef as any).loop;
    const isActionTask = loopConfig?.enabled && isComplexTask(userMessage);

    if (isActionTask) {
      const batchPrompt = `${systemPrompt}${dateContext}

[BATCH TASK MODE]
The user wants you to perform a multi-step batch operation.
IMPORTANT: Call tools MULTIPLE TIMES in sequence to complete ALL items.
Do NOT stop after one tool call. Keep calling tools until the ENTIRE task is done.
After processing all items, provide a final summary of what was done.

User: ${userMessage}`;

      try {
        response = await agentTools.completeWithTools(batchPrompt, agentToolNames);
        console.log(`  [batch:${agentDef.name}] Batch task completed`);
      } catch (err: any) {
        console.error(`  [batch:${agentDef.name}] Batch execution failed: ${err.message}`);
        response = '';
      }
    }

    // ─── SINGLE-PASS MODE (default): One LLM call with tools ─────────
    if (!response) {
    const fullPrompt = `${systemPrompt}${dateContext}\nUser: ${userMessage}`;
    if (agentToolNames.length > 0) {
      // Use tool-calling completion with error recovery
      try {
        response = await agentTools.completeWithTools(fullPrompt, agentToolNames);
      } catch (err: any) {
        console.error(`  [agent:${agentDef.name}] Tool-calling failed: ${err.message}. Retrying without tools...`);
        // Retry 1: Try again (could be a transient error)
        try {
          response = await agentTools.completeWithTools(fullPrompt, agentToolNames);
        } catch (retryErr: any) {
          console.error(`  [agent:${agentDef.name}] Retry failed. Falling back to simple completion.`);
          // Retry 2: Fall back to completion without tools
          try {
            const fallbackPrompt = `${fullPrompt}\n\n[NOTE: Tools are temporarily unavailable. Answer the user's question as best you can from your knowledge and the conversation context. If you needed to use a tool, explain what you would have done and ask the user to try again later.]`;
            response = await agentTools.complete(fallbackPrompt);
          } catch (finalErr: any) {
            // Final fallback: return a helpful error message
            response = `I'm having trouble processing your request right now (${err.message}). Could you try again in a moment? If the issue persists, check that the backend server is running properly.`;
          }
        }
      }
    } else {
      // Simple completion (no tools) with retry
      try {
        response = await agentTools.complete(fullPrompt);
      } catch (err: any) {
        console.error(`  [agent:${agentDef.name}] Completion failed: ${err.message}. Retrying...`);
        try {
          response = await agentTools.complete(fullPrompt);
        } catch {
          response = `I'm having trouble connecting right now. Please try again in a moment.`;
        }
      }
    }
    } // end if (!response) — single-pass mode

    return {
      success: true,
      summary: response,
      data: response,
      evidence: {
        sources: [],
        confidence: 0.85,
        reasoning: 'LLM completion with agent instructions',
      },
      durationMs: Date.now() - startTime,
    };
  };
}

// ─── Trigger Scheduler (Autonomous Background Tasks) ─────────────────────────

/**
 * Starts the triggers from triggers/ and from agents' `schedule` and `triggers` fields.
 * An event can be a cron expression ("0 9 * * *" or "cron:..."), an interval
 * ("schedule.5m"), or an event pattern ("deploy.failed", "webhook.alert.*") matched
 * against the kernel's event bus. Each firing submits the goal to the trigger's agent.
 */
function startTriggerScheduler(
  triggers: Array<{
    name: string; event: string; agent: string; goal: string; priority?: string; cooldown?: number;
    enabled?: boolean; when?: () => boolean | Promise<boolean>;
  }>,
  kernel: KernovaKernel,
  agentRouteMap: Map<string, string>,
  agentBudgets: AgentBudgets,
): () => void {
  const lastFired = new Map<string, number>();
  // A trigger doesn't fire again while its previous run is going (so it can't react to its own events)
  const running = new Set<string>();
  const timers: LongTimer[] = [];
  const subscriptions: string[] = [];

  const fire = async (trigger: (typeof triggers)[number], defaultCooldown: number, label: string) => {
    if (running.has(trigger.name)) return;
    const last = lastFired.get(trigger.name) || 0;
    if (Date.now() - last < (trigger.cooldown || defaultCooldown)) return;

    // when() decides at each firing whether the run is wanted (settings, quiet hours, ...);
    // a skipped firing doesn't start the cooldown
    if (trigger.when) {
      try {
        if (!(await trigger.when())) return;
      } catch (err) {
        console.error(`  [${label}] ✗ ${trigger.name}: when() failed, skipping:`, (err as Error).message);
        return;
      }
    }
    lastFired.set(trigger.name, Date.now());

    const defId = agentRouteMap.get(trigger.agent);
    if (!defId) {
      console.warn(`  [trigger] Agent "${trigger.agent}" not found for trigger "${trigger.name}"`);
      return;
    }

    console.log(`  [${label}] Firing: ${trigger.name}`);
    running.add(trigger.name);
    try {
      agentBudgets.begin(trigger.agent);
      const { usage } = await kernel.models.measureUsage(() => submitInContext(kernel, {
        goal: trigger.goal,
        intentType: 'action',
        priority: (trigger.priority as 'critical' | 'high' | 'medium' | 'low') || 'medium',
        owner: 'system',
        metadata: {
          triggerName: trigger.name,
          triggerEvent: trigger.event,
          autonomous: true,
          threadId: `trigger_${trigger.name}`,
          targetAgent: defId,
          agentRoute: trigger.agent,
        },
      }));
      agentBudgets.record(trigger.agent, usage);
      console.log(`  [${label}] ✓ ${trigger.name} completed`);
    } catch (err) {
      console.error(`  [${label}] ✗ ${trigger.name} failed:`, (err as Error).message);
    } finally {
      // Events the run caused may still be in flight; ignore them too
      setTimeout(() => running.delete(trigger.name), 0);
    }
  };

  for (const trigger of triggers) {
    if (trigger.enabled === false) {
      console.log(`  ⏸ Trigger: "${trigger.name}" is disabled`);
      continue;
    }

    // Cron expression (contains spaces = 5 fields, or starts with @ or cron:)
    if (trigger.event.includes(' ') || trigger.event.startsWith('@') || trigger.event.startsWith('cron:')) {
      const cronExpr = trigger.event.startsWith('cron:') ? trigger.event.slice(5).trim() : trigger.event;
      console.log(`  ⏰ Trigger: "${trigger.name}" → cron: ${cronExpr}`);
      // Check every minute if the cron expression matches
      timers.push(setLongInterval(() => {
        if (cronMatches(cronExpr)) void fire(trigger, 60_000, 'trigger:cron');
      }, 60_000));
      continue;
    }

    // Interval ("schedule.5m")
    const intervalMs = parseEventInterval(trigger.event);
    if (intervalMs > 0) {
      console.log(`  ⏰ Trigger: "${trigger.name}" → every ${formatInterval(intervalMs)}`);
      // setInterval fires intervals over ~24.8 days (schedule.30d) constantly; this doesn't
      timers.push(setLongInterval(() => void fire(trigger, intervalMs, 'trigger'), intervalMs));
      continue;
    }

    // Event pattern on the kernel's event bus
    console.log(`  ⚡ Trigger: "${trigger.name}" → on ${trigger.event}`);
    subscriptions.push(kernel.events.subscribe([trigger.event], () => void fire(trigger, 1000, 'trigger:event')));
  }

  return () => {
    timers.forEach(timer => timer.cancel());
    subscriptions.forEach(id => kernel.events.unsubscribe(id));
  };
}

/**
 * Generate an embedding vector using the kernel's model router.
 * Routes to whatever provider supports embeddings (OpenAI, Gemini, Ollama).
 * Falls back to OpenAI API directly if kernel not available.
 * Returns null if no provider is available or request fails.
 */
async function generateEmbedding(text: string, kernelRef?: any): Promise<number[] | null> {
  // Try kernel's model router first (provider-agnostic)
  if (kernelRef?.models?.embed) {
    try {
      const embedding = await kernelRef.models.embed(text.slice(0, 8000));
      if (embedding?.length > 0) return embedding;
    } catch {
      // Fall through to direct API call
    }
  }

  // Fallback: direct OpenAI API call (works with OPENAI_BASE_URL override too)
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;

  const baseUrl = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';

  try {
    const res = await fetch(`${baseUrl}/embeddings`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: process.env.EMBEDDING_MODEL || 'text-embedding-3-small',
        input: text.slice(0, 8000),
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (res.ok) {
      const data = await res.json() as any;
      return data.data?.[0]?.embedding || null;
    }
  } catch {
    // Embedding generation failed — non-critical
  }
  return null;
}

/**
 * Parse event pattern to interval in milliseconds.
 * Supports: schedule.5m, schedule.1h, schedule.12h, schedule.24h, schedule.weekly
 */
/** gateway.rateLimit.window: "30s", "1m", "1h", or a number of seconds */
function parseWindow(window: string): number {
  const value = parseInt(window, 10);
  if (window.endsWith('h')) return value * 3_600_000;
  if (window.endsWith('m')) return value * 60_000;
  return value * 1000;
}

function parseEventInterval(event: string): number {
  if (!event.startsWith('schedule.')) return 0;
  const value = event.replace('schedule.', '');

  if (value === 'weekly') return 7 * 24 * 60 * 60 * 1000;

  const match = value.match(/^(\d+)(m|h|d|s)$/);
  if (!match) {
    // Try as hours (e.g., "24h")
    if (value.endsWith('h')) return parseInt(value) * 3600000;
    if (value.endsWith('m')) return parseInt(value) * 60000;
    return 0;
  }

  const num = parseInt(match[1]);
  switch (match[2]) {
    case 's': return num * 1000;
    case 'm': return num * 60000;
    case 'h': return num * 3600000;
    case 'd': return num * 86400000;
    default: return 0;
  }
}

function formatInterval(ms: number): string {
  if (ms >= 86400000) return `${ms / 86400000}d`;
  if (ms >= 3600000) return `${ms / 3600000}h`;
  if (ms >= 60000) return `${ms / 60000}m`;
  return `${ms / 1000}s`;
}

// ─── Remote Agent Execution ──────────────────────────────────────────────────

/**
 * Execute a remote agent call via KAP.
 *
 * Resolution order:
 * 1. If defineRemoteAgent has endpoint + auth → call directly (external agent)
 * 2. Otherwise → route through Kernova Cloud proxy using the project's API key
 *    (the same key from `kernova login` — no extra keys needed)
 *
 * For Kernova Cloud agents: the developer clicks "Connect" in the dashboard,
 * and `ctx.askRemote()` just works. Kernova Cloud uses the project's identity
 * to look up the connection and proxy the request.
 */
async function executeRemoteAgentCall(
  projectRoot: string,
  agentName: string,
  input: string,
  options?: { capability?: string; params?: Record<string, unknown>; timeout?: number },
): Promise<string> {
  // Load remote agent definitions
  const remoteAgents = await discoverRemoteAgents(projectRoot);
  const remoteDef = remoteAgents.find(r => r.name === agentName);

  // If we have a direct endpoint + auth (external non-Kernova agent), call directly
  if (remoteDef?.endpoint && remoteDef.auth?.token) {
    return await callRemoteAgentDirect(
      { name: remoteDef.name, endpoint: remoteDef.endpoint, auth: remoteDef.auth },
      input,
      options,
    );
  }

  // Otherwise, route through Kernova Cloud proxy
  // Auth: use the project's KERNOVA_API_KEY (from `kernova login` or dashboard env)
  // Kernova Cloud identifies the calling project and checks its connections
  const cloudUrl = process.env.KERNOVA_CLOUD_URL || 'https://www.kernovacloud.com';
  const projectApiKey = process.env.KERNOVA_API_KEY || process.env.KERNOVA_PROJECT_KEY;

  if (projectApiKey) {
    return await callRemoteAgentViaProxy(cloudUrl, projectApiKey, agentName, input, options);
  }

  // No API key at all — give helpful error
  return `[Cannot reach remote agent "${agentName}". Either:\n` +
    `  1. Connect via Kernova Cloud dashboard (recommended — no keys needed)\n` +
    `  2. Set KERNOVA_API_KEY in your environment (from kernova login)\n` +
    `  3. Use defineRemoteAgent() with endpoint + auth for external agents]`;
}

/**
 * Call a remote agent directly (when endpoint + auth are provided)
 */
async function callRemoteAgentDirect(
  remoteDef: { name: string; endpoint: string; auth: { type: string; token?: string; headerName?: string } },
  input: string,
  options?: { capability?: string; params?: Record<string, unknown>; timeout?: number },
): Promise<string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Agent-Protocol': 'kap/1.0',
  };

  // Set auth header
  if (remoteDef.auth.type === 'api-key' && remoteDef.auth.token) {
    headers[remoteDef.auth.headerName || 'X-API-Key'] = remoteDef.auth.token;
  } else if ((remoteDef.auth.type === 'bearer' || remoteDef.auth.type === 'oauth2') && remoteDef.auth.token) {
    headers['Authorization'] = `Bearer ${remoteDef.auth.token}`;
  }

  const body = {
    id: `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    protocol: 'kap/1.0',
    from: { id: 'local', name: 'Local Agent', organization: 'self' },
    capability: options?.capability || 'ask',
    input,
    params: options?.params,
    timeout: options?.timeout || 30000,
    timestamp: new Date().toISOString(),
  };

  try {
    const res = await fetch(remoteDef.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(options?.timeout || 30000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return `[Error from ${remoteDef.name}: HTTP ${res.status} — ${errText || res.statusText}]`;
    }

    const response = await res.json() as any;
    return response.output || response.data || JSON.stringify(response);
  } catch (err: any) {
    return `[Failed to reach ${remoteDef.name}: ${err.message}]`;
  }
}

/**
 * Call a remote agent via Kernova Cloud's proxy (registry-authenticated)
 */
async function callRemoteAgentViaProxy(
  cloudUrl: string,
  connectionToken: string,
  agentName: string,
  input: string,
  options?: { capability?: string; params?: Record<string, unknown>; timeout?: number },
): Promise<string> {
  const body = {
    capability: options?.capability || 'ask',
    input,
    params: options?.params,
    context: { agentName },
  };

  try {
    const res = await fetch(`${cloudUrl}/api/kap/proxy`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${connectionToken}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(options?.timeout || 30000),
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({ error: { message: res.statusText } })) as any;
      return `[KAP Proxy Error: ${errData.error?.message || res.statusText}]`;
    }

    const response = await res.json() as any;

    if (response.status === 'error') {
      return `[Remote agent error: ${response.error?.message || 'Unknown error'}]`;
    }

    return response.output || response.data || JSON.stringify(response);
  } catch (err: any) {
    return `[Failed to reach Kernova Cloud proxy: ${err.message}]`;
  }
}

/**
 * Discover remote agent definitions from the filesystem.
 * Looks in: agents/remotes/, remotes/, src/agents/remotes/
 */
async function discoverRemoteAgents(projectRoot: string): Promise<Array<{
  name: string;
  endpoint?: string;
  discover?: boolean;
  auth: { type: string; token?: string; headerName?: string };
  timeout?: number;
}>> {
  const { existsSync, readdirSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { pathToFileURL } = await import('node:url');

  const dirs = [
    join(projectRoot, 'agents', 'remotes'),
    join(projectRoot, 'remotes'),
    join(projectRoot, 'src', 'agents', 'remotes'),
  ];

  const results: Array<any> = [];

  for (const dir of dirs) {
    if (!existsSync(dir)) continue;

    const files = readdirSync(dir).filter(
      (f: string) => f.endsWith('.ts') || f.endsWith('.js') || f.endsWith('.mts') || f.endsWith('.mjs'),
    );

    for (const file of files) {
      try {
        const filePath = join(dir, file);
        const fileUrl = pathToFileURL(filePath).href;
        const mod = await import(fileUrl);
        const def = mod.default || mod;

        if (def && def.name && def.auth) {
          results.push(def);
        }
      } catch {
        // Skip files that fail to load
      }
    }
  }

  return results;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function matchRoute(routes: RouteHandler[], method: string, url: string) {
  const pathname = url.split('?')[0];

  for (const route of routes) {
    if (route.method !== method) continue;
    const match = pathname.match(route.pattern);
    if (match) {
      return { handler: route.handler, match };
    }
  }
  return null;
}

function parseBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        resolve({});
      }
    });
  });
}

function sendJson(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Parse a TTL string like '7d', '30d', '24h' into seconds.
 */
function parseTtl(ttl: string): number {
  const match = ttl.match(/^(\d+)(s|m|h|d)$/);
  if (!match) return 3600;

  const value = parseInt(match[1]);
  const unit = match[2];

  switch (unit) {
    case 's': return value;
    case 'm': return value * 60;
    case 'h': return value * 3600;
    case 'd': return value * 86400;
    default: return 3600;
  }
}

/**
 * Detect if a message is a complex action task that REQUIRES multiple steps.
 * Only returns true for explicit commands that need iterative execution.
 *
 * TRIGGERS LOOP (multi-step action commands):
 *   "reply to all unread emails" — needs: search → read → reply × N
 *   "set up a project on GitHub with 3 milestones" — needs: create repo → issues × N
 *   "archive all newsletters from this week" — needs: search → archive × N
 *   "clean up my inbox" — needs: scan → categorize → archive/delete × N
 *
 * DOES NOT TRIGGER LOOP (single-pass is fine):
 *   "what are my health goals" — just recall from memory
 *   "help me plan my week" — delegate to productivity specialist
 *   "what's the weather" — one tool call
 *   "send an email to John" — one tool call
 *   "hi / thanks / what's my name" — conversation
 */
function isComplexTask(message: string): boolean {
  const lower = message.toLowerCase().trim();

  // Short messages NEVER need a loop
  if (lower.length < 20) return false;
  if (lower.split(/\s+/).length <= 4) return false;

  // Questions are NOT action tasks (they're recall/delegation)
  if (lower.startsWith('what') || lower.startsWith('how') || lower.startsWith('why') ||
      lower.startsWith('when') || lower.startsWith('where') || lower.startsWith('who') ||
      lower.startsWith('can you') || lower.startsWith('do you') || lower.startsWith('tell me')) {
    return false;
  }

  // Batch/iterative action patterns — these genuinely need multiple steps
  const batchPatterns = [
    /\b(reply|respond)\s+(to\s+)?(all|every|each)\b/,
    /\b(archive|delete|trash|remove)\s+(all|every|each)\b/,
    /\b(check|process|go through)\s+(all|every|each|my)\s+(emails?|messages?|notifications?)\b/,
    /\b(clean\s*(up)?|organize)\s+(my\s+)?(inbox|emails?)\b/,
    /\bfor\s+each\s+(email|message|issue|notification)\b/,
    /\b(set\s+up|create)\s+.{5,}\s+(with|including)\s+\d+/,  // "set up X with 3 milestones"
    /\b(forward|send)\s+.+\s+to\s+(all|everyone|each)\b/,
    /\bmark\s+all\s+(as\s+)?(read|unread|spam)\b/,
    /\bbatch\s+(archive|delete|read)\b/,
  ];

  return batchPatterns.some(pattern => pattern.test(lower));
}
