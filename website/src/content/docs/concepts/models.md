---
title: Models
description: How agents get a model to think with — any provider, free or paid, with a chain that answers when one fails.
sidebar:
  order: 4
---

An agent thinks with a **model**. Kernova doesn't tie you to one: it has 31 providers built in, and every model call goes through one **model router** that picks the model, sends the request in the provider's own format, and moves to the next model in the chain when one can't answer.

## Naming a model

A model is a provider and a model name. Set the project's default in `kernova.config.ts`, or with an environment variable:

```typescript
// kernova.config.ts
export default defineConfig({
  model: { provider: 'free', model: 'smart' },   // the free tiers of the providers you have keys for
});
```

```bash
KERNOVA_MODEL=free                         # the same, without a config
KERNOVA_MODEL=anthropic:claude-sonnet-5-5  # a paid model, with ANTHROPIC_API_KEY set
```

Each agent can choose its own (`model: 'free:fast'` in `defineAgent`), so a quick classifier and a careful writer don't have to share one.

## The providers

| Kind | Providers | Key |
|---|---|---|
| **Free** | Groq, Cloudflare Workers AI, Google Gemini, OpenRouter, Z.ai, SambaNova; Cerebras and Cohere trials | A free key from the provider |
| **Keyless** (while developing) | LLM7, AI Horde | None |
| **Paid APIs** | OpenAI, Anthropic, Gemini, DeepSeek, Mistral, xAI, Qwen, Moonshot, Together, Fireworks, Perplexity, NVIDIA, Hugging Face and more | Your own |
| **Cloud platforms** | Azure OpenAI, AWS Bedrock, Google Vertex AI | Your cloud account |
| **On your machine** | Ollama, LM Studio, vLLM, llama.cpp | None |

Kernova finds the ones you have keys for: set `GROQ_API_KEY`, `OPENAI_API_KEY` or any other provider's key, and that provider is ready. `kernova doctor` tests each one.

## Chains: one fails, the next answers

A model can be rate-limited, out of quota or down. Every model has a **chain** of models to try after it:

```typescript
export default defineConfig({
  model: {
    provider: 'openai',
    model: 'gpt-5.2',
    fallbacks: ['free'],   // when GPT-5.2 can't answer, the free models do
  },
});
```

- **Failing models are paused, for a time that fits the failure.** A rate limit pauses that model for as long as the provider says. A rejected key pauses its whole provider for 10 minutes, so the next requests don't wait on it.
- **Fallbacks cover everything:** normal replies, streamed replies, tool calls and scheduled jobs. A stream switches models only before its first word, so you never get half of one answer and half of another.
- **When the whole chain fails,** the error lists what happened with each model and when to try again.

The [Failover guide](/guides/providers/#failover) has the full table of pauses.

## What the router adds to every model

| Feature | What it does |
|---|---|
| **Requests fit their model** | Tool calls go to models that call tools, images to models that see, long prompts to models with room |
| **Tool calls written as text** | Open models sometimes write a tool call into their answer as text; Kernova turns it into a real call |
| **Response cache** | `KERNOVA_MODEL_CACHE=on`: an identical low-temperature request is answered from memory, with no tokens spent |
| **Reasoning, structured output, prompt caching** | One setting each, sent in the format each provider expects |
| **Embeddings, speech, transcription, images** | `kernel.models.embed()`, `transcribe()`, `speak()`, `generateImage()`, with free options for each |
| **The model API** | Your app can serve its models, free ones included, to Claude Code, OpenAI SDKs or Ollama clients |
| **Usage** | Tokens and cost per model, for [budgets](/concepts/budgets/) and the dashboard |

## In code

```typescript
const reply = await kernel.models.complete({
  provider: 'free',
  model: 'fast',
  messages: [{ role: 'user', content: 'Name three uses for a paperclip.' }],
});

console.log(reply.content);   // the answer
console.log(reply.provider);  // which provider answered: the chain may have moved on
```

`kernel.models.stream()` is the same, a piece at a time.

## Next

- [Free Models](/concepts/free-models/): how Kernova gives every app a model at no cost.
- [Providers guide](/guides/providers/): every provider, its settings and features.
