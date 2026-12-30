/**
 * Framework configuration types.
 */

import type { KernelConfig, ModelApiOptions, SkillScriptOptions } from '@kernova/core';

export interface ModelConfig {
  /**
   * Model provider (openai, anthropic, etc.), or "free": the free models of the providers you have
   * keys for (GROQ_API_KEY, GEMINI_API_KEY, …), best first, each falling back to the next
   */
  provider: string;
  /** Model identifier. With provider "free": "smart" (default), "fast", or "tools" */
  model: string;
  /** API key env variable name */
  apiKeyEnv?: string;
  /** Base URL override */
  baseUrl?: string;
  /**
   * Provider-specific settings: `{ endpoint }` for azure, `{ region, profile }` for bedrock,
   * `{ project, location, keyFile }` for vertex, `{ embeddingModel }` for most
   */
  options?: Record<string, unknown>;
  /**
   * Models to try, in order, when this one fails (rate limit, outage, bad key, used-up quota):
   * a name from `models`, "provider:model" (e.g. "freellmapi:auto"), or a model config.
   * Works for normal and streamed replies; a stream switches only before its first word.
   * KERNOVA_FALLBACKS (e.g. "freellmapi:auto") adds models to the end of every chain.
   */
  fallbacks?: Array<string | ModelConfig>;
}

/** What `auth.authenticate` gets to decide who is calling */
export interface AuthRequest {
  /** The bearer token, without "Bearer " (undefined when there's none) */
  token?: string;
  headers: Record<string, string | string[] | undefined>;
  clientIp?: string;
}

/** A signed-in user: `id` is what their threads are stored under */
export interface AuthUser {
  id: string;
  [key: string]: unknown;
}

/**
 * Sign-in for apps with several users (mobile apps, public sites). With `auth` set:
 * - every request must come from a user `authenticate` accepts (or with KERNOVA_API_KEY, for
 *   your own servers, which may then act for a user they name in `user`)
 * - each user sees and continues only their own conversations
 * - the user an agent's middleware and tools get is that signed-in user, never one the request
 *   names for itself
 */
export interface AuthConfig {
  /** The user a request's token belongs to, or null to reject it. Throwing counts as null */
  authenticate: (request: AuthRequest) => AuthUser | null | undefined | Promise<AuthUser | null | undefined>;
  /**
   * Turn away requests without a user (default true). With false, they run as anonymous and
   * share the conversations that have no owner
   */
  required?: boolean;
}

/**
 * @deprecated Nothing reads these settings, and `defineConfig` warns about each one. Kernova Cloud
 * chooses the server; domains, variables and scaling are set in the dashboard, with `kernova env`,
 * or in kernova.json. Will be removed in the next major version.
 */
export interface DeployConfig {
  /** @deprecated Not used: Kernova Cloud chooses the server */
  region?: string;
  /** @deprecated Not used: add domains in the dashboard */
  domain?: string;
  /** @deprecated Not used: set variables in the dashboard or with `kernova env` */
  env?: Record<string, string>;
  /** @deprecated Not used: set the most copies in the dashboard or kernova.json `"scale": { "max": N }` */
  scale?: {
    minInstances?: number;
    maxInstances?: number;
    concurrency?: number;
  };
}

export interface KernovaFrameworkConfig {
  /** Project name */
  name: string;
  /** Project version */
  version?: string;
  /** Sign-in: who each request comes from, so users see only their own conversations */
  auth?: AuthConfig;
  /** Default model configuration */
  model?: ModelConfig;
  /** Additional model configurations by name */
  models?: Record<string, ModelConfig>;
  /** Memory defaults */
  memory?: {
    /** Memory system version: 1 (default/legacy) or 2 (new three-layer architecture) */
    version?: 1 | 2;
    /** Provider type: 'local' (default, SQLite), 'sqlite', 'postgres', 'memory', 'redis', 'pinecone', 'supabase', 'custom'. 'cloud' does not exist (accepted for older configs, with a warning) */
    provider?: 'sqlite' | 'postgres' | 'memory' | 'redis' | 'pinecone' | 'supabase' | 'custom' | 'local' | 'cloud';
    /** Connection URL (for postgres, redis, supabase) */
    url?: string;
    /** API key (for pinecone, external providers) */
    apiKey?: string;
    /** Embedding model for vector search */
    embeddingModel?: string;
    /** Table/collection name (default: 'memories') */
    table?: string;
    /** Schema name (postgres only, default: 'public') */
    schema?: string;
    /** Custom adapter path, import, or adapter type for v2 ('postgres', 'sqlite', 'memory') */
    adapter?: string;
    /** Vector dimensions for v2 (default: 1536) */
    vectorDimensions?: number;
    /** Enable vector search (requires embedding model + supported provider) */
    vectorSearch?: boolean;
    /** Auto-recall memories and inject into prompt (default: true) */
    autoRecall?: boolean;
    /** Auto-save personal info to memory (default: false — opt-in) */
    autoSave?: boolean;
    /**
     * Memories belong to the user who saved them, and are recalled only for that user. Memories with
     * no user (saved before per-user memory, or by requests with no signed-in user) are shared:
     * recalled for everyone while this is true (the default), never for signed-in users when false.
     */
    shared?: boolean;
    /** Number of conversation messages to include as context (default: 20, 0 = none) */
    contextMessages?: number;
    /** Path to SQLite database file (for sqlite adapter) */
    path?: string;
    /** Default namespace (v2, default: 'default') */
    defaultNamespace?: string;
    /** Retrieval scoring weights (v2) */
    scoring?: {
      similarityWeight?: number;
      recencyWeight?: number;
      frequencyWeight?: number;
      relevanceWeight?: number;
      recencyHalfLife?: number;
    };
    /** Auto-compaction settings (v2) */
    compaction?: {
      enabled?: boolean;
      threshold?: number;
      keepRecent?: number;
    };
    /** Embedding configuration (v2) */
    embedding?: {
      model?: string;
      dimensions?: number;
      baseUrl?: string;
      apiKeyEnv?: string;
    };
    /** Lifecycle hooks (v2) */
    hooks?: Record<string, (...args: any[]) => Promise<any>>;
    /** Additional provider-specific options */
    options?: Record<string, unknown>;
  };
  /** @deprecated Not used; see DeployConfig */
  deploy?: DeployConfig;
  /** Gateway configuration */
  gateway?: {
    /** Enable OpenAI-compatible endpoint */
    openaiCompat?: boolean;
    /** CORS origins */
    cors?: string[];
    /** Rate limiting */
    rateLimit?: {
      requests: number;
      window: string;
    };
    /**
     * The model API under /models: the app's models, free ones included, in the OpenAI, Anthropic,
     * Gemini and Ollama formats, plus speech, transcription and images. For the app's own servers
     * (KERNOVA_API_KEY), so its web side can transcribe or draw with the app's providers. Off by default
     */
    models?: boolean | ModelApiOptions;
    /** Enable WebSocket server alongside HTTP */
    websocket?: boolean | {
      enabled: boolean;
      port?: number;
      path?: string;
      heartbeatInterval?: number;
    };
  };
  /** Plugins to load */
  plugins?: string[];
  /**
   * Built-in tools (http-fetch, date-time, ...). shell-exec, code-eval, file-read, file-write and
   * database-query are off unless listed in `enabled`. The sandbox defaults to kernova-data/workspace.
   */
  builtInTools?: KernelConfig['builtInTools'];
  /** Which tools agents may call: allow/deny lists of tool IDs (e.g. "shell-exec") */
  toolPolicy?: KernelConfig['toolPolicy'];
  /**
   * Self-reflection: an extra model call grades each answer and regenerates weak ones
   * (default: off). Agents can turn it on for themselves with `reflection`.
   */
  reflection?: KernelConfig['reflection'];
  /**
   * Free safety checks for every agent: what users send is checked for sexual content, hate,
   * harassment, self-harm, violence and illicit activity, and refused when flagged. Uses the
   * free moderation services the app has keys for (OpenAI's, Mistral's, or Groq's safety model).
   * `true`, or options; an agent's own `safety` overrides it.
   */
  safety?: boolean | import('../server/safety.js').SafetyOptions;
  /**
   * Agent Skills (SKILL.md folders under skills/). Scripts in skill folders can only be read
   * unless `scripts.enabled` is true; they then run with this app's permissions, so enable it
   * only for skills you wrote or have read. Scripts start in kernova-data/workspace by default.
   */
  skills?: {
    scripts?: SkillScriptOptions;
  };
  /** Frontend framework config */
  app?: {
    /** Framework: 'next' | 'react' | 'none' */
    framework?: 'next' | 'react' | 'none';
    /** Port for dev server */
    port?: number;
  };
}
