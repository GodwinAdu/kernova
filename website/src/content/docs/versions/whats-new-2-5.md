---
title: What's New in 2.5
description: Free models built in, a model API in four formats, fusion, a response cache, speech and images, and skills you can install.
sidebar:
  badge:
    text: New
    variant: tip
---

Kernova 2.5 (released 2026-12-26) makes AI models free to start with. An app can answer using the free tiers of the providers you have keys for, with no model bill from Kernova. It also brings the model API, fusion, a response cache, speech and images, and tools to install Agent Skills.

To upgrade, see [Upgrading](/versions/upgrading/#from-23-or-24-to-25). Every change is in the [Changelog](/versions/changelog/).

## Free models, built in

Set the model to `free`, and Kernova picks from the free tiers of the providers you have keys for: Groq, Cloudflare Workers AI, Gemini, OpenRouter, Z.ai, SambaNova, and the Cerebras and Cohere trials. No FreeLLMAPI server is needed.

```bash
export GROQ_API_KEY=gsk_...   # free from console.groq.com
export KERNOVA_MODEL=free
```

- **It counts free limits before sending,** per minute, day and month, and skips a model whose allowance is used up until it resets.
- **It chooses well:** each model is scored on reliability, speed and strength. `free:fast` puts speed first, `free:tools` uses only models that call tools.
- **Requests fit their model:** tool calls go to models that call tools, images to models that see, long prompts to models with room.
- **Several keys per provider:** `GROQ_API_KEYS=key1,key2` makes your keys take turns.
- **The list stays current:** Kernova Cloud publishes a signed list of free models and their limits, and apps fetch it twice a day.
- **No key at all?** While developing, an app on `free` (or that sets no model) still answers, using keyless providers. They're off in production.
- **New projects start on free models:** `create-kernova-app` sets `model: { provider: 'free' }`, so a new project answers before you add any key.

`kernova models free` shows your free chain, what you've used today, and which free keys to get next. The [providers guide](/guides/providers/#free-models-built-in) has the details.

## Fusion: several models, one answer

`free:fusion` (as `KERNOVA_MODEL`, an agent's `model`, or in `fallbacks`) asks up to three free models from different providers at once, and a fourth merges their answers. Use it where quality matters more than quota: it costs about four times the free allowance.

```typescript
const reply = await kernel.models.complete({
  provider: 'free',
  model: 'fusion',
  messages: [{ role: 'user', content: 'Explain the trade-offs of SQLite in production.' }],
});
reply.metadata?.fusion; // { answers: [the models that answered], judge: 'the model that merged' }
```

## The model API

The gateway can serve your app's models, free ones included, in four formats: OpenAI, Anthropic, Gemini and Ollama. Point Claude Code, an OpenAI SDK, or an Ollama client at your app:

```typescript
const kernel = new KernovaKernel({
  gateway: {
    auth: { tokens: [process.env.KERNOVA_API_KEY!] },
    models: true,
  },
});
```

```bash
export ANTHROPIC_BASE_URL=https://my-app.kernova.site/models
export ANTHROPIC_AUTH_TOKEN=<gateway token>
claude
```

It's off by default, because anyone with a gateway token spends your keys and quota. See [the gateway guide](/guides/gateway/#model-api-the-apps-models-for-other-tools).

## Response cache

Turn on `KERNOVA_MODEL_CACHE=on`, and an identical request with a `temperature` of 0.2 or less is answered from memory: no model call, no tokens, no quota. Cached answers carry `metadata.cached: true`. See [Response Cache](/guides/providers/#response-cache).

## Speech, transcription and images

`kernel.models.transcribe()`, `speak()` and `generateImage()` go to the first provider set up for each, with free options: Groq and Cloudflare Whisper for transcription, Gemini for speech, and Cloudflare FLUX for images. See [Speech, Transcription and Images](/guides/providers/#speech-transcription-and-images).

## Embeddings keep one model

Vectors from different models can't be compared, so the first provider that embeds is kept for good, and recorded so a restart keeps it too. `KERNOVA_EMBEDDING_PROVIDER` names one.

## Install Agent Skills

The CLI now makes, checks and installs [Agent Skills](/framework/skills/):

```bash
kernova skill new release-notes
kernova skill validate
kernova skill add https://github.com/anthropics/skills/tree/main/skills/pdf
```

`kernova skill add` shows each skill's instructions, files, scripts and the web addresses they mention before it installs anything, and asks first. A skill is instructions your model follows, so read it.

New projects get an example skill, `skills/clear-writing`.

## A new installer, for every package manager

`create-kernova-app` asks its questions with arrow-key menus, shows your choices to review before it writes anything, installs with the install output in a live panel, and ends with the commands to run:

```bash
npx create-kernova-app my-app
```

It installs with the package manager that runs it (npm, pnpm, Yarn or Bun, or the one given with `--pm`) and prints that one's commands. Projects made with pnpm, Yarn 1 and Yarn 4 now install and run: pnpm's install scripts are approved, Yarn uses better-sqlite3's ready-made binaries instead of compiling it, and `kernova dev` finds its own tools whatever the package manager. `--yes` skips the questions. See [Create a Project](/framework/create-project/).

## Things that now hold

- **Budgets survive a restart,** reset by the clock, and can't be overrun by intents running at once. See [Budgets](/guides/budgets/).
- **Workflow runs carry on after a restart,** approvals and waits included.
- **An agent can load only its own skills,** and run only its own skills' scripts.

## Also in this release

- 2.4.0 and 2.4.1, which weren't published to npm before, are included: enforced agent time limits and retries, `app.stream()` through the agent, and memories kept per user.
- The docs moved to **docs-app.kernova.site**, with commands for npm, pnpm, Yarn and Bun, this Versions section, and a Community section.
