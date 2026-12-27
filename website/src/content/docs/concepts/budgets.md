---
title: Budgets & Limits
description: Caps on tokens, cost and requests, so an agent can't spend more than you meant it to.
sidebar:
  order: 14
---

An agent decides for itself how many model calls a task takes. A loop that goes wrong, or a user who sends a thousand requests, can cost far more than you expected. **Budgets** cap what can be spent, and **rate limits** cap how fast requests come in.

## Two levels

| Level | Set on | Caps | Counted |
|---|---|---|---|
| **An agent** | `budget` in `defineAgent` | Requests a minute, tokens, estimated cost | Tokens and cost per calendar month (UTC) |
| **The kernel** | `kernel.budget` | Everything, each user, each intent | Per hour, per day and in total |

```typescript
// One agent: at most 20 requests a minute, 2 million tokens and $5 a month
export default defineAgent({
  name: 'Researcher',
  instructions: 'Find and summarise sources.',
  budget: { maxRequestsPerMinute: 20, maxTokens: 2_000_000, maxCostUsd: 5 },
});
```

```typescript
// The whole app, and each user
kernel.budget.setGlobalBudget({ maxCostUsd: 50, maxTokensPerIntent: 10_000, requestsPerMinute: 60 });
kernel.budget.setIdentityBudget(userId, { maxTokensPerDay: 100_000, maxCostPerDayUsd: 1 });
```

A request to an agent over its limit gets HTTP `429`. An intent that doesn't fit a kernel budget is refused with `Budget exceeded: <reason>`.

## How the kernel keeps to a budget

1. **Before an intent starts,** its likely cost is reserved. If it doesn't fit beside what's been used and what other running intents have reserved, it's refused. Two intents running at once can't both take the last of a budget.
2. **Between model calls,** a running intent is checked against what it has really used. Once it reaches a limit, its next model call isn't made.
3. **When it ends,** its real use is charged and its reservation released.

The cost of each call is the provider's own figure when it reports one, $0 for a free model, otherwise an estimate of about $3 per million tokens.

## Usage survives restarts

Usage is saved: an agent's in `kernova-data/agent-budgets.json`, the kernel's in its database. Restarting the app doesn't reset anyone's spending. Hourly and daily limits reset with the clock (UTC); an agent's monthly count resets on the 1st.

Every refusal by the kernel is an [event](/concepts/events/) (`governance.budget.exceeded`), so you can alert on it.

## Budgets and free models

Calls to [free models](/concepts/free-models/) cost you nothing, and budgets count them that way: their tokens count toward token limits, and their cost counts as $0. An agent on `free:fast` with `maxCostUsd: 5` never uses up its cost limit; give it `maxTokens` too if you want to cap how much it does.

The check before an intent starts still reserves an estimate, since it can't know yet which model will answer. That reservation is released when the intent ends, and only the real cost is kept.

The free tiers' own limits are counted separately, per model, so that Kernova can skip a model before it runs out. Free models are a good fit for agents that run unattended, on a [schedule or a trigger](/concepts/triggers/).

## Next

- [Budget & Rate Limiting guide](/guides/budgets/): monitoring, resetting and cost estimates.
- [Identity & Auth](/concepts/identity/): who a per-user budget belongs to.
