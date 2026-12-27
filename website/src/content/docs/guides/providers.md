---
title: Model Providers
description: Use 26 cataloged AI providers, including Azure OpenAI, AWS Bedrock, and Google Vertex AI, with structured output, reasoning, prompt caching, and multimodal input.
---

Kernova is **model-agnostic**. Your application code doesn't change when you switch providers. Set an environment variable — that's it.

## Why This Matters

- **No vendor lock-in** — Switch from OpenAI to Anthropic by changing one env var
- **Cost optimization** — Use cheap models for simple tasks, expensive for complex
- **Resilience** — If one provider is down, fall back automatically
- **Local development** — Use Ollama (free, offline) while coding
- **Future-proof** — New providers work without code changes

## Supported Providers

### Cloud APIs (API key required)

| Provider | ID | Variable | Default Model | Best For |
|----------|----|----------|---------------|----------|
| OpenAI | `openai` | `OPENAI_API_KEY` | gpt-4o (or `OPENAI_MODEL`) | General purpose, vision, audio, tool calling |
| Anthropic | `anthropic` | `ANTHROPIC_API_KEY` | claude-sonnet-5-5 | Long-form reasoning, code, documents |
| Google Gemini | `gemini` | `GEMINI_API_KEY` | gemini-flash-latest | Large context, audio and video |
| DeepSeek | `deepseek` | `DEEPSEEK_API_KEY` | deepseek-chat | Cost-effective reasoning |
| Groq | `groq` | `GROQ_API_KEY` | openai/gpt-oss-120b | Ultra-fast inference |
| Mistral | `mistral` | `MISTRAL_API_KEY` | mistral-large-latest | European data residency |
| xAI (Grok) | `xai` | `XAI_API_KEY` | grok-4-latest | Real-time information |
| Cohere | `cohere` | `COHERE_API_KEY` | command-a-03-2025 | RAG and search |
| Qwen (Alibaba Cloud) | `qwen` | `DASHSCOPE_API_KEY` | qwen-plus | Qwen models, hybrid thinking |
| Moonshot (Kimi) | `moonshot` | `MOONSHOT_API_KEY` | kimi-k3.1-pro | Long context, agentic tool use |
| Z.ai (GLM) | `zai` | `ZAI_API_KEY` | glm-5.3 | GLM models |
| Together AI | `together` | `TOGETHER_API_KEY` | openai/gpt-oss-120b | 100+ open models |
| OpenRouter | `openrouter` | `OPENROUTER_API_KEY` | Any model | Access everything through one API |
| Hugging Face | `huggingface` | `HF_TOKEN` | openai/gpt-oss-120b | Open models through Inference Providers |
| NVIDIA NIM | `nvidia` | `NVIDIA_API_KEY` | meta/llama-3.3-70b-instruct | NVIDIA-hosted open models |
| Fireworks | `fireworks` | `FIREWORKS_API_KEY` | gpt-oss-120b | Fast open-model inference |
| Perplexity | `perplexity` | `PERPLEXITY_API_KEY` | sonar | Search-augmented responses |
| Cerebras | `cerebras` | `CEREBRAS_API_KEY` | gpt-oss-120b | Ultra-fast inference |
| SambaNova | `sambanova` | `SAMBANOVA_API_KEY` | Meta-Llama-3.3-70B-Instruct | Fast inference |
| Cloudflare Workers AI | `cloudflare` | `CLOUDFLARE_AI_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` | @cf/openai/gpt-oss-120b | Free daily allowance, open models |
| FreeLLMAPI | `freellmapi` | `FREELLMAPI_API_KEY` | auto | Free models: pools free tiers of many providers |

Aliases work too: `google` → `gemini`, `azure_openai` → `azure`, `vertex-ai` → `vertex`, `aws-bedrock` → `bedrock`, `dashscope` → `qwen`, `kimi` → `moonshot`, `glm` → `zai`, `freellm` → `freellmapi`.

Providers retire models regularly. When a default stops working, set the model explicitly with `models: { default: { provider, model } }`, or call [`listModels()`](#listing-models) to see what's available.

### Free Models, Built In

`free` uses the free tiers of the providers you have keys for. Nothing else needs to run, and Kernova pays for nothing: the keys are yours, each from the provider's own sign-up page.

```typescript
export default defineConfig({
  model: { provider: 'free', model: 'smart' },
});
```

Or, without a config, `KERNOVA_MODEL=free` in `.env`. Requests go to the best free model first and fall back to the next when one is rate-limited, out of its daily allowance, or down (see [Failover](#failover)).

| Profile | Model | Order |
|---------|-------|-------|
| smart (default) | `free` or `free:smart` | Strongest first |
| fast | `free:fast` | Fastest first |
| tools | `free:tools` | Only models that call tools |
| vision | `free:vision` | Only models that see images (Gemini, Cloudflare, OpenRouter, Z.ai keys) |
| fusion | `free:fusion` | Three models answer, a fourth merges them |

**Fusion** (`free:fusion`) is for answers where quality matters more than speed or quota.
- **How it works:** up to three free models, from different providers where possible, answer the same request at once. The free chain then merges their answers into one: it keeps what's right in each, fixes mistakes, and drops what's wrong.
- **What it costs:** about four times the quota, and the time of the slowest answer plus the merge.
- **What comes back:**
  - `metadata.fusion` names the models that answered and the one that merged them.
  - Usage adds up every call.
  - Streamed, the merged answer comes as one piece.
- **When some fail:** the others still count. With one answer there's nothing to merge, and if no model merges, the strongest answer stands.
- **Requests with tools aren't fused,** since tool calls can't be merged: the free chain answers them.

Whatever the profile, a request only goes to models that can take it: requests with tools go to models that call tools, images to models that see, and long prompts to models with room for them. An agent can choose too (`model: 'free:fast'` in `defineAgent`), and `free` can back up a paid model: `fallbacks: ['free']` or `KERNOVA_FALLBACKS=free`.

The free providers, as checked on 2026-12-25 on each provider's pages:

| Provider | Key | Free allowance |
|----------|-----|----------------|
| Groq | `GROQ_API_KEY` | 10 requests a minute, 100 a day, 200,000 tokens a day per model |
| Cloudflare Workers AI | `CLOUDFLARE_AI_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` | 10,000 neurons a day (resets 00:00 UTC) |
| Google Gemini | `GEMINI_API_KEY` | Shown in AI Studio, per project (resets midnight Pacific) |
| OpenRouter | `OPENROUTER_API_KEY` | `:free` models: 20 a minute, 50 a day per account |
| Z.ai | `ZAI_API_KEY` | GLM-4.7 Flash, GLM-4.5 Flash and GLM-4.6V Flash (images) are free; limits show in Z.ai's console |
| SambaNova (not for production) | `SAMBANOVA_API_KEY` | 20 requests a minute and 20 a day per model, 200,000 tokens a day, while no payment method is linked |
| Cerebras (trial) | `CEREBRAS_API_KEY` | $5 of credits for 30 days |
| Cohere (trial) | `COHERE_API_KEY` | 1,000 calls a month, for trying things out |

**No key at all?** While you develop, an app with no AI key still answers. `free` is then the default, and it uses two keyless providers:

| Provider | Key | What to know |
|----------|-----|--------------|
| LLM7 (keyless) | none (`LLM7_API_KEY` raises its limits) | A few requests a minute and a small daily allowance per address. It publishes no terms for keyless use. |
| AI Horde (keyless) | none (`AI_HORDE_API_KEY` for a better place in the queue) | Volunteers run small models on their own machines, so strangers may read your prompts. Short answers, sometimes a wait. |

They're weak and not private, so they come last in every chain. In production (`NODE_ENV=production`) they're off: name them to use them anyway, with `KERNOVA_FREE_ALLOW=llm7,aihorde`, and the app prints a warning at start. An app in production with no free key gets an error naming the free keys to get. A free Groq or Gemini key takes a minute.

SambaNova's docs say its models are for evaluation, not production. In production `free` leaves SambaNova out unless you name it: `KERNOVA_FREE_ALLOW=sambanova`.

**Unofficial gateways.** ElectronHub resells other providers' models, including free ones (5 requests a minute and 50 a day on its free plan, plus a monthly token budget). It's unofficial: it sees every prompt, its terms may not match those of the models it resells, and it can change or stop without notice. So `free` never uses it on its own, not even while developing. Name it to use it, with your own `ELECTRONHUB_API_KEY`: `KERNOVA_FREE_ALLOW=electronhub`. The app then prints a warning at start. Only its open-weight free models are listed.

Trials come after lasting free tiers in every chain. See what your project's chain is, and where to get more keys:

```bash
kernova models free
kernova models free --profile tools
```

**Limits are counted before sending.** Kernova counts each free model's requests and tokens per minute, day and month, in `kernova-data/kernova.db`, so the counts survive a restart. A model whose allowance is used up is skipped until it starts again, rather than being sent a request the provider will refuse. Kernova also reads what providers say in their `x-ratelimit-*` headers. When a provider says no requests are left, Kernova waits until the reset time it gave. A model with several keys gets each key's allowance. `kernova models free` shows each model's use today. Paid models are never counted.

**Choosing among free models.** The profile sets the starting order, and each model's results then move it up or down. Its score comes from three things: reliability (learned from its answers and failures, with old results counting less), speed (measured once it has answered) and strength. The score falls as a model nears its tightest free limit, and while it keeps hitting rate limits. Models are also sampled a little at random, so one that failed a few times gets tried again now and then. Set `explore: false` on a `ModelRouter` for a fixed order.

- **Conversations stay put.** A thread stays on the free model that last answered it for 30 minutes, unless that model is paused or used up. The kernel tells the router which thread each intent belongs to. Direct callers pass `metadata: { threadId }` or use `router.inThread(id, fn)`.
- **Early recovery.** When rate limits pause a free model for over a minute, Kernova sends it a one-token request every 30 seconds, up to five times. It comes back as soon as one answers. Turn this off with `recoveryChecks: false`.
- **Degraded mode.** When most calls in the last two minutes failed, across at least two providers, Kernova stops exploring, puts reliability first, and tries providers that answered lately first.

**Tool calls written as text.** Open models sometimes write a tool call into their answer as text, for example `<tool_call>{...}</tool_call>` or `<function=name>{...}</function>`, instead of making a real one. An agent would take that as its final answer and stop. Kernova turns such text into a real tool call for any model. It reads six formats, and a call must name one of the request's tools. Text that looks like a tool call but can't be read sends the request to the next model in the chain. A stream sends text as it comes, holding back only the part that may be a tool call.

**The list updates itself.** Free tiers change often. Kernova Cloud publishes a newer free model list, free for everyone. Once an app first uses `free`, it fetches the list, then again twice a day. It uses the list only if Kernova signed it (Ed25519, checked against a key built into `@kernova/core`) and it is newer than the one in use. A list that is changed, unsigned, or signed by anyone else is refused. The last good list is kept in `kernova-data/free-models.json`, so a failed fetch never takes models away. New models then reach apps without a release. `KERNOVA_FREE_MODELS_UPDATE=off` keeps the built-in list. Ephemeral kernels never fetch. `kernova models free` says which list is in use.

**Several keys.** `GROQ_API_KEYS=key1,key2` (any provider: the key variable plus `S`) gives a provider several keys that take turns; one that's rate-limited rests while the others answer. They must be your own keys, used as the provider allows; pooling other people's keys breaks most providers' terms.

**Privacy.** Free tiers may keep prompts: on Gemini's free tier Google may use them to improve its products, and people may read them; some OpenRouter free models' hosts log prompts. Don't send private data to free models; use a paid model with your own key for that.

### Free Models with FreeLLMAPI

[FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi) gives you one OpenAI-compatible endpoint over the free tiers of many providers, and moves to another when one hits its limit. Kernova connects to it for you, like an editor connecting to a local tool.

**With the FreeLLMAPI desktop app** (or a server you run yourself), start it, add the free provider keys you have in its dashboard, then:

```bash
kernova connect freellmapi
```

Kernova finds it on this computer, reads its unified key from the desktop app (or asks for it, for a server), checks the key, and saves three lines to `.env.local`:

```bash
FREELLMAPI_API_KEY=freellmapi-...
FREELLMAPI_BASE_URL=http://127.0.0.1:31415/v1
KERNOVA_FALLBACKS=freellmapi:auto        # free models back up every model
```

**With Docker**, Kernova can run FreeLLMAPI for you instead:

```bash
kernova dev --free
```

It starts FreeLLMAPI in a container for this project (bound to this computer only), hands it the free-tier keys already in your `.env.local` (Gemini, Groq, Cerebras, OpenRouter, Mistral, NVIDIA, Cohere, Hugging Face, Z.ai), reads its unified key, and stops it when you stop `kernova dev`. Its data, including keys you add in its dashboard, is kept between runs.

By default free models are the **backup**: your main model answers, and when it fails or runs out of quota, FreeLLMAPI does (see [Failover](#failover)). To make free models the main model instead:

```typescript
export default defineConfig({
  model: { provider: 'freellmapi', model: 'auto' },
});
```

Model `auto` lets FreeLLMAPI pick a free model; you can also name one it lists. `kernova dev` reminds you when FreeLLMAPI is running but not connected, or connected but not running, and `kernova doctor` checks it like any other provider.

Free tiers are rate-limited, and the model behind `auto` can change between requests, so pin a model for anything that needs consistent output. FreeLLMAPI sends prompts to whichever free providers you enable in it; for private data, keep its chain to providers you trust.

### Cloud AI Platforms

| Platform | ID | Detected when | Default Model |
|----------|----|---------------|---------------|
| Azure OpenAI / AI Foundry | `azure` | `AZURE_OPENAI_ENDPOINT` plus `AZURE_OPENAI_API_KEY` or Entra ID app credentials | `AZURE_OPENAI_DEPLOYMENT`, or gpt-4o |
| AWS Bedrock | `bedrock` | `AWS_BEARER_TOKEN_BEDROCK` (other AWS credentials: configure it) | global.anthropic.claude-sonnet-4-5-20250929-v1:0 |
| Google Vertex AI | `vertex` | `GOOGLE_GENAI_USE_VERTEXAI=true` plus Google Cloud credentials and a project | gemini-3-flash-preview |

All three authenticate without extra packages: Kernova signs AWS requests and gets Google and Microsoft tokens itself. See [Cloud Platforms](#cloud-platforms) below for the setup.

### Local Providers (no key needed)

| Provider | Setup | Best For |
|----------|-------|----------|
| Ollama | `ollama serve && ollama pull llama3.1` | Free local development |
| LM Studio | Download from lmstudio.ai | GUI for local models |
| vLLM | `python -m vllm.entrypoints.openai.api_server` | Self-hosted production |
| llama.cpp | `./server -m model.gguf` | Minimal self-hosted |

## How Auto-Detection Works

When the kernel starts, it:
1. Checks the environment for each cataloged provider (its API key variable, or the setup in the table above for cloud platforms)
2. Creates a provider for each one that's set up
3. Registers them with the model router
4. Picks the first available as the default, using that provider's default model from the tables above

Local servers (Ollama, LM Studio, vLLM, llama.cpp) aren't auto-detected; add them with `providers` or `createProviderFromConfig()`. They don't need an API key. Bedrock isn't auto-detected from plain AWS credentials, because many machines have those for other reasons; register it yourself (below) to use them.

```typescript
// You just set the env var — Kernova does the rest
// export OPENAI_API_KEY=sk-...
// export ANTHROPIC_API_KEY=sk-ant-...

const app = await Kernova.create();
// → Both OpenAI and Anthropic available
// → OpenAI used as default (first detected)
```

## Cloud Platforms

### Azure OpenAI

Azure serves the OpenAI API from your own resource. Requests name a **deployment** (the name you gave a model when you deployed it), so `model` is a deployment name.

```bash
export AZURE_OPENAI_ENDPOINT=https://my-resource.openai.azure.com   # or https://my-resource.services.ai.azure.com
export AZURE_OPENAI_API_KEY=...
export AZURE_OPENAI_DEPLOYMENT=gpt-4o                                # default deployment
export AZURE_OPENAI_EMBEDDING_DEPLOYMENT=text-embedding-3-small      # for embeddings
```

Kernova uses Azure's v1 API (`{endpoint}/openai/v1/...`), which needs no api-version. Instead of a key you can use Microsoft Entra ID:

```typescript
import { AzureOpenAIProvider } from '@kernova/core';

// App credentials (also read from AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET)
new AzureOpenAIProvider({ tenantId, clientId, clientSecret });

// The managed identity of an App Service, Functions app, Container App, or VM
new AzureOpenAIProvider({ managedIdentity: true });            // or { clientId } for a user-assigned one

// Your own token source, e.g. from @azure/identity
new AzureOpenAIProvider({ getToken: () => credential.getToken(scope).then(t => t.token) });

// The older deployment-based API
new AzureOpenAIProvider({ apiVersion: '2024-10-21' });
```

### AWS Bedrock

Bedrock serves Claude, Amazon Nova, Llama, Mistral, DeepSeek, Qwen, OpenAI gpt-oss, Cohere and more through its Converse API; Kernova uses it for all of them. Model IDs are Bedrock model IDs or inference profile IDs (`global.…`, `us.…`, `eu.…`); newer models are only offered through inference profiles.

```bash
export AWS_REGION=us-east-1
export AWS_BEARER_TOKEN_BEDROCK=...     # a Bedrock API key, or use AWS credentials:
```

Without an API key, requests are signed (SigV4) with AWS credentials, found where the AWS CLI looks:

1. Keys or a `credentials` function passed to the provider
2. `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_SESSION_TOKEN`
3. The profile (`AWS_PROFILE`, default `default`) in `~/.aws/credentials` and `~/.aws/config`: static keys or `credential_process`
4. Web identity (EKS IRSA): `AWS_WEB_IDENTITY_TOKEN_FILE` + `AWS_ROLE_ARN`
5. Container credentials (ECS, EKS Pod Identity)
6. EC2 instance metadata, with `instanceMetadata: true`

For SSO or assume-role profiles, add `credential_process = aws configure export-credentials --profile NAME --format process` to the profile.

```typescript
import { BedrockProvider } from '@kernova/core';

const bedrock = new BedrockProvider({ region: 'eu-west-1', profile: 'prod' });
const kernel = new KernovaKernel({
  providers: [bedrock],
  models: { default: { provider: 'bedrock', model: 'eu.amazon.nova-pro-v1:0' } },
});
```

Embeddings use `amazon.titan-embed-text-v2:0` by default; Cohere embed models (`embeddingModel: 'cohere.embed-v4:0'`) work too.

### Google Vertex AI

Vertex AI serves Gemini with Google Cloud authentication. Credentials are found the way Google's libraries find them:

1. `GOOGLE_APPLICATION_CREDENTIALS`: a service account key file (or an ADC file)
2. `gcloud auth application-default login` (the ADC file in your gcloud config folder)
3. The metadata server, on Cloud Run, Cloud Functions, App Engine, GKE, and Compute Engine

```bash
export GOOGLE_CLOUD_PROJECT=my-project      # optional when the credentials file names a project
export GOOGLE_CLOUD_LOCATION=global         # default; or a region such as us-central1
export GOOGLE_GENAI_USE_VERTEXAI=true       # turns on auto-detection
```

```typescript
import { VertexAIProvider } from '@kernova/core';

new VertexAIProvider({ project: 'my-project', location: 'us-central1', keyFile: './sa.json' });
new VertexAIProvider({ apiKey: process.env.VERTEX_EXPRESS_KEY });   // Vertex AI express mode
```

Gemini 3 models are served from the `global` location. Gemini 2.5 models were retired on Vertex AI in October 2026; set `defaultModel` to the model you've been given access to.

### In `kernova.config.ts`

Cloud platforms take their settings in `options`:

```typescript
models: {
  azure:   { provider: 'azure', model: 'my-gpt-deployment', options: { endpoint: 'https://my-resource.openai.azure.com' } },
  bedrock: { provider: 'bedrock', model: 'global.anthropic.claude-sonnet-4-5-20250929-v1:0', options: { region: 'us-east-1' } },
  vertex:  { provider: 'vertex', model: 'gemini-3-flash-preview', options: { project: 'my-project', location: 'global' } },
}
```

## Model Features

Every provider takes the same request fields; each translates them to its own API.

| Provider | JSON schema output | Reasoning setting | Prompt caching | Audio input | Files |
|----------|--------------------|-------------------|----------------|-------------|-------|
| OpenAI, Azure | `response_format` | `reasoning_effort` | Automatic | WAV, MP3 | PDF |
| Anthropic | `output_config.format` | Adaptive thinking + effort (Claude 4.6+), thinking budget (earlier) | `cache: true` | — | PDF (data URI or URL), plain text |
| Gemini, Vertex AI | `responseJsonSchema` | `thinkingLevel` (Gemini 3), `thinkingBudget` (2.5) | Automatic | Yes | PDF, video, and more |
| Bedrock | Forced tool (Claude, Nova, Mistral Large); an instruction otherwise | Claude thinking, Nova `reasoningConfig`, gpt-oss `reasoning_effort` | `cache: true` (Claude, Nova) | — | PDF, CSV, DOC(X), XLS(X), HTML, TXT, MD |
| OpenAI-compatible | `response_format`, where supported | `reasoning_effort`, or the API's own (OpenRouter, Qwen, Z.ai) | The API's own | Where supported | Where supported |
| Ollama | `format` | `think` | — | — | — |

A feature a model doesn't support either has no effect or is rejected by the provider with its own error message; Kernova rejects inputs it knows a provider can't take (audio for Claude, for example) before sending anything.

### Structured Output

```typescript
const response = await kernel.models.complete({
  messages: [{ role: 'user', content: 'Extract the city and temperature: "31°C in Accra"' }],
  responseFormat: {
    type: 'json_schema',
    name: 'weather',
    schema: {
      type: 'object',
      properties: { city: { type: 'string' }, celsius: { type: 'number' } },
      required: ['city', 'celsius'],
    },
  },
});

response.parsed;   // { city: 'Accra', celsius: 31 } (undefined if the answer isn't valid JSON)
```

`{ type: 'json' }` (or `jsonMode: true`) asks for any JSON object. With OpenAI, `strict: true` guarantees the schema is followed, but the schema must meet OpenAI's strict-mode rules. Claude's structured output needs closed objects, so Kernova adds `additionalProperties: false` to objects that don't say otherwise.

### Reasoning

```typescript
await kernel.models.complete({
  messages,
  reasoning: { effort: 'high' },             // 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
});

await kernel.models.complete({
  messages,
  reasoning: { budgetTokens: 8000, includeThoughts: true },
});
```

- `effort` is mapped to each provider's setting (see the table). Levels a model doesn't have become the nearest one it does: OpenAI takes `max` as `xhigh`; Claude takes `minimal` as low; Gemini 3 Pro, Kimi K3, and GLM-5.3 take only some levels (GLM-5.3 and Kimi K3 always think, so `none` becomes their lowest level).
- `budgetTokens` sets a thinking token budget where the provider takes one (Gemini, Claude before 4.6, OpenRouter, Qwen). Claude 4.6 and later only take effort levels (4.7 and later reject budgets), so a budget becomes the closest level. Claude needs `maxTokens` above a budget.
- When a request asks for reasoning without setting `maxTokens`, the output limit defaults to 16,384 tokens instead of 4,096, because thinking counts toward it. OpenAI reasoning models (`gpt-5`, `o*`) get the larger limit by default too.
- The model's reasoning comes back in `response.reasoning` (and `chunk.reasoning` when streaming) when the provider returns it. Gemini only returns it with `includeThoughts: true`.
- Thinking turns off custom temperatures on Claude, so `temperature` isn't sent while it's on.

Some providers need the model's reasoning back during tool use (Claude's signed thinking blocks; DeepSeek's, Kimi's, and GLM's `reasoning_content`). The response's `providerData` carries it: copy it onto the assistant message you send back. Agents do this for you.

**OpenAI's newer reasoning models with tools.** On Chat Completions, gpt-5.4 and later can't reason while using tools. For those requests Kernova uses OpenAI's Responses API instead, with the same request and response shapes on your side. It's stateless (`store: false`), and the model's encrypted reasoning travels in `providerData` to the next turn of a tool loop, so the model keeps its train of thought. A model that Chat Completions turns away the same way is retried on the Responses API and remembered. To choose yourself, set `options: { api: 'responses' }` (or `'chat'`) on the OpenAI model in `kernova.config.ts`, or pass `api` to `new OpenAIProvider()`.

### Prompt Caching

```typescript
await kernel.models.complete({ messages, tools, cache: true });
```

`cache: true` marks the stable start of the prompt (tools, system prompt, and the conversation so far) as cacheable. Claude and Bedrock need it; OpenAI, Azure, Gemini, and DeepSeek cache automatically. Cache hits show up in `usage.cachedTokens`, and Claude and Bedrock also report `usage.cacheWriteTokens`.

### Response Cache

Prompt caching makes a repeated prompt cheaper. The response cache skips the call entirely: an identical request is answered from memory. It's off by default. In a project, turn it on with `KERNOVA_MODEL_CACHE=on` in `.env` (`off` turns it off whatever the code says). On a kernel you create yourself, set it with the models:

```typescript
const kernel = new KernovaKernel({
  models: {
    default: { provider: 'free', model: '' },
    cache: true,                                // or { maxEntries: 1000, ttlMs: 10 * 60_000 }
  },
});
```

**What it keeps:**
- **Temperature:** only requests with `temperature` set to 0.2 or less. Higher temperatures, or none set, ask for variety, so those are always sent.
- **Finished answers:** finish reason `stop` or a tool call; never ones cut short or failed, and never a stream that ended without the provider saying why.
- **Streams too:** a streamed answer is kept, and a streamed request and a plain one answer each other.
- **Size and time:** `true` keeps 500 answers for an hour, least recently used first out. It's in memory, so a restart empties it.

**Identical** means the same messages, tools, model, temperature and other settings. The agent and thread IDs don't count. A cached answer has `metadata.cached: true` and zero usage: no tokens, cost or free quota were spent, and budgets aren't charged. `kernel.models.responseCacheStats()` gives the hits, misses and entries.

Leave it off when the same request should get a fresh answer each time, for example a prompt that asks for the current time but doesn't include it.

### Images, Audio, and Files

```typescript
const pdf = `data:application/pdf;base64,${readFileSync('report.pdf').toString('base64')}`;

await kernel.models.complete({
  messages: [{
    role: 'user',
    content: 'Summarize the report and the recording.',
    parts: [
      { type: 'text', text: 'Summarize the report and the recording.' },
      { type: 'file', url: pdf, filename: 'report.pdf' },
      { type: 'audio', url: `data:audio/mpeg;base64,${mp3}` },
      { type: 'image', url: 'https://example.com/chart.png' },
    ],
  }],
});
```

Images can be URLs or `data:` URIs for most providers (Ollama and Bedrock need `data:` URIs; Bedrock also takes `s3://` URIs). Audio and files need `data:` URIs, except PDF URLs for Claude, `gs://` and Files API URIs for Gemini and Vertex AI, and `s3://` URIs for Bedrock. A part a provider can't take raises an error that names the provider and the input.

### Embeddings

```typescript
const vector = await kernel.models.embed('machine learning');
const vectors = await kernel.models.embedMany(['first text', 'second text', 'third text']);
```

`embedMany()` batches as the API allows: up to 2048 texts per request for OpenAI and Azure, 100 for Gemini, 96 for Bedrock's Cohere models, and the whole list for Ollama. Titan and Vertex AI's gemini-embedding-001 take one text per request, so those are sent a few at a time.

**One model for all of an app's vectors.** Vectors from different models can't be compared: a search embedded with one model finds nothing useful among vectors made by another. So the first provider that embeds is kept, and recorded in `kernova.db`, so it is kept after a restart too.
- **When it's busy:** if it's rate-limited, out of its free quota or down, embeddings wait for it rather than moving to another model. Memory still saves; search by meaning resumes when the provider answers.
- **Choosing:** the next provider is tried only while choosing, and only when one can't embed at all (no embeddings, a bad key, or an unknown model).
- **Naming one:** to pick the provider yourself, set `KERNOVA_EMBEDDING_PROVIDER` (for example `KERNOVA_EMBEDDING_PROVIDER=gemini`).
- **If it changes:** if the recorded provider is no longer set up, or its embedding model changed, the app says so at the first embedding. Memories saved before won't be found by meaning until they're saved again.

**Free embeddings.** With a free key, Gemini (`gemini-embedding-001`), Mistral (`mistral-embed`), Cohere's trial (`embed-v4.0`) and Cloudflare Workers AI (`@cf/baai/bge-large-en-v1.5`) embed. The keyless providers and the unofficial gateways don't.

### Speech, Transcription and Images

```typescript
const { text } = await kernel.models.transcribe({ audio: bytes, filename: 'note.webm', language: 'en' });
const { audio, mimeType } = await kernel.models.speak({ text: 'Akwaaba!' });           // WAV
const { image } = await kernel.models.generateImage({ prompt: 'a kente pattern' });    // JPEG or PNG
```

**Which provider:**
- **Order:** each call goes to the first provider set up for it, the default provider first.
- **Failover:** a provider that fails is paused, as a chat model is, and the next one is tried. When all fail, the error says what each one did.
- **Choosing one:** `provider: 'groq'` in the request uses only that provider.

| | Free | With your own paid key |
|---|---|---|
| **Transcription** | Groq (`whisper-large-v3-turbo`), Cloudflare Workers AI (`@cf/openai/whisper-large-v3-turbo`) | OpenAI (`gpt-4o-mini-transcribe`) |
| **Speech** | Gemini (`gemini-3.8-flash-tts`, voice `Kore`, free of charge on the free tier) | OpenAI (`gpt-4o-mini-tts`, voice `alloy`); Groq (`canopylabs/orpheus-v1-english`, voice `troy`) |
| **Images** | Cloudflare Workers AI (`@cf/black-forest-labs/flux-1-schnell`, inside its free 10,000 neurons a day) | |

**Limits and models:**
- **Groq:** Groq's docs don't say whether Orpheus speech is on its free plan, so it's listed under paid. Its rate-limits page gives Whisper 10 requests a minute and 100 a day, and 7,200 audio seconds a day, but under a note about the Developer plan.
- **Gemini:** its image models aren't free on the API, so Gemini only speaks.
- **Changing models:** a provider's options set other models: `transcriptionModel`, `speechModel` and `speechVoice`, plus `imageModel` for Cloudflare.

### Listing Models

```typescript
const models = await kernel.models.listModels('openrouter');
// [{ id: 'anthropic/claude-sonnet-4', provider: 'openrouter', contextWindow: 200000,
//    capabilities: { vision: true, toolCalling: true, reasoning: true, ... } }, ...]

const everything = await kernel.models.listModels();   // every available provider
```

Each provider reports what its API includes: Gemini gives context windows and output limits; OpenRouter, Groq, Together, and Mistral add limits and capabilities; Bedrock lists foundation models and inference profiles; Vertex AI lists Google's Model Garden models; Ollama lists the models you've pulled. Without a provider, providers whose listing fails are left out.

## Agent Settings

Agents send the same settings with every model call they make:

```typescript
defineAgent({
  name: 'analyst',
  instructions: 'Answer with the figures you were asked for.',
  model: { provider: 'anthropic', model: 'claude-opus-5-5' },
  reasoning: { effort: 'high' },
  responseFormat: { type: 'json_schema', schema },
  promptCache: true,
  // ...
});
```

The framework's `defineAgent()` and the SDK's `app.agent()` take the same `reasoning`, `responseFormat`, and `promptCache` fields.

## Failover

When a model fails, the next model in its chain answers. List the chain in `fallbacks`:

```typescript
export default defineConfig({
  model: {
    provider: 'openai',
    model: 'gpt-5.2',
    fallbacks: ['claude', 'freellmapi:auto'],   // a name from `models`, or "provider:model"
  },
  models: {
    claude: { provider: 'anthropic', model: 'claude-sonnet-5-5' },
  },
});
```

`KERNOVA_FALLBACKS` (for example `freellmapi:auto`) adds models to the end of every chain, and backs up every model that has no chain of its own. `kernova connect freellmapi` sets it for you.

Failover covers normal and streamed replies, tool calls, and scheduled jobs. A streamed reply switches models only before its first word: once text has been sent, a failure is reported instead of mixing two answers.

Kernova pauses a failing model, or its whole provider, according to why it failed, so the next requests don't wait on it:

| Failure | Paused | For |
|---------|--------|-----|
| Key rejected (401) | the provider | 10 min |
| Quota or billing limit (402, or 429 about quota) | the provider | 1 hour (or as long as the provider says) |
| Rate limit (429) | the model | the provider's `Retry-After`, or 30 s doubling up to 10 min |
| Model not found or not allowed (404, 403) | the model | 30 min |
| Server error (5xx) | the provider | 20 s |
| Timeout | the model | 30 s |
| Couldn't connect | the provider | 15 s |
| Request rejected (400: too long, unsupported option) | nothing | the next model is tried at once |

A model that answers is un-paused. When every model in the chain fails, the error lists what happened with each and when to try again. Each switch is published as a `model.fallback` event, and a reply that came from a fallback lists the models that failed in `metadata.fallbacks`.

With the kernel directly:

```typescript
const kernel = new KernovaKernel({
  environment: 'development',
  models: {
    default: { provider: 'openai', model: 'gpt-5.2' },
    fallbacks: [{ provider: 'anthropic', model: 'claude-sonnet-5-5' }],
  },
});

// Or for any model, at any time
kernel.models.setFallbacks({ provider: 'groq', model: 'openai/gpt-oss-120b' }, [{ provider: 'cerebras', model: 'gpt-oss-120b' }]);
kernel.models.setFallbacks('*', [{ provider: 'freellmapi', model: 'auto' }]); // every model without its own chain
```

A request can bring its own chain (`fallbacks: [...]`), or turn failover off with `fallbacks: []`.

### Explicit provider creation

```typescript
import { createProvider } from '@kernova/core';

const deepseek = createProvider('deepseek');
const groq = createProvider('groq', { defaultModel: 'llama-3.1-8b-instant' });
const local = createProvider('ollama', { defaultModel: 'mistral' });
const bedrock = createProvider('bedrock', { options: { region: 'eu-west-1' } });
```

## Adding a Custom Provider

Any server that implements the OpenAI `/chat/completions` format works. Add to `Kernova.config.json`:

```json
{
  "providers": [
    {
      "id": "my-company-llm",
      "name": "Internal LLM",
      "adapter": "openai",
      "baseUrl": "https://llm.internal.company.com/v1",
      "apiKeyEnv": "INTERNAL_LLM_KEY",
      "defaultModel": "company-model-v2",
      "timeoutMs": 60000,
      "options": { "streamUsage": true, "reasoningFormat": "reasoning_effort" }
    }
  ]
}
```

**Zero code change.** Just config. `adapter` can also be `anthropic`, `gemini`, `azure`, `bedrock`, `vertex`, or `ollama`.

OpenAI-compatible options:

| Option | Description |
|--------|-------------|
| `reasoningFormat` | How the API takes reasoning settings: `reasoning_effort` (default), `openrouter`, `qwen`, `zai`, or `none` |
| `reasoningEfforts` | The effort levels the API accepts, e.g. `["low", "high", "max"]`; others are sent as the nearest one |
| `replayReasoning` | Send `reasoning_content` back during tool use |
| `omitTemperature` | Never send a temperature (APIs with fixed sampling) |
| `maxTokensField` | `max_tokens` (default) or `max_completion_tokens` |
| `defaultMaxTokens` | Output limit when a request doesn't set one (default 4096) |
| `streamUsage` | Ask for token usage when streaming |
| `embeddingModel` | Model for `/embeddings` |

Kimi K3 models have fixed sampling, so Kernova never sends them a temperature.

## Programmatic Custom Provider

```typescript
import { OpenAICompatibleProvider } from '@kernova/core';

const custom = new OpenAICompatibleProvider({
  id: 'my-custom',
  name: 'My Custom Provider',
  baseUrl: 'https://api.custom.com/v1',
  apiKey: process.env.CUSTOM_KEY || '',
  defaultModel: 'custom-model',
  headers: { 'X-Custom-Header': 'value' },
});
```

For an API with its own format, implement the `ModelProvider` interface (`complete()`, and optionally `stream()`, `embed()`, `embedMany()`, `listModels()`) and pass it in `providers`.

## Token Tracking

Every model call tracks token usage:

```typescript
const status = kernel.getStatus();
console.log(status.modelUsage);
// {
//   usage: { promptTokens: 5000, completionTokens: 2000, totalTokens: 7000, cachedTokens: 3000, reasoningTokens: 800 },
//   requestCount: 15,
// }
```

`cachedTokens` and `cacheWriteTokens` are included in `promptTokens`; `reasoningTokens` are included in `completionTokens`. This feeds into the [budget system](/guides/budgets/) for cost control.

## Streaming

Every built-in provider streams natively: server-sent events for OpenAI-compatible APIs, Anthropic, and Gemini; AWS's event stream format for Bedrock; and JSON lines for Ollama. A custom provider without `stream()` is streamed by splitting its complete answer into chunks:

```typescript
for await (const token of app.stream('Write a poem')) {
  process.stdout.write(token);
}
```

See the [Streaming guide](/guides/streaming/) for details.

## Checking Your Setup

`kernova doctor` checks every provider Kernova finds (including a local Ollama server) with a chat completion, a tool call, a stream, and an embedding, using the same provider classes as the kernel, so cloud sign-in is checked too. `kernova doctor --provider bedrock,vertex` checks only the providers you name, for example Bedrock with your AWS credentials.

## Best Practices

1. **Set multiple keys** — Gives you fallback when one provider has issues
2. **Use Ollama for development** — Free, fast, no API key hassles
3. **Use cheap models for simple tasks** — Not every question needs the largest model
4. **Monitor token usage** — Check `kernel.getStatus().modelUsage` regularly
5. **Test with different providers** — Ensure your prompts work across models
