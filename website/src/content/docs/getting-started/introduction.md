---
title: What is Kernova?
description: Understand what Kernova is, who it's for, and how it works.
---

Kernova is a **runtime for intelligent software**. It provides the infrastructure layer between your application and AI models — handling memory, tool execution, agent orchestration, events, security, and cost control so you can focus on building your actual product.

## Who is it for?

- **Developers building AI-powered applications** who don't want to spend months on infrastructure
- **Teams that need production-ready AI** with auth, budgets, audit trails, and observability
- **Anyone using LLMs** who wants structured, testable, governable AI behavior (not just chat)

## What does it actually do?

Think of Kernova as providing **7 things** you'd otherwise build yourself:

### 1. Agents (not just prompts)

Instead of raw API calls to OpenAI, you define agents with instructions, capabilities, and tools:

```typescript
app.agent('code-reviewer', {
  instructions: 'Review code for security issues. Be specific about line numbers.',
});
```

Agents are not chat wrappers — they're capability-bearing entities that can use tools, access memory, and delegate to other agents.

### 2. Memory (that persists)

Your AI remembers things across sessions. Five layers from "current task" to "company knowledge":

```typescript
await app.remember('This project uses PostgreSQL and TypeScript', 'longterm');

// Later (even days later) — the agent knows this
const { answer } = await app.ask('What database should I use for this feature?');
// → "Since your project uses PostgreSQL, I'd suggest..."
```

### 3. Tools (that agents use autonomously)

Give your agent functions it can call. The AI decides when to use them:

```typescript
app.tool('get_user', {
  description: 'Look up a user by their email address',
  parameters: { type: 'object', properties: { email: { type: 'string' } } },
  execute: async ({ email }) => db.users.findByEmail(email),
});

// Agent automatically calls get_user when needed
const { answer } = await app.ask('What plan is alice@company.com on?');
```

### 4. Events (everything is tracked)

Every action emits a structured event. You always know what happened, when, and why:

```typescript
kernel.events.subscribe(['intent.*'], (event) => {
  // intent.created, intent.executing, intent.completed, intent.failed
  console.log(event.eventType, event.data);
});
```

Events persist to SQLite. Query them, build dashboards, create audit logs.

### 5. Identity & Auth (production-ready)

API keys, role-based permissions, organizations — not bolted on later, built in from day one:

```typescript
const { plaintext } = kernel.identity.createApiKey({
  name: 'production',
  ownerId: userId,
  permissions: ['intent:submit', 'memory:read'],
});
```

### 6. Budget Control (no surprise bills)

Set token limits, cost caps, and rate limits. The runtime enforces them:

```typescript
kernel.budget.setGlobalBudget({ maxTokens: 1_000_000, maxCostUsd: 50.00 });
// If an agent tries to exceed this → request rejected with clear error
```

### 7. Multi-Agent (agents that collaborate)

Agents can delegate tasks to specialized agents:

```typescript
const research = await tools.delegate('researcher', 'Find recent papers on RAG');
const summary = await tools.delegate('writer', `Summarize: ${research.response}`);
```

## How does it work under the hood?

```
Your App → submits an Intent (structured goal)
    ↓
Kernova Kernel → checks permissions, checks budget
    ↓
Agent Registry → selects the best agent for the job
    ↓
Agent → reasons with a model (free or paid, with failover), calls tools, accesses memory
    ↓
Result → returned with evidence trail
    ↓
Events → every step recorded in SQLite
```

Every interaction follows this flow. It's predictable, auditable, and debuggable.

[The Kernel](/concepts/kernel/) walks through each step.

## What model providers does it support?

Kernova is **model-agnostic**, and it can be **free**:

- **Free models, built in:** `model: 'free'` uses the free tiers of Groq, Gemini, Cloudflare Workers AI, OpenRouter, Z.ai and more, with each one's limits counted. With no key at all, keyless models answer while you develop. See [Free Models](/concepts/free-models/).
- **Paid APIs:** OpenAI, Anthropic, Google Gemini, DeepSeek, Mistral, xAI, Cohere, Together AI, Fireworks, Perplexity and more.
- **Cloud platforms:** Azure OpenAI, AWS Bedrock, Google Vertex AI.
- **On your machine:** Ollama, LM Studio, vLLM, llama.cpp (no API key needed).
- **Any OpenAI-compatible API** (via config).

Switch providers by changing one setting; your code doesn't change. Each model can have a chain of others behind it, so when one fails the next answers. See [Models](/concepts/models/).

## What's the developer experience like?

```bash
# Create a project
Kernova init my-app && cd my-app && npm install

# Start development (hot-reload + web dashboard)
Kernova dev

# Edit src/agents/assistant.ts → auto-reloads
# Open http://localhost:4200 → see events, memory, agents live

# Deploy
Kernova deploy docker
docker build -t my-app . && docker run -p 4200:4200 my-app
```

## Next Steps

Ready? [Install Kernova →](/getting-started/installation/)

Want to understand the architecture? [Read the concepts →](/concepts/intents/)

Build a full-stack app? [Kernova Framework →](/framework/introduction/)

Deploy to production? [Kernova Cloud →](https://kernovacloud.com)

## The Kernova Ecosystem

Kernova is more than a runtime — it's a complete platform:

| Package | Description |
|---------|-------------|
| [`@kernova/core`](https://npmjs.com/package/@kernova/core) | The AI runtime: agents, tools, memory, model routing |
| [`@kernova/framework`](https://npmjs.com/package/@kernova/framework) | Full-stack framework with Next.js and React hooks |
| [`@kernova/cli`](https://npmjs.com/package/@kernova/cli) | Deploy, dev, and manage from your terminal |
| [`@kernova/sdk`](https://npmjs.com/package/@kernova/sdk) | High-level API over the runtime: agents, tools and memory in a few lines |
| [`@kernova/client`](https://npmjs.com/package/@kernova/client) | Call agents from browser or Node.js |
| [Kernova Cloud](https://kernovacloud.com) | Hosting platform with databases, sandboxes, and agent registry |
