---
title: Budget & Rate Limiting
description: Control costs and prevent abuse with token budgets and rate limits.
---

Kernova enforces spending and rate limits to prevent runaway costs.

## Setting Budgets

```typescript
// Global limits
kernel.budget.setGlobalBudget({
  maxTokens: 1_000_000,        // Total token limit
  maxCostUsd: 50.00,           // USD spending cap
  maxTokensPerIntent: 10_000,  // Single intent limit
  requestsPerMinute: 60,       // Rate limit
});

// Per-identity limits
kernel.budget.setIdentityBudget(userId, {
  maxTokensPerDay: 100_000,
  maxTokensPerHour: 20_000,
  requestsPerMinute: 10,
  maxCostPerDayUsd: 5.00,
});
```

## How It Works

1. **Before an intent starts,** its likely cost is reserved: the goal and the agent's instructions (about 4 characters a token), plus the agent's `maxTokens` for the answer (1,024 without one). If that doesn't fit beside what's used and what running intents reserved, the intent is refused with `Budget exceeded: <reason>`. Two intents at once can't both take the last of a budget.
2. **Between model calls,** a running intent is checked again with what it has really used. Once that reaches a limit, its next model call isn't made: the intent fails with `Budget exceeded: <reason>`. A tool loop can go past a limit by one model call at most. With `maxTokensPerIntent`, an intent stops when it has used that many tokens.
3. **After the intent,** succeeded or failed, what it really used is charged and its reservation is released. The model's own cost is used when the provider reports one, $0 for a free model, otherwise about $3 per million tokens.
4. Each refusal emits `governance.budget.exceeded`.

A budget stop is never retried as a passing model failure (see `retries`).

## Usage survives restarts

Usage is kept in the kernel's database, `<dataDir>/kernova.db` (table `budget_usage`), so a restart doesn't reset anyone's spending. An `ephemeral` kernel keeps it in memory. The limits themselves are code: set them again at start, as above.

Hourly and daily limits go by the clock (UTC): this hour's and today's usage start again on their own. Hours and days older than yesterday are deleted.

To keep usage somewhere else, pass a `BudgetStore` (`get`, `add`, `clear`, `prune`) to `new BudgetManager(eventBus, { store })`. `InMemoryBudgetStore` and `SqliteBudgetStore` are exported.

## Monitoring Usage

```typescript
const usage = kernel.budget.getUsage(userId);
console.log(`Today: ${usage.tokensToday} tokens, $${usage.estimatedCostUsd.toFixed(2)}`);

const global = kernel.budget.getGlobalUsage();
console.log(`Total: ${global.totalTokens} tokens across ${global.totalRequests} requests`);
```

## Resetting Counters

Nothing needs to run on a schedule. To start this hour's or today's counts again early:

```typescript
kernel.budget.resetHourly();
kernel.budget.resetDaily();
```

## Cost Estimation

When a provider reports a call's cost, that figure is used. Calls to [free models](/concepts/free-models/) count as $0. For any other call, Kernova estimates ~$3 per million tokens (average across providers). This is a rough estimate for budgeting — actual costs depend on your provider and model.
