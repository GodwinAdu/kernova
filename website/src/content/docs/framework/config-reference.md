---
title: Configuration Reference
description: All options for kernova.config.ts explained.
---

The `kernova.config.ts` file at the root of your project configures the framework behavior.

## Full Example

```typescript
import { defineConfig } from '@kernova/framework/config';

export default defineConfig({
  // Required: project name (used as deploy slug)
  name: 'my-support-app',

  // Optional: version
  version: '1.0.0',

  // Default model for all agents
  model: {
    provider: 'openai',
    model: 'gpt-4o',
    apiKeyEnv: 'OPENAI_API_KEY',   // env var name (default)
  },

  // Additional named models (agents can reference by name)
  models: {
    fast: { provider: 'openai', model: 'gpt-4o-mini' },
    smart: { provider: 'anthropic', model: 'claude-sonnet-5-5' },
    local: { provider: 'ollama', model: 'llama3', baseUrl: 'http://localhost:11434' },
  },

  // Memory configuration
  memory: {
    provider: 'local',           // SQLite in kernova-data/ (see Memory for others)
    embeddingModel: 'text-embedding-3-small',
  },

  // API Gateway settings
  gateway: {
    openaiCompat: true,          // Enable /v1/chat/completions endpoint
    cors: ['*'],                 // Allowed origins (* = all)
    rateLimit: {
      requests: 100,             // Max requests...
      window: '1m',              // ...per this time window
    },
  },

  // Frontend framework
  app: {
    framework: 'next',           // 'next', 'react', or 'none'
    port: 3000,                  // Dev server port
  },

  // Plugins to load
  plugins: [],
});
```

## Options Reference

### `name` (required)

```typescript
name: 'my-app'
```

The project identifier. Used as:
- The deploy slug (`https://{name}.kernova.site`)
- Display name in the Kernova Cloud dashboard

Must be lowercase, alphanumeric with hyphens only.

---

### `version`

```typescript
version: '1.2.0'
```

Your app's version. Shown when the dev server starts, in the health endpoint's answer and by `kernova status`. Optional.

---

### `model`

```typescript
model: {
  provider: 'openai',     // 'openai' | 'anthropic' | 'gemini' | 'ollama' | ...
  model: 'gpt-4o',        // Model identifier
  apiKeyEnv: 'OPENAI_API_KEY',  // Which env var holds the API key (default: the provider's usual one)
  baseUrl: undefined,      // Override API base URL (for proxies/local models)
  options: undefined,      // Provider-specific settings (cloud platforms; see below)
  fallbacks: undefined,    // Models to try when this one fails: ['claude', 'freellmapi:auto']
}
```

`fallbacks` lists the models that answer, in order, when this one fails (rate limit, outage, bad key, used-up quota): a name from `models`, `"provider:model"`, or a model config. `KERNOVA_FALLBACKS` adds models to the end of every chain. See [Failover](/guides/providers/#failover).

This is the default model used by agents that don't specify their own. Without `model`, the first provider with an API key in the environment is used, with its own default model.

**Supported providers:** openai, anthropic, gemini (`google` works as an alias), deepseek, groq, mistral, cohere, xai, qwen, moonshot, zai, together, openrouter, huggingface, nvidia, fireworks, perplexity, cerebras, sambanova, freellmapi (free models through [FreeLLMAPI](/guides/providers/#free-models-with-freellmapi)); the cloud platforms azure, bedrock, and vertex; and the local servers ollama, lmstudio, vllm, llamacpp. Local servers need no key; set `baseUrl` if they don't run on their default port. Any other name with a `baseUrl` is treated as an OpenAI-compatible API. See [Model Providers](/guides/providers/) for each provider's environment variable.

```typescript
// Local model with Ollama
model: { provider: 'ollama', model: 'llama3.2', baseUrl: 'http://localhost:11434' }

// Cloud platforms: settings go in options (credentials come from the environment)
model: { provider: 'azure', model: 'my-gpt-deployment', options: { endpoint: 'https://my-resource.openai.azure.com' } }
model: { provider: 'bedrock', model: 'global.anthropic.claude-sonnet-4-5-20250929-v1:0', options: { region: 'us-east-1', profile: 'prod' } }
model: { provider: 'vertex', model: 'gemini-3-flash-preview', options: { project: 'my-project', location: 'global' } }
```

`options` by provider: azure `{ endpoint, apiVersion?, tenantId?, clientId?, managedIdentity? }`; bedrock `{ region, profile?, instanceMetadata?, embeddingModel?, additionalModelRequestFields? }`; vertex `{ project, location?, keyFile?, embeddingModel? }`; OpenAI-compatible APIs `{ embeddingModel?, reasoningFormat?, replayReasoning?, streamUsage? }`.

---

### `models`

Define multiple named models:

```typescript
models: {
  fast: { provider: 'openai', model: 'gpt-4o-mini' },
  smart: { provider: 'anthropic', model: 'claude-sonnet-5-5' },
}
```

Use in agents:
```typescript
defineAgent({
  model: 'fast', // ← references the named model
  // ...
});
```

An agent's `model` can also be a plain model ID (`model: 'gpt-4o-mini'`), which is sent to the default provider. Agents without `model` use the default.

---

### `auth`

Sign-in, for apps with several users (mobile apps, public sites):

```typescript
auth: {
  // The user a request's bearer token belongs to, or null to turn it away
  authenticate: async ({ token, headers, clientIp }) => {
    const session = await verifySession(token);
    return session ? { id: session.userId } : null;
  },
  required: true, // false: requests without a token run as anonymous
}
```

With `auth`, every request except `/health` must come from a user `authenticate` accepts, or carry `KERNOVA_API_KEY` (your own servers, which may act for a user by naming them in `user`). Each user sees and continues only their own conversations, and agents, middleware, and tools get the signed-in user as `ctx.user`. Admin routes (memory, tasks, logs, metrics) need `KERNOVA_API_KEY`. Without `auth`, the server is single-tenant, as before. See [Signed-in users](/guides/expo/#signed-in-users).

---

### `memory`

```typescript
memory: {
  provider: 'local',                    // SQLite (the default)
  embeddingModel: 'text-embedding-3-small', // For vector search
}
```

- `local` — Uses SQLite + FTS5. Data stored in `kernova-data/` directory. On Kernova Cloud this folder is kept on a volume, so it survives deploys and restarts (on the app's first copy only).
- Other stores are described in [Memory](/framework/memory/).

There is no `cloud` memory provider. An older config that says `provider: 'cloud'` still loads, uses SQLite, and prints a warning.

---

### `gateway`

```typescript
gateway: {
  openaiCompat: true,    // Serve /v1/chat/completions (drop-in OpenAI replacement)
  cors: ['https://myapp.com', 'http://localhost:3000'],
  rateLimit: {
    requests: 100,
    window: '1m',        // '30s', '1m', '5m', '1h'
  },
  models: true,          // Serve the model API under /models (off by default)
}
```

---

### `deploy` (not used)

Nothing reads `deploy`. Kernova Cloud chooses the server and scales your app by itself. Set the rest where it takes effect:

| Instead of | Use |
|---|---|
| `deploy.region` | Nothing to set: Kernova Cloud chooses the server |
| `deploy.scale` | The project's **Settings → Scaling** in the dashboard, or `"scale": { "max": N }` in `kernova.json` |
| `deploy.domain` | The project's **Domains** tab |
| `deploy.env` | The project's **Environment** tab, or `kernova env` |

An older config that still has `deploy` loads as before and prints a warning for each setting.

---

### `app`

```typescript
app: {
  framework: 'next',  // 'next' | 'react' | 'none'
  port: 3000,         // Dev server port
}
```

- `next` — Uses Next.js 16 for the frontend
- `react` — Uses Vite + React (lighter, no SSR)
- `none` — No frontend, agents only

---

### `plugins`

```typescript
plugins: ['my-kernova-plugin']
```

npm packages whose default export is a Kernova plugin (`{ id, name, version, type, tools }`, as passed to `kernel.plugins.register()`). Their tools are registered at startup; list them in an agent's `tools` to use them. A package that fails to load is logged and skipped.

---

### `builtInTools`

```typescript
builtInTools: {
  enabled: ['http-fetch', 'date-time', 'file-read'], // default: the safe tools
  sandboxDir: './workspace',                           // default: kernova-data/workspace
  httpFetch: { allowPrivateNetwork: false },
}
```

Kernova's built-in tools. `http-fetch`, `date-time`, `json-parse`, `math-eval`, `regex-match`, and `image-describe` are on by default. `shell-exec`, `code-eval`, `file-read`, `file-write`, and `database-query` run code or touch files, so they're off unless listed in `enabled`. See [Built-in Tools](/guides/built-in-tools) for every option.

---

### `toolPolicy`

```typescript
toolPolicy: { deny: ['shell-exec', 'github_delete_*'] }
```

Allow/deny lists of tool IDs (`*` globs work) applied to every agent, including MCP and plugin tools.

---

### `skills`

```typescript
skills: {
  scripts: {
    enabled: true,          // default: false (scripts can be read, not run)
    workDir: './workspace', // default: the builtInTools sandbox (kernova-data/workspace)
    timeoutMs: 30000,       // default and maximum per run
    env: { API_URL: '...' } // extra variables; the host environment is not passed through
  },
}
```

Settings for [Agent Skills](/framework/skills) (`SKILL.md` folders). Scripts in skill folders run with your app's permissions, so they're off unless you enable them: do that only for skills you wrote or have read.

---

### Gateway notes

- `gateway.rateLimit` limits requests per caller: the request body's `user.id`, or the client IP when there's none
- `gateway.openaiCompat` serves `POST /v1/chat/completions`. The request's `model` picks the agent by route (default: the first agent). The reply comes back in one piece, also when `stream: true`
- `gateway.models` serves the [model API](/guides/gateway/#model-api-the-apps-models-for-other-tools) on the agent server: the app's models in the OpenAI, Anthropic, Gemini and Ollama formats, plus speech, transcription and images. It's for the app's own servers, so it needs `KERNOVA_API_KEY` when one is set (and an admin under sign-in). `true`, or `{ formats, maxBodyBytes }`

---

### `reflection`

```typescript
reflection: { enabled: true, threshold: 0.7, maxAttempts: 2 }
```

Self-reflection: after each answer, an extra model call grades it and answers scoring below `threshold` are regenerated (up to `maxAttempts` times). Off by default, because it adds at least one model call per answer. An agent can turn it on or off for itself with its own `reflection` field. Streamed answers (`/agents/:name/stream`) aren't graded, because they've already been sent.

### `safety`

```typescript
safety: true
// or
safety: { input: true, output: true, categories: ['hate', 'harassment'], message: 'Please keep it friendly.', onError: 'allow' }
```

Free safety checks for every agent. What users send is checked for sexual content (and any involving minors), hate, harassment, self-harm, violence and illicit activity; a flagged message is refused with `400` and `message`, before the agent runs. Off by default. An agent's own `safety` field overrides it (`false` turns it off for that agent).

| Option | Default | |
|---|---|---|
| `input` | `true` | Check what users send |
| `output` | `false` | Check answers too; a flagged answer is replaced by `outputMessage`. Streamed answers are already sent, so only answers that aren't streamed are checked |
| `categories` | all | Which of `sexual`, `sexual/minors`, `hate`, `harassment`, `self-harm`, `violence`, `illicit` count |
| `message`, `outputMessage` | a plain notice | What the user sees |
| `onError` | `'allow'` | When no check service answers: `'allow'` lets the message through (logged once), `'block'` refuses it with `503` |

The checks are free with any of these keys, tried in this order: `OPENAI_API_KEY` (OpenAI's moderation endpoint costs nothing), `MISTRAL_API_KEY` (Mistral's moderation is listed as free), `GROQ_API_KEY` (Groq's `gpt-oss-safeguard-20b` safety model, on its free tier). Each refusal is a `governance.safety.flagged` event with the agent, the categories and the service, never the text. In code: `createFreeModeration().check(text)` from `@kernova/core`.
