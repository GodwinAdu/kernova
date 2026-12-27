---
title: Teams
description: Agents that hand work to each other — one agent per job, working together on bigger tasks.
sidebar:
  order: 9
---

One agent that does everything ends up with long instructions and too many tools. It's usually better to have several focused agents (a researcher, a writer, a reviewer) and let them hand work to each other.

Kernova gives you two ways to do that.

## 1. An agent asks another: delegation

In an agent's handler, `ctx.delegate()` sends a request to another agent and returns its answer. You decide who does what:

```typescript
export default defineAgent({
  name: 'Router',
  instructions: 'Send each question to the right specialist.',
  handler: async (ctx) => {
    if (/invoice|refund|charge/i.test(ctx.input)) {
      return ctx.delegate('billing', ctx.input);
    }
    return ctx.delegate('support', ctx.input);
  },
});
```

Use this when the routing is simple and you want it in your own code.

## 2. A team: Kernova organises the work

`defineTeam` names the members, their roles and how work moves between them. Kernova then breaks the task down, assigns the parts and collects the results:

```typescript
// agents/teams/content.ts
export default defineTeam({
  name: 'Content Team',
  strategy: 'hierarchical',
  members: [
    { agent: 'editor', role: 'lead', canDelegate: true, canApprove: true },
    { agent: 'researcher', role: 'member', specialization: ['sources', 'facts'] },
    { agent: 'writer', role: 'member', specialization: ['drafts', 'tone'] },
  ],
});
```

| Strategy | How work moves |
|---|---|
| `hierarchical` | The lead breaks the task down, assigns the parts and reviews the results (the usual choice) |
| `sequential` | Each member in turn, in the order listed |
| `pipeline` | Each member's output is the next member's input |
| `collaborative` | Members hand work to each other freely, with the lead coordinating |
| `round-robin` | Tasks shared out evenly |
| `broadcast` | Every member does the same task, and the best result wins |

Members share a **workspace** for notes and partial results. Each team gets an HTTP route (`POST /v1/teams/<name>/execute`) and a React hook, `useTeam`.

## Kept in check

- **Delegation has a depth limit.** An agent that delegates to one that delegates again can't loop forever: after `maxDelegationDepth` levels (5 by default), the delegation fails with an error.
- **Each member keeps its own model, tools, skills and budget.** A team can mix models: a [free](/concepts/free-models/) `free:fast` researcher with a paid writer, for example.
- **Every hand-off is an [event](/concepts/events/)**, so you can trace who did what.

## Next

- [Multi-Agent guide](/framework/multi-agent/): routing, pipelines and parallel patterns.
- [Teams & Delegation guide](/framework/teams/): every strategy, the workspace and the HTTP API.
