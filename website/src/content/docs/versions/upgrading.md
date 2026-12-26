---
title: Upgrading
description: How to move a Kernova app to the latest version, and what changes on the way.
---

Upgrade the `@kernova` packages together, then read the section for the version you're coming from. Each section lists only what may need a change in your app; everything else is in the [Changelog](/versions/changelog/).

## Upgrade the packages

For a framework project (made with `create-kernova-app`):

```bash
npm install @kernova/framework@latest @kernova/core@latest @kernova/cli@latest
```

For an app on the SDK:

```bash
npm install @kernova/sdk@latest @kernova/core@latest @kernova/types@latest
```

Then build and run your tests.

## From 2.3 or 2.4 to 2.5

Nothing is removed. Check these:

- **An app that sets no model** now uses free models, and with no AI key at all answers with keyless ones while developing. In production those are off, and the app fails with `NoFreeModelError`, which names the free keys to get. If your app relied on a provider's key being found in the environment, nothing changes: that provider is still the default.
- **Budgets survive a restart** and reset by the clock (UTC). Before, a reached hourly or daily limit stayed reached until a restart, and usage was lost on restart. An intent is now refused before it starts if its likely cost doesn't fit, and stopped between model calls once it reaches the limit, with `Budget exceeded: <reason>`.
- **Workflow runs resume after a restart.** For a run to carry on, its workflow needs a fixed `id`.
- **An agent loads only its own Agent Skills.** If one agent relied on loading another agent's skill, list the skill on both.
- **Free models in production:** SambaNova and the keyless providers are left out of `free` in production, and unofficial gateways everywhere, unless named in `KERNOVA_FREE_ALLOW`.

Coming from 2.3, also read the next section.

## From 2.3 to 2.4

2.4 made settings the docs described actually work:

- **Agents' `timeoutMs` and `retries` are enforced.** A request taking longer than `timeoutMs` (120 seconds by default) fails, and a model call that hits a rate limit, server error or network error is tried again once by default. Raise `timeoutMs` for agents with long tool loops.
- **The SDK's `app.stream()` goes through the agent,** like `ask()`, with its instructions, memory, budget and limits. For the old behavior (straight to the model), use `app.streamModel()`.
- **The CLI uses `https://www.kernovacloud.com`.** If `KERNOVA_CLOUD_URL` or your saved login still has `kernova-cloud.vercel.app`, `kernova doctor` warns; run `kernova login` again.
- **Unused settings warn:** `deploy.region`, `deploy.scale`, `deploy.domain`, `deploy.env` and `memory.provider: 'cloud'` in `kernova.config.ts` did nothing. Remove them, and set scaling, domains and environment variables in the Kernova Cloud dashboard.
- **2.4.1, memory per user:** memories are saved and recalled per signed-in user. Memories saved before 2.4.1 have no user, so they're shared with everyone; set `memory.shared: false` to keep them from signed-in users.

## From 2.0, 2.1 or 2.2 to 2.3

2.3 added Agent Skills and changed nothing existing. 2.2 and 2.1 added features and fixes; the [Changelog](/versions/changelog/) has them.

## From 1.x to 2.x

2.0 was a security release with breaking changes. The most common changes needed:

- **Node.js 22 or newer.**
- **Unsafe built-in tools are off by default.** List `shell-exec`, `code-eval`, `file-read`, `file-write` or `database-query` in `builtInTools.enabled` to use them. File tools now work in `<dataDir>/workspace`.
- **The gateway needs a token** (`auth.tokens` or `KERNOVA_API_KEY`), listens on `127.0.0.1`, and sends CORS headers only to origins you list.
- **Conversations are per thread.** Pass a `threadId` to keep history: `app.ask(goal, { threadId })`.
- **Self-reflection is off by default.** Turn it on with `reflection` if you want it.
- **Framework:** `defineConfig()` no longer sets a default model; without one, the first provider with a key is used. `defineAgent()` no longer fills in `temperature`, `maxTokens` or `middleware`.
- **Channel adapters verify inbound requests** (WhatsApp needs `appSecret`, Twilio needs a valid signature), and replies go to an explicit recipient.

The [2.0.0 notes](/versions/changelog/#200--2026-11-03) list every change.
