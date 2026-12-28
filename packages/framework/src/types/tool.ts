/**
 * Tool definition types for custom tools.
 */

export type ToolParameterType = 'string' | 'number' | 'boolean' | 'array' | 'object';

export interface ToolParameter {
  type: ToolParameterType;
  description: string;
  /** The model must provide it (checked before `execute` runs) */
  required?: boolean;
  /** Used when the model leaves it out */
  default?: unknown;
  /** The only values allowed (for strings); the model is told, and other values are refused */
  enum?: readonly string[];
  /** For arrays: the type of each item (default: string) */
  items?: { type: ToolParameterType };
}

export type ToolParameters = Record<string, ToolParameter>;

/** The TypeScript type of one parameter's value */
type ScalarValue<T extends ToolParameterType> =
  T extends 'string' ? string
    : T extends 'number' ? number
      : T extends 'boolean' ? boolean
        : T extends 'array' ? unknown[]
          : Record<string, unknown>;

export type ToolParameterValue<P extends ToolParameter> =
  P['type'] extends 'string'
    ? P['enum'] extends readonly string[] ? P['enum'][number] : string
    : P['type'] extends 'array'
      ? Array<P['items'] extends { type: infer I extends ToolParameterType } ? ScalarValue<I> : string>
      : ScalarValue<P['type']>;

/** Parameters that always have a value in `execute`: required ones, and ones with a default */
type PresentKeys<P extends ToolParameters> = {
  [K in keyof P]: P[K]['required'] extends true ? K : 'default' extends keyof P[K] ? K : never;
}[keyof P];

/**
 * The arguments `execute` receives for a parameter schema: required parameters (and ones with a
 * default) are always present, the rest are optional
 */
export type InferToolParams<P extends ToolParameters> =
  { [K in PresentKeys<P>]: ToolParameterValue<P[K]> } &
  { [K in Exclude<keyof P, PresentKeys<P>>]?: ToolParameterValue<P[K]> };

/**
 * Persistent storage for tools: JSON values under string keys, shared by all the app's tools.
 * Stored in PostgreSQL when the app has a database (`memory.url` or DATABASE_URL), otherwise in
 * `kernova-data/tool-store.json`. Prefix keys with your tool's name to keep them apart.
 */
export interface ToolStore {
  /** The value under `key`, or undefined */
  get<T = unknown>(key: string): Promise<T | undefined>;
  /** Saves a JSON-serializable value */
  set(key: string, value: unknown): Promise<void>;
  /** Removes `key`; true if it existed */
  delete(key: string): Promise<boolean>;
  /** Keys starting with `prefix` (all keys without one), sorted */
  list(prefix?: string): Promise<string[]>;
}

export interface ToolContext {
  /** Current user info */
  user?: { id: string; [key: string]: unknown };
  /** Thread ID of the conversation (`trigger_<name>` for trigger runs) */
  threadId?: string;
  /** The trigger that started this run, when a trigger did */
  trigger?: string;
  /**
   * True when no person asked for this run (a trigger or schedule). Use it to require
   * stronger permissions for actions taken on the agent's own initiative
   */
  autonomous?: boolean;
  /** Route of the agent that called the tool */
  agent?: string;
  /** Environment variables (from project secrets) */
  env: Record<string, string | undefined>;
  /** Log helper */
  log: (message: string) => void;
  /** Persistent key-value storage, shared by the app's tools */
  store: ToolStore;
}

export interface ToolDefinition<TParams extends Record<string, unknown> = Record<string, unknown>> {
  /** Tool name (used by agents to reference it) */
  name: string;
  /** Human-readable description (shown to the LLM) */
  description: string;
  /** Parameter schema */
  parameters: ToolParameters;
  /**
   * What people see while the tool runs ("Checking your calendar…"): text, or a function of the
   * arguments. Default: "Using <name>…"
   */
  status?: string | ((params: Record<string, unknown>) => string);
  /**
   * Execute the tool. Arguments are checked against `parameters` first: required ones are
   * present, defaults are filled in, numbers and booleans sent as text are converted, and enum
   * values are matched. When they don't fit, the model gets an error and `execute` isn't called
   */
  execute: (params: TParams, context: ToolContext) => Promise<unknown>;
  /** Optional rate limit (calls per minute) */
  rateLimit?: number;
  /** Whether this tool requires confirmation before executing */
  requiresConfirmation?: boolean;
}
