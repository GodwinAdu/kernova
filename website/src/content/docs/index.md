---
title: Kernova — The Intelligent Systems Runtime
description: The Intelligent Systems Runtime
sidebar:
  hidden: true
banner:
  content: |
    Kernova 2.6 is out: free models in Claude Code, Codex and your other tools, with one command. <a href="/versions/whats-new-2-6/">See what's new</a>
---

**Stop rebuilding AI infrastructure from scratch.** Kernova gives you everything you need to build intelligent applications — memory, agents, tools, events, auth, and orchestration — in one cohesive runtime.

<div class="not-content kn-cards">
  <a href="/framework/introduction/">
    <span class="kn-card-icon">🏗️</span>
    <strong>Framework</strong>
    <span>Full-stack AI apps with Next.js</span>
  </a>
  <a href="https://kernovacloud.com">
    <span class="kn-card-icon">☁️</span>
    <strong>Kernova Cloud</strong>
    <span>Deploy agents in one command</span>
  </a>
  <a href="https://kernovacloud.com/docs">
    <span class="kn-card-icon">📚</span>
    <strong>Cloud Docs</strong>
    <span>Platform guides & references</span>
  </a>
  <a href="/api/core/">
    <span class="kn-card-icon">📖</span>
    <strong>API Reference</strong>
    <span>Complete API documentation</span>
  </a>
</div>

## Free models, built in

**Build and ship an AI app without a model bill.** Set the model to `free`, and Kernova answers with the free tiers of the providers you have keys for: Groq, Gemini, Cloudflare, OpenRouter and more. It counts each one's limits, picks the best model that has quota left, and moves on before a request can fail.

```bash
npx create-kernova-app my-app   # starts on free models, and helps you get a free key
```

- **No card, no key to start.** While you develop, an app answers even with no key at all.
- **Free tiers, combined.** Every free model on every key you have, chosen by reliability, speed and strength.
- **Free as a backup.** Put `fallbacks: ['free']` behind a paid model, and an outage or an empty quota never takes your app down.
- **Kernova pays nothing and charges nothing.** The keys are yours, straight from each provider.
- **Free models in Claude Code, Cursor and more.** `npx @kernova/cli free` serves them on your computer in the OpenAI, Anthropic and Ollama APIs ([try it in five minutes](/guides/free-models-in-your-tools/#try-it-in-five-minutes)).

[How free models work →](/concepts/free-models/)

## The Problem

Every team building AI-powered applications ends up rebuilding the same things:

- How do I give my AI memory?
- How do I let it call functions?
- How do I track what it did?
- How do I control costs?
- How do I coordinate multiple AI agents?
- How do I secure it for production?

Kernova solves all of these with one `npm install`.

## See It In Action

```typescript
import { Kernova } from '@kernova/sdk';

// Start in one line
const app = await Kernova.create();

// Give it personality
app.agent('assistant', {
  instructions: 'You are a helpful coding assistant. Be concise.',
});

// Give it abilities
app.tool('search_docs', {
  description: 'Search the documentation for relevant information',
  parameters: { type: 'object', properties: { query: { type: 'string' } } },
  execute: async ({ query }) => searchMyDocs(query),
});

// Use it
const { answer } = await app.ask('How do I set up authentication in Express?');
console.log(answer);

// It remembers (persists across restarts)
await app.remember('User is building an Express app', 'longterm');

// Clean up
await app.close();
```

That's a working AI application with memory, tool use, and persistence. **5 minutes, not 5 weeks.**

## Why Kernova?

| Without Kernova | With Kernova |
|---------------|-----------|
| Pick an LLM SDK, build a wrapper | `app.agent('name', { instructions })` |
| Build a memory system from scratch | `app.remember()` / `app.recall()` — built-in, persistent |
| Implement function calling manually | `app.tool()` — agents use tools automatically |
| Build auth, rate limiting, budgets | Built-in: API keys, roles, token limits |
| No observability into AI decisions | Every action emits events, viewable in Studio |
| Pay for every model call from day one | `model: 'free'`: the free tiers of Groq, Gemini, Cloudflare and more, counted and combined |
| Locked to one model provider | 31 providers, including Azure OpenAI, AWS Bedrock, and Vertex AI, switch with zero code changes |
| Months of infrastructure work | `npm install @kernova/sdk` — done in minutes |

## Get Started

```bash
npm install @kernova/sdk
```

Then follow the [Getting Started guide →](/getting-started/introduction/)

## How It Compares

```
Node.js     = Runtime for JavaScript
Docker      = Runtime for Containers  
Kubernetes  = Runtime for Services
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Kernova       = Runtime for Intelligent Systems
```

Just as you don't write your own HTTP server to build a web app, you shouldn't write your own AI infrastructure to build an intelligent app.
