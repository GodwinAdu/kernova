---
title: The Kernel
description: How Kernova's pieces fit together, from a request to an answer with its evidence.
sidebar:
  order: 1
---

The **kernel** is the runtime at the centre of every Kernova app. Your app hands it a goal; the kernel decides which agent handles it, gives that agent a model, tools and memory, keeps it within its permissions and budget, and records every step.

Read this page first. Each idea in **bold** below has its own page in this section.

## One request, start to finish

```
Your app ── "Summarise this ticket" ──▶ Intent
                                          │
                     ┌────────────────────┤ checks: who is asking, is it allowed,
                     │                    │ does it fit the budget
                     ▼                    ▼
               Identity & Budgets      Agent  ◀── picked by name or by what it can do
                                          │
             ┌───────────┬────────────────┼─────────────┬──────────────┐
             ▼           ▼                ▼             ▼              ▼
          Models       Tools            Skills       Memory         Teams
      (free or paid,  (search, APIs,   (instructions (what it knows (other agents
       with failover)  your code)       it loads)     about you)     it hands work to)
                                          │
                                          ▼
                               Result + evidence ──▶ Events (every step recorded)
```

1. **[Intent](/concepts/intents/).** A goal with structure: what to do, for whom, how urgent, and which agent should do it. Your app never sends a bare prompt.
2. **[Identity](/concepts/identity/) and [Budgets](/concepts/budgets/).** The kernel checks who is asking and whether they may, and reserves the intent's likely cost before any model is called.
3. **[Agent](/concepts/agents/).** The intent goes to the agent you named, or to the one whose capabilities match.
4. **[Models](/concepts/models/).** The agent thinks with a model, chosen from a chain: when one fails or runs out of quota, the next answers. With **[free models](/concepts/free-models/)** that chain costs nothing.
5. **[Tools](/concepts/tools/), [Skills](/concepts/skills/) and [Memory](/concepts/memory/).** The model calls tools to act, loads skills when a task needs them, and gets the memories that matter to this request.
6. **[Teams](/concepts/teams/).** An agent can hand part of the work to other agents.
7. **Result.** The answer comes back with its evidence: the tools used, the model that answered, the tokens spent.
8. **[Events](/concepts/events/).** Every step above was recorded, so you can trace why an agent said what it said.

The same kernel also runs work nobody asked for at that moment: **[workflows](/concepts/workflows/)** with several steps and human approval, and **[triggers and schedules](/concepts/triggers/)** that start agents on a timer or an event.

## Three ways to use it

| You write | You get | Start with |
|---|---|---|
| Files in `agents/`, `skills/`, `triggers/` | A full-stack app (Next.js, React or Expo) with an agent server behind one URL | [Create a Project](/framework/create-project/) |
| `app.agent()`, `app.tool()`, `app.ask()` | The kernel inside your own Node.js app, set up for you | [`@kernova/sdk`](/getting-started/quick-start/) |
| `new KernovaKernel({...})` | Every part directly, for full control | [Core API](/api/core/) |

All three run the same kernel, so what you learn here applies to each.

## Starting the kernel yourself

```typescript
import { KernovaKernel } from '@kernova/core';

const kernel = new KernovaKernel({ environment: 'development' });
await kernel.start();

const intent = await kernel.submit({
  goal: 'Summarise the open support tickets',
  intentType: 'analysis',
  priority: 'medium',
});

console.log(intent.result?.summary);
await kernel.stop();
```

With no model set and no key, this answers with the free models while you develop (see [Free Models](/concepts/free-models/)).

The kernel's parts are properties on it: `kernel.models`, `kernel.memoryEngine`, `kernel.events`, `kernel.identity`, `kernel.budget`, `kernel.workflows`, `kernel.scheduler`, `kernel.triggers` and more. Each page in this section shows the part it describes.

## Where it keeps things

Everything the kernel needs to remember goes in one folder, `kernova-data/` by default:
- memories and conversations;
- events;
- budget use and free-model counts;
- workflow runs, so they carry on after a restart.

The kernel's own records are in SQLite (`kernova-data/kernova.db`; `dataDir` moves the folder). In a framework project, memory and conversations move to PostgreSQL when `DATABASE_URL` is set. A kernel made with `ephemeral: true` keeps everything in memory, for tests.
