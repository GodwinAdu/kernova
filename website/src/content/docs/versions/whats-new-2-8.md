---
title: What's New in 2.8
description: Agents show what they're doing while they work, stream every word even when they use tools, and can run their own loop.
sidebar:
  badge:
    text: New
    variant: tip
---

Kernova 2.8 (released 2026-12-28) is about the wait between a question and its answer. An agent that used a tool used to go quiet, then send the rest of its answer all at once. Now people see what it's doing, and read the answer as it's written.

To upgrade, see [Upgrading](/versions/upgrading/#from-27-to-28). Every change is in the [Changelog](/versions/changelog/).

## Show what the agent is doing

Give a tool a `status`:

```typescript
// tools/calendar.ts
import { defineTool } from '@kernova/framework';

export default defineTool({
  name: 'calendar',
  description: 'Look at the calendar',
  status: 'Checking your calendar…',
  parameters: {},
  execute: async () => ({ events: [] }),
});
```

The chat page gets it from the hook:

```tsx
const { messages, send, streamingContent, status } = useAgentStream('assistant');

{status && <p>{status}</p>}
```

New projects show it already. A tool without a `status` says "Using calendar…". See [Show what a tool is doing](/framework/tools/#show-what-a-tool-is-doing).

## Run your own loop

An agent's `handler` can now decide every step itself and keep what Kernova gives you:

- `ctx.model()` calls any provider, or the [free models](/concepts/free-models/), with fallbacks and retries. The calls count in the agent's budget and show in Studio.
- `ctx.useTool()` runs a tool, with its checks and approval.
- `ctx.emit()` and `ctx.status()` reach the person who is waiting.
- `ctx.history` has the conversation so far, and `ctx.signal` says when the person has left.

There is a complete example in [Run your own loop](/framework/agents/#run-your-own-loop).

## Conversations models understand better

Earlier messages now reach the model as real turns. They used to be pasted into the new message, and the agent's instructions were sent twice. Requests are smaller, and models no longer mix up old messages with the new one.

## Two apps at once

`kernova dev` for a second app used to report ready while the first app was answering on its port, so the second app's chat talked to the wrong agents. Now the second app's agents move to a free port, and your page is told where.

## Also in this release

- **`"store": false`** on a request answers without saving the messages.
- **An agent that runs out of steps** answers with what it found so far.
- **`kernova <command> --help`** prints help. `kernova dev --help` used to start the app.
- **Free models standing in for a paid one** no longer refuse a request because of the paid model's reasoning settings.
