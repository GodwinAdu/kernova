---
title: Upgrading
description: How to move a Kernova app to the latest version, and what changes on the way.
---

Upgrade the `@kernova` packages together, then read the section for the version you're coming from. Each section lists only what may need a change in your app; everything else is in the [Changelog](/versions/changelog/).

## Upgrade the packages

See what you have, and what's out:

```bash
npm ls @kernova/framework @kernova/core @kernova/cli
npm view @kernova/core version
```

For a framework project (made with `create-kernova-app`):

```bash
npm install @kernova/framework@latest @kernova/core@latest @kernova/cli@latest
```

For an app on the SDK:

```bash
npm install @kernova/sdk@latest @kernova/core@latest @kernova/types@latest
```

Then build and run your tests.

### With pnpm: new versions wait a day

pnpm 11 and later don't install a version until it has been on npm for 24 hours (the `minimumReleaseAge` setting, there to keep a hijacked release out of your project). For a day after a Kernova release, `pnpm add …@latest`, `pnpm update` and `pnpm install` keep the version before it, with no message. `pnpm create kernova-app` does the same.

To get a release on its first day, name the versions (the [Changelog](/versions/changelog/) lists them under *Current versions*):

```bash
pnpm add @kernova/framework@2.9.0 @kernova/core@2.9.0 @kernova/cli@1.12.0
pnpm create kernova-app@1.10.0 my-app
```

pnpm installs a version you name and notes it under `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`. Otherwise, wait a day and use the commands above. To take Kernova's releases on day one every time, add them to that list yourself:

```yaml
# pnpm-workspace.yaml
minimumReleaseAgeExclude:
  - '@kernova/*'
```

A project made before 2.5 may also stop with `ERR_PNPM_IGNORED_BUILDS`: approve the install scripts it needs once, then install again:

```bash
pnpm approve-builds esbuild better-sqlite3 sharp
pnpm install
```

Check what you got with `pnpm list @kernova/core @kernova/cli`.

## From 2.8.2 to 2.9.0

No code needs to change. Check these:

- **To transcribe, speak or make pictures from your app's own servers**, turn on `gateway: { models: true }` in `kernova.config.ts` and call `/models/v1/audio/transcriptions`, `/models/v1/audio/speech` or `/models/v1/images/generations` with `KERNOVA_API_KEY`. Each needs a provider that can do it: see [Model API](/guides/gateway/#model-api-the-apps-models-for-other-tools).
- **If you called `ctx.useTool` with the long ID** (`_kernova_built-in-tools_web-search`), it still works; the short name (`web-search`) now works too.

## From 2.8.1 to 2.8.2

No code needs to change. Check these:

- **If you send `"store": false`** for privacy, upgrade. Earlier versions still kept the request's text and its tools' arguments in `kernova-data/kernova.db`. What they saved stays there until you delete it, for example with a [retention policy](/guides/events/#retention-policies).
- **`autoSave` skips messages sent with `"store": false`.** If you relied on it, save what matters with `ctx.remember()`.
- **If a copy of your npm project doesn't install** without a C++ compiler, add `allowScripts` to its `package.json`: see [Troubleshooting](/framework/troubleshooting/#npm-ci-fails-with-gyp-err).

## From 2.8.0 to 2.8.1

**If your app has sign-in and uses memory v2 on PostgreSQL, upgrade now.** A recall could return another user's memories. Versions 2.5.0 to 2.8.0 are affected.

No code needs to change. Check these if you use memory:

- **`DELETE /memory/:id` really deletes**, and answers 404 when there's no such memory. Memories you deleted earlier with memory v2 or a `provider` on are still there: search for them and delete them again.
- **Memories saved before you turned on memory v2 or a provider** are recalled along with the new ones.
- **Memory v2 with `provider: 'postgres'` and a `table` of your own** now saves in `<table>_v2`. SQLite keeps the name you set.

## From 2.7 to 2.8

Most apps need no change. Check these:

- **An agent with a `handler`** now gets only the new message in `ctx.input`. Earlier messages used to be pasted into it as text; they're in `ctx.history`. System messages sent to `/v1/chat/completions` are in `ctx.callerInstructions`.
- **Code of your own that reads `/agents/:name/stream`** gets new events, with `status` and `tool` and no `choices`. Skip the ones you don't use. [All the events](/framework/react-hooks/#the-stream-itself) are listed there; `useAgentStream` handles them.
- **An agent's `timeoutMs` now applies to streamed replies** (120 seconds unless you set it). Raise it for an agent that works longer.
- **Your chat page can show what the agent is doing.** New projects do it already. In yours, show the `status` that `useAgentStream` returns.
- **With two apps running, the second one's agents aren't on port 4555.** `kernova dev` gives your page the right address in `KERNOVA_URL`; use it instead of a fixed one.
- **Tests that build an `AgentContext` by hand** need its new fields, such as `history`, `model` and `signal`.

## From 2.6 to 2.7

No code needs to change. Check these:

- **Upgrade the CLI too, also a global one** (`npm i -g @kernova/cli@latest`). Studio comes with the CLI, and needs core and framework 2.7 in the app.
- **Studio's requests need a key in production.** The app's agent server now answers `/v1/studio`, `/v1/conversations` and the [other requests Studio makes](/guides/studio/#read-the-same-data-yourself). While developing they work from the same computer; anywhere else they need the app's `KERNOVA_API_KEY`.
- **Four gateway endpoints are gone:** `/v1/context/:id`, `/v1/deployments`, its `restart`, and `/v1/plugins/install`. Their answers were made up.
- **An app with one model emits `model.failed`** when a call to it fails, as apps with fallbacks already did. If you raise alerts on that event, expect more of them.
- **`StudioServer` in `@kernova/core` is deprecated.** Use `kernova studio`, or `StudioApi` in a server of your own.

## From 2.5 to 2.6

No code needs to change. Check these:

- **Agents can search and read the web by default.** `web-search` and `web-read` are now built-in tools that are on. Before, `web-search` was there only if your app supplied a search backend. Queries go to a search service. To turn search off, set `KERNOVA_SEARCH=off`; to turn off both, put them in [`builtInTools.disabled`](/guides/built-in-tools/#configuration). A `web-search` or `web-read` tool of your own still takes the place of the built-in one.
- **A trigger's `filter` is applied.** It was accepted but ignored, so every matching event started a run. If a trigger has a `filter`, check that it matches the events you want.
- **Budgets count free-model calls as $0.** An agent on free models no longer stops at `maxCostUsd`. To limit it, set a token limit.
- **Schedules report missed runs** as `scheduler.job.missed` events. Nothing extra runs unless you set `catchUp: true`.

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
- **The CLI uses `https://www.kernovacloud.com`.** If `KERNOVA_CLOUD_URL` or your saved login still has `kernova-cloud.vercel.app`, `kernova doctor` warns. CLI 1.10 and later move a saved login to the new address; before that, run `kernova login` again.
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
