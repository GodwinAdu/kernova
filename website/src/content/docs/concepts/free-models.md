---
title: Free Models
description: Build and run AI apps without a model bill. Kernova picks from the free tiers of the providers you have keys for, counts their limits, and moves on when one runs out.
sidebar:
  order: 5
  badge:
    text: Free
    variant: success
---

**Build an AI app without paying for a single model call.**

Most AI frameworks assume you'll pay a model provider from the first line of code. Kernova doesn't. Set your model to `free`, and every request goes to the free tiers of the providers you have keys for: Groq, Gemini, Cloudflare, OpenRouter and more. Kernova keeps track of their limits and moves to the next one before a request can fail.

Kernova doesn't charge for this, doesn't proxy your requests and doesn't keep a key of its own. The keys are yours, from each provider's own sign-up page, and they take about a minute to get.

```typescript
// kernova.config.ts
export default defineConfig({
  model: { provider: 'free' },
});
```

```bash
# .env.local
GROQ_API_KEY=gsk_...      # free, no card: console.groq.com/keys
GEMINI_API_KEY=AIza...    # free, no card: aistudio.google.com/apikey
```

New projects start this way. `npx create-kernova-app` sets `model: { provider: 'free' }`, and it offers to open Groq's or Gemini's key page and save the key for you.

## Why developers like it

- **Start with nothing.** No card, no key, no bill. While you develop, an app with no key at all still answers, using keyless models.
- **Ship on free tiers.** A side project, a demo or an internal tool can run in production on free keys.
- **Combine free tiers.** One Groq key gives about 100 requests a day per model. Kernova adds up every model on every key you have, so several free tiers together serve far more.
- **No code to change later.** When you're ready to pay for a stronger model, change one line. Keep `free` as its backup, so a paid model's outage or quota never takes your app down.

## How a request finds a free model

```
request ──▶ what does it need?   tools? images? a long prompt?
               │                 (only models that can take it)
               ▼
            the profile's order    smart: strongest first · fast: fastest first
               │
               ▼
            each model's score     how reliable it has been, how fast, how strong,
               │                   and how close it is to its free limit
               ▼
            limits counted         a model out of allowance is skipped
               │                   until its limit resets
               ▼
            send ──▶ answer
               │
               └─ rate-limited, down, or a broken answer? ──▶ the next model
```

All of this happens inside your app, with nothing else to run. The steps:

1. **Requests fit their model.** A request with tools goes only to models that call tools; images go only to models that see; a long prompt goes only to models with room for it.
2. **Limits are counted before sending.** Kernova counts each free model's requests and tokens per minute, day and month, and saves the counts so they survive a restart. It also reads the `x-ratelimit-*` headers providers send back. A model that has used its allowance is skipped, instead of being sent a request the provider would refuse.
3. **Models are scored, and the scores change.** Each model's place comes from its reliability (learned from its answers and failures), its speed and its strength. It falls as the model nears its limit and rises as it answers well. A little randomness gives a model that failed earlier another chance.
4. **Conversations stay put.** A thread stays on the free model that last answered it for 30 minutes, so the style doesn't change between messages.
5. **Failures move on.** A model that is rate-limited, down, or sends back a broken answer gives way to the next in the chain. A model paused by rate limits for over a minute is checked every 30 seconds, and comes back as soon as it answers.
6. **Tool calls written as text are rescued.** Open models sometimes write a tool call into their answer as text (`<tool_call>{...}</tool_call>`). Kernova turns it into a real call, so agents keep working on free models.

## Profiles

| Model | Picks | Use it for |
|---|---|---|
| `free` or `free:smart` | The strongest models first | Answers that need thought |
| `free:fast` | The fastest models first | Chat, classification, short replies |
| `free:tools` | Only models that call tools | Agents that act |
| `free:vision` | Only models that see images, strongest first | Agents that read photos, receipts and screenshots |
| `free:fusion` | Three models answer at once, and a fourth merges their answers | Answers where quality matters more than quota |

Each agent can choose its own:

```typescript
export default defineAgent({
  name: 'Triage',
  model: 'free:fast',
  instructions: 'Label each ticket as bug, question or request.',
});
```

**Images** go to models that can see whatever the profile: a message with a photo skips the models that can't. `free:vision` goes further and keeps every request on those models, also when the image isn't attached as an image: a link to a photo in the text, or a tool that fetches one. Free models that see come from Gemini, Cloudflare, OpenRouter and Z.ai keys; the keyless ones can't.

```typescript
export default defineAgent({
  name: 'Receipts',
  model: 'free:vision',
  instructions: 'Read each receipt photo: the shop, the date, the total and the items.',
});
```

**Fusion** sends the same request to up to three free models, from different providers where possible. A fourth model then writes one answer from theirs: it keeps what each got right, fixes their mistakes and drops what's wrong. It uses about four times the free allowance of a single request.

## The providers

| Provider | Key | What it gives |
|---|---|---|
| **Groq** | `GROQ_API_KEY` | Fast open models that call tools; about 100 requests a day per model |
| **Google Gemini** | `GEMINI_API_KEY` | Strong models, images, speech; limits shown in AI Studio |
| **Cloudflare Workers AI** | `CLOUDFLARE_AI_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` | Many models, transcription and image generation; 10,000 neurons a day |
| **OpenRouter** | `OPENROUTER_API_KEY` | `:free` models; 50 requests a day |
| **Z.ai** | `ZAI_API_KEY` | GLM Flash models, one of which sees images |
| **SambaNova** | `SAMBANOVA_API_KEY` | For trying things out, not production |
| **Cerebras, Cohere** | `CEREBRAS_API_KEY`, `COHERE_API_KEY` | Trials |
| **LLM7, AI Horde** | none | Keyless, while you develop |

Limits change, so Kernova Cloud publishes an up-to-date list of free models and their limits, signed so apps can trust it. Apps fetch it twice a day and use it only if Kernova's signature checks out. New free models reach your app without a release.

`GROQ_API_KEYS=key1,key2` (any provider's key variable with an `S`) gives a provider several keys of yours that take turns.

```bash
kernova models free                    # your chain, today's use, and which keys to get next
kernova models free --profile tools    # the chain for agents with tools
```

### See what you saved

Kernova counts what the free models answer, and what it would have cost on a paid model (about $3 per million tokens):

- **`kernova dev`** shows it as you work: `✓ free  1,240 requests, 2.1M tokens this month: about $6.30 saved`. Press `f` to see it again.
- **Studio** has a Free Models page: the month's total, and each model's use against its free limit.
- **`GET /free-models`** on your app returns it as JSON, for your own dashboard. In code, `kernel.models.freeReport()`:

```json
{
  "month": "2026-12",
  "requests": 1240,
  "tokens": 2104330,
  "savedUsd": 6.31,
  "costPerMillionTokens": 3,
  "models": [
    {
      "provider": "groq", "model": "openai/gpt-oss-120b", "name": "GPT-OSS 120B (Groq)", "tier": "free",
      "today": { "requests": 41, "tokens": 88213 },
      "month": { "requests": 512, "tokens": 1003420 },
      "usedFraction": 0.04
    }
  ]
}
```

`savedUsd` is an estimate: the month's free tokens at about $3 per million. `usedFraction` is how much of the model's tightest free limit is used (0 to 1; `null` when its limit isn't known). A provider whose models share one limit shows `"sharedLimits": true`, and each of its models shows the provider's total.

## Free and paid together

Free models are not all-or-nothing:

```typescript
export default defineConfig({
  model: { provider: 'anthropic', model: 'claude-sonnet-5-5', fallbacks: ['free'] },
  models: {
    cheap: { provider: 'free', model: 'fast' },
  },
});
```

- **Free as the backup:** the paid model answers; when it's down or out of quota, the free models do.
- **Free for the simple agents:** give a triage or summary agent `model: 'free:fast'`, and keep the paid model for the agent that needs it.
- **Free for everything else:** embeddings, transcription (Groq, Cloudflare Whisper), speech (Gemini) and images (Cloudflare FLUX) have free options too.
- **Free models in your other tools:** `kernova free` gives Claude Code, Cursor, an OpenAI SDK or an Ollama client free models at `http://127.0.0.1:4141`, with no project. It has a page for adding keys, connecting tools and trying the models ([try it in five minutes](/guides/free-models-in-your-tools/#try-it-in-five-minutes)). Inside an app, the [model API](/guides/gateway/#model-api-the-apps-models-for-other-tools) does the same with the app's chain.

## Free web search

A free model knows only what it learned in training. Agents also get the web for free:

```typescript
export default defineAgent({
  name: 'Researcher',
  model: 'free',
  instructions: 'Search the web, read the best sources, and answer with links to them.',
  tools: ['web-search', 'web-read'],
});
```

- **`web-search` works with no key.** It uses the search services you have keys for (Tavily, Exa, Linkup, Brave, your own SearXNG), then keyless ones (Keenable, and Parallel while developing). When one runs out, the next answers.
- **`web-read` reads a page as clean text.** It runs on your app, so it costs nothing and sends the page nowhere else.
- **A free key gives more searches:** `TAVILY_API_KEY` (1,000 a month) or `EXA_API_KEY`.

The [Built-in Tools guide](/guides/built-in-tools/#tool-web-search) lists every service and setting.

## Free safety checks

A chat app open to the public needs a filter. `safety: true` checks every message for sexual content, hate, harassment, self-harm, violence and illicit activity before an agent answers, and refuses the ones that are flagged:

```typescript
export default defineConfig({
  model: { provider: 'free', model: 'fast' },
  safety: true,   // or per agent: defineAgent({ safety: { output: true } })
});
```

It costs nothing with a Groq key (its `gpt-oss-safeguard-20b` safety model is on the free tier), an OpenAI key (the moderation endpoint is free) or a Mistral key. See [`safety`](/framework/config-reference/#safety).

## Honest limits

Free tiers are free because they're limited:

- **Free tiers have limits.** Each free tier allows a set number of requests a day. Kernova spreads the load and moves between them, but heavy traffic needs a paid model, with `free` as its backup.
- **Free tiers may keep your prompts.** On Gemini's free tier, Google may use prompts to improve its products and people may read them. Some OpenRouter hosts log prompts. Don't send private data to free models.
- **Keyless models are for development only.** LLM7 has a small daily allowance per internet address; AI Horde runs on volunteers' machines and can queue for minutes. Both are off in production unless you name them in `KERNOVA_FREE_ALLOW`.
- **Free models change.** A model can leave a free tier. The signed list keeps your app's chain current.
- **Searches go to a search service.** The query, not the conversation, is sent to the service that answers it.

## Next

- [Providers guide: Free Models, Built In](/guides/providers/#free-models-built-in): every setting, in full.
- [Create a Project](/framework/create-project/#a-free-ai-key): the installer's free key step.
- [Troubleshooting](/framework/troubleshooting/#the-chat-doesnt-answer-with-no-api-keys-free-models): when a free chain doesn't answer.
