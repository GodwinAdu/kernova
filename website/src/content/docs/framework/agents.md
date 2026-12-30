---
title: Defining Agents
description: Create AI agents using file-based routing.
---

Agents are defined as files in the `agents/` directory. Each file becomes an API endpoint automatically.

## File-Based Routing

```
agents/
├── assistant.agent.ts    → POST /api/agents/assistant
├── support.agent.ts      → POST /api/agents/support
├── research.agent.ts     → POST /api/agents/research
└── sales/
    └── qualify.agent.ts  → POST /api/agents/sales/qualify
```

The file name (minus `.agent.ts`) becomes the route.

## Basic Agent

```typescript
// agents/assistant.agent.ts
import { defineAgent } from '@kernova/framework';

export default defineAgent({
  name: 'Assistant',
  model: 'gpt-4o',
  instructions: `
    You are a helpful AI assistant.
    Be concise and accurate in your responses.
  `,
});
```

That's it. This agent is now accessible at `POST /api/agents/assistant`.

## Agent with Tools

```typescript
// agents/support.agent.ts
import { defineAgent } from '@kernova/framework';

export default defineAgent({
  name: 'Support Agent',
  model: 'gpt-4o',
  instructions: `
    You are a customer support agent.
    Always search the knowledge base before answering.
    If you can't resolve the issue, offer to escalate.
  `,
  tools: ['search-kb', 'create-ticket'],
  memory: {
    type: 'conversational',
    ttl: '30d',
  },
});
```

## Agent with Custom Handler

For full control over execution, provide a `handler` function:

```typescript
// agents/router.agent.ts
import { defineAgent } from '@kernova/framework';

export default defineAgent({
  name: 'Router',
  instructions: 'Route requests to the right agent',
  handler: async (ctx) => {
    // Custom logic — no LLM needed
    if (ctx.input.includes('billing')) {
      const result = await ctx.delegate('billing', ctx.input);
      return result;
    }
    
    if (ctx.input.includes('technical')) {
      const result = await ctx.delegate('support', ctx.input);
      return result;
    }

    return { content: 'How can I help you today?' };
  },
});
```

### Run your own loop

A handler can decide each step itself and still use everything Kernova has: `ctx.model()` makes one model call, with any provider or the [free models](/concepts/free-models/), their fallbacks and retries. The calls count in the agent's budget and show in Studio.

```typescript
// agents/researcher.agent.ts
import { defineAgent, type ModelMessage } from '@kernova/framework';

const search = {
  name: 'search',
  description: 'Search the web',
  parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
};

export default defineAgent({
  name: 'Researcher',
  instructions: 'Search first, then answer with links.',
  tools: ['web-search'],
  handler: async (ctx) => {
    const messages: ModelMessage[] = [
      { role: 'system', content: `Search first, then answer with links.${ctx.memories}` },
      ...ctx.history,
      { role: 'user', content: ctx.input },
    ];
    let answer = '';
    for (let step = 0; step < 5; step++) {
      const reply = await ctx.model({ messages, tools: step < 4 ? [search] : undefined, onText: ctx.emit });
      answer = reply.content;
      if (!reply.toolCalls?.length) break;

      messages.push({ role: 'assistant', content: reply.content, toolCalls: reply.toolCalls, providerData: reply.providerData });
      for (const call of reply.toolCalls) {
        ctx.status(`Searching for ${call.arguments.query}…`);
        const found = await ctx.useTool('web-search', call.arguments);
        messages.push({ role: 'tool', toolCallId: call.id, content: JSON.stringify(found) });
      }
    }
    return answer;
  },
});
```

| `ctx` | |
|---|---|
| `input`, `history`, `threadId`, `user` | The message, the conversation before it, and whose it is |
| `memories` | What Kernova remembers about the user, ready for your instructions |
| `callerInstructions` | System messages sent to `/v1/chat/completions`; empty elsewhere |
| `data` | The `context` sent with the request |
| `model(request)` | One model call. Returns `content`, `toolCalls` and `usage`; `onText` gets the text as it's written |
| `useTool(name, params)` | Runs a tool, with its checks and approval. Name it as in `tools`: `web-search` for a built-in tool, or your tool's name |
| `emit(text)`, `status(text)` | Send a piece of the reply, or show what you're doing |
| `signal` | Aborted when the person closes the page or presses stop |
| `trigger`, `autonomous` | What started the run, when no person did |

## Agent Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `name` | string | required | Display name |
| `instructions` | string | required | System prompt |
| `model` | string | project default | A named model from `models` in `kernova.config.ts`, or a model ID for the default provider |
| `tools` | string[] | `[]` | Tool names this agent can use |
| `memory` | object | `{ type: 'conversational' }` | Memory configuration |
| `temperature` | number | provider default | LLM temperature |
| `maxTokens` | number | provider default | Max response tokens |
| `reasoning` | object | — | `{ effort?, budgetTokens?, includeThoughts? }`: how much reasoning models think (`effort`: `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`). See [Reasoning](/guides/providers/#reasoning) |
| `responseFormat` | object | text | `{ type: 'json' }`, or `{ type: 'json_schema', schema }` to answer with JSON matching a JSON Schema |
| `promptCache` | boolean | `false` | Prompt caching for Claude and Bedrock (others cache automatically) |
| `capabilities` | string[] | `[]` | Capability tags for routing |
| `handler` | function | — | Custom execution handler |
| `middleware` | string[] | all middleware | Names of the [middleware](/framework/middleware) to run (`[]` = none) |
| `skills` | string[] | — | [Skills](/framework/skills) the agent can use: `SKILL.md` folders (loaded when a request needs them) or `defineSkill` modules (instructions, knowledge, tools, MCP servers added up front) |
| `mcp` | string[] | — | [MCP servers](/framework/mcp-integration) whose tools this agent can use |
| `schedule` | string/array | — | Cron schedules: `[{ cron, goal, catchUp? }]` (a string runs with a generic goal). Times missed while the app was stopped are logged and sent as `scheduler.job.missed`; `catchUp: true` runs the task once at start for them |
| `triggers` | array | — | `[{ event, goal, priority?, cooldown?, filter? }]`: run when a kernel event matches `event` (a glob like `deploy.*`), a cron expression, or an interval (`schedule.5m`). `filter` (event triggers) matches the event's data, e.g. `{ channelType: 'whatsapp' }` |
| `safety` | boolean/object | project's | Free safety checks on what users send (and optionally answers); `false` turns the project's off for this agent. See [`safety`](/framework/config-reference/#safety) |
| `budget` | object | — | `{ maxRequestsPerMinute?, maxTokens?, maxCostUsd? }`. Requests over the limit get `429`; tokens and estimated cost are counted per calendar month (UTC) and saved in `kernova-data/agent-budgets.json`, so they survive restarts |
| `reflection` | object | project setting (off) | `{ enabled, threshold?, maxAttempts? }`: an extra model call grades each answer and regenerates weak ones |
| `timeoutMs` | number | `120000` | How long one request to this agent may take, in ms. Past it the request fails with "Agent ... timed out after N ms". `0` turns the limit off. The model call already sent isn't cancelled; its answer is dropped |
| `retries` | number | `1` | How many more times a model call is tried after a passing failure: rate limit (429), server error (5xx), timeout or network error. Waits 1 s, then twice as long each time. Other errors, and tools that already ran, are never repeated. A streamed answer is retried only before its first token |
| `permissions` | string[] | — | Declarative only: recorded, not enforced |
| `channels` | string[] | — | Declarative only: connect channels yourself (see [Channels](/guides/channels)) |
| `remoteAgents` | string[] | — | Declarative only: `ctx.askRemote()` can call any remote agent defined in `agents/remotes/` |

## Memory Types

```typescript
// No memory (stateless)
memory: { type: 'none' }

// Conversational (per-thread, auto-expires)
memory: { type: 'conversational', ttl: '7d' }

// Persistent (long-term knowledge)
memory: { type: 'persistent', ttl: '90d' }
```

## Scheduled Agents

Run agents on a schedule (cron jobs):

```typescript
export default defineAgent({
  name: 'Report Generator',
  instructions: 'Generate a daily summary of key metrics',
  schedule: [
    { cron: '0 9 * * *', goal: 'Generate morning report' },
    { cron: '0 17 * * *', goal: 'Generate end-of-day summary' },
  ],
});
```

## Testing Agents Locally

Once you run `kernova dev`, you can test agents via curl:

```bash
curl -X POST http://localhost:3000/api/agents/assistant \
  -H "Content-Type: application/json" \
  -d '{"input": "What is Kernova?"}'
```

Response:

```json
{
  "content": "Kernova is a full-stack AI agent framework...",
  "threadId": "thread_abc123",
  "agent": "assistant",
  "metadata": { "model": "gpt-4o", "durationMs": 1200 }
}
```
