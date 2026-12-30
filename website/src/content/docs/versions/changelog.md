---
title: Changelog
description: Every Kernova release, what it added, changed and fixed.
tableOfContents:
  maxHeadingLevel: 2
editUrl: https://github.com/GodwinAdu/kernova/edit/main/CHANGELOG.md
---

<!-- Generated from CHANGELOG.md by website/scripts/changelog-page.mjs. Edit CHANGELOG.md, not this file. -->

This page is built from [`CHANGELOG.md`](https://github.com/GodwinAdu/kernova/blob/main/CHANGELOG.md) each time the docs are published. Releases follow [Semantic Versioning](https://semver.org/); see [Versions and Support](/versions/) for what that means for you.

## Current versions

| Package | Version | What it is |
|---|---|---|
| [`@kernova/cli`](https://www.npmjs.com/package/@kernova/cli) | 1.12.0 | Kernova CLI - Developer tools for the Intelligent Systems Runtime |
| [`@kernova/client`](https://www.npmjs.com/package/@kernova/client) | 0.1.1 | Kernova client: talk to Kernova agents from any JavaScript app (web, React Native, Expo, Node), with streaming and React hooks |
| [`@kernova/core`](https://www.npmjs.com/package/@kernova/core) | 2.9.0 | Kernova Core - The AI Agent Runtime Engine |
| [`@kernova/expo`](https://www.npmjs.com/package/@kernova/expo) | 0.1.1 | Kernova for Expo and React Native: chat with your Kernova agents from a mobile app, with streaming replies, auto-detected dev server, and secure token storage |
| [`@kernova/framework`](https://www.npmjs.com/package/@kernova/framework) | 2.9.0 | Full-stack AI agent framework — frontend + agents in one project |
| [`@kernova/sdk`](https://www.npmjs.com/package/@kernova/sdk) | 2.3.0 | Kernova SDK - High-level API for building intelligent applications |
| [`@kernova/types`](https://www.npmjs.com/package/@kernova/types) | 1.4.0 | Kernova Type Definitions - The Universal Object Model |
| [`create-kernova-app`](https://www.npmjs.com/package/create-kernova-app) | 1.10.0 | Create a full-stack Kernova AI agent app |
| [`kernova`](https://www.npmjs.com/package/kernova) | 1.0.1 | The Kernova CLI: run `npx kernova` to create, develop, and deploy AI agent apps |

## [2.9.0] — 2026-12-30

Releases: `@kernova/core` 2.9.0, `@kernova/framework` 2.9.0, `@kernova/cli` 1.12.0, `create-kernova-app` 1.10.0.

The model API can now speak, transcribe and make pictures with the app's own providers, and framework apps can serve it with `gateway.models`. [Upgrading](https://docs-app.kernova.site/versions/upgrading/#from-282-to-290) lists what to check.

### Added

- **Speech, transcription and images in the model API** (`@kernova/core`): `POST /models/v1/audio/speech`, `/models/v1/audio/transcriptions` and `/models/v1/images/generations`, in OpenAI's format. They use the app's providers that can do each one, free ones included, with fallback. They answer 501 when none can. See [Model API](https://docs-app.kernova.site/guides/gateway/#model-api-the-apps-models-for-other-tools).
- **`gateway.models` in `kernova.config.ts`** (`@kernova/framework`): the agent server serves the model API, for the app's own servers (`KERNOVA_API_KEY`). A framework app's web side can now transcribe, speak and draw with the app's providers.

### Fixed

- **`ctx.useTool('web-search', …)` finds the built-in tool** (`@kernova/framework`), as the agents guide shows. It only matched the kernel's long ID (`_kernova_built-in-tools_web-search`) or the display name (`Web Search`), so the short name failed with "Tool not found".
- **Model API requests over 1 MB work** (`@kernova/core`). The gateway checked a body's final size against its own 1 MB limit instead of the model API's (20 MB by default), so long conversations from Claude Code or Codex failed with 413.
- **`kernova dev` stops cleanly when Next.js can't start** (`@kernova/cli`), for example when its port is taken. It crashed with "Cannot access 'shutdown' before initialization".

## [2.8.2] — 2026-12-29

Releases: `@kernova/core` 2.8.2, `@kernova/framework` 2.8.2, `@kernova/cli` 1.11.2, `create-kernova-app` 1.9.2.

Private requests leave nothing people wrote in the event history, and new npm projects install without a C++ compiler. [Upgrading](https://docs-app.kernova.site/versions/upgrading/#from-281-to-282) lists what to check.

### Security

- **`"store": false` keeps what people write out of the event history too** (`@kernova/core`, `@kernova/framework`). The messages weren't saved in the thread, but `kernova-data/kernova.db` still kept the request and the arguments of its tools. Events saved before this update keep their text: delete the old ones if that matters to you ([how](https://docs-app.kernova.site/guides/events/#leaving-out-what-people-write)).

### Added

- **`kernel.submit(intent, { store: false })`** (`@kernova/core`): the same for your own code.

### Changed

- **A message sent with `"store": false` isn't saved as a memory by `autoSave`** (`@kernova/framework`). An agent can still remember something with a tool or `ctx.remember()`.

### Fixed

- **New npm projects install from their lockfile without a C++ compiler** (`create-kernova-app`, `@kernova/cli`), with npm 11.16 or later. A teammate's copy or `npm ci` compiled better-sqlite3, though it comes ready-made. For an existing project or an earlier npm, see [Troubleshooting](https://docs-app.kernova.site/framework/troubleshooting/#npm-ci-fails-with-gyp-err).

## [2.8.1] — 2026-12-29

Releases: `@kernova/core` 2.8.1, `@kernova/framework` 2.8.1, `@kernova/cli` 1.11.1, `create-kernova-app` 1.9.1.

Memory is searched and deleted where it's saved, and a privacy bug on PostgreSQL is fixed. [Upgrading](https://docs-app.kernova.site/versions/upgrading/#from-280-to-281) lists what to check.

### Security

- **A user's memories stay theirs on PostgreSQL** (`@kernova/core`). With memory v2 (`version: 2`) on PostgreSQL, a recall that found nothing by meaning or full-text search could return another user's memories. If your app has sign-in and uses memory v2 with PostgreSQL, update. Versions 2.5.0 to 2.8.0 are affected.

### Added

- **`engine.search()`** (`@kernova/core`): find memories in every namespace, or in one.

### Changed

- **Turning on memory v2 or a provider keeps what the app already remembered** (`@kernova/framework`). Earlier memories are recalled, searched and shown in Studio along with the new ones.
- **`GET /memory/search` says whose each memory is** (`owner`), and fails when the memory store can't be read instead of answering with nothing.

### Fixed

- **`GET /memory/search` finds memories saved with memory v2** (`@kernova/framework`), and **`DELETE /memory/:id` really deletes them**. It said "deleted" while the memory stayed. It now answers 404 when there's no such memory.
- **Memory answers questions without an embedding model** (`@kernova/core`, `@kernova/framework`). "What's my cat's name?" found nothing unless a memory had all those words.
- **An agent's own `ctx.remember()` and `ctx.recall()` use the app's memory** (`@kernova/framework`), with their tags. They always used the local SQLite file.
- **Memories are saved when the embedding model's size doesn't fit the PostgreSQL table** (`@kernova/core`). Saving failed; now they're found by their words, and the server says how to get search by meaning.
- **Memory v2 saves with `provider: 'postgres'` and a `table` name of your own** (`@kernova/framework`). It shared the table of the older memory and every save failed; it now uses `<table>_v2`.
- **Tools that call their own server reach the right one** (`@kernova/cli`). `kernova dev` and `kernova start` give the agents `KERNOVA_URL`, so a second app's tools no longer call the first app.

## [2.8.0] — 2026-12-28

Releases: `@kernova/core` 2.8.0, `@kernova/framework` 2.8.0, `@kernova/cli` 1.11.0, `create-kernova-app` 1.9.0.

Agents show what they're doing while they work, answer word by word even when they use tools, and can run their own loop. [What's new in 2.8](https://docs-app.kernova.site/versions/whats-new-2-8/) explains it; [Upgrading](https://docs-app.kernova.site/versions/upgrading/#from-27-to-28) lists what to check.

### Added

- **Agents show what they're doing** (`@kernova/framework`). While a tool runs, a streamed reply says so ("Searching the web…"). Give a tool its own words with `status` in `defineTool`; `useAgentStream` returns it as `status`, and new projects' chat page shows it.
- **Agents that run their own loop** (`@kernova/framework`). An agent's `handler` gets `ctx.model()` for model calls on any provider or the free models, with fallbacks, budgets and Studio included, and also `history`, `memories`, `callerInstructions`, `data`, `useTool`, `status`, `signal`, `trigger` and `autonomous`. `ctx.emit` now reaches the person waiting.
- **`onTool` and `conversation` for `kernel.submit()`** (`@kernova/core`): follow each tool as it runs, and pass the conversation when your app keeps it. Agents get `tools.turn()` for model calls of their own.
- **`"store": false`** on `/agents/:name` and `/agents/:name/stream`: the messages aren't saved in the thread.

### Changed

- **Earlier messages reach the model as real turns** (`@kernova/framework`). They were pasted into the latest message as text, and the agent's instructions were sent twice, so every request cost more tokens and models confused old messages with the new one.
- **Streamed replies go through the kernel from the first word** (`@kernova/framework`), so an agent's `timeoutMs`, budget and limits now apply to them too.

### Fixed

- **Streamed replies no longer go silent when an agent uses tools** (`@kernova/framework`). The answer after a tool came all at once at the end; now every word arrives as it's written, on `/agents/:name/stream` and on `/v1/chat/completions` with `stream: true`.
- **An agent that runs out of steps answers with what it found** (`@kernova/core`), instead of only saying it made too many tool calls.
- **Two apps can run at once** (`@kernova/cli`). `kernova dev` for a second app said it was ready on port 4555 while the first app answered there, so its chat talked to the wrong agents. The second app's agents now move to the next free port. With `--agents-only`, `--lan` or `--agent-port`, it says the port is taken.
- **`kernova dev` no longer lists every trigger on each reload** (`@kernova/cli`); its summary has the count, and `--verbose` the list.
- **`kernova dev --help` prints help** (`@kernova/cli`) instead of starting the app; the same for every command.
- **Free models standing in for a paid one no longer get its reasoning settings** (`@kernova/core`). Some refused the request because of them, so a weaker model answered.

## [2.7.0] — 2026-12-28

Releases: `@kernova/core` 2.7.0, `@kernova/framework` 2.7.0, `@kernova/cli` 1.10.0, `create-kernova-app` 1.8.0.

Studio works with apps run by `kernova dev`, finds them by itself, and shows real data only. [What's new in 2.7](https://docs-app.kernova.site/versions/whats-new-2-7/) explains it; [Upgrading](https://docs-app.kernova.site/versions/upgrading/#from-26-to-27) lists what to check.

### Added

- **Studio has a Conversations page** (`@kernova/framework`, Studio): what people asked your agents and what they answered.
- **Press `s` in `kernova dev` to open Studio** (`@kernova/cli`).
- **`StudioApi`** (`@kernova/core`): what Studio reads from a kernel, for servers of your own. The gateway and the framework's server both answer with it.
- **Events for every agent request** (`@kernova/framework`): `agent.request.completed` and `agent.request.failed`, with the agent, the time and the tokens, streamed answers included. `model.completed` events also carry the prompt and completion tokens and the estimated cost.
- **`agent` in `POST /v1/intents`** (`@kernova/core`): the id or name of the agent to answer.

### Changed

- **A Cloud login saved with the old address moves to `https://www.kernovacloud.com` by itself** (`@kernova/cli`), with the same key. Before, `kernova doctor` asked you to log in again.
- **`kernova dev` in an agents-only project opens the full Studio** (`@kernova/cli`). `StudioServer` in `@kernova/core`, the small one it used before, is deprecated.
- **Studio's pages show real figures only.** Monitoring covers the last 24 hours, restarts included: calls, failures, tokens in and out, answer times and cost, for each model.

### Fixed

- **`kernova studio` works with apps run by `kernova dev`** (`@kernova/cli`, `@kernova/framework`). It looked for a gateway on port 3000, where Next.js runs, and the agent server didn't answer Studio's requests, so every page stayed empty. Now it finds the running app by itself, uses the key in `.env.local`, takes the next port when 4200 is busy, opens the browser, and connects when the app starts later. When it can't connect, it says why and what to do.
- **`GET /logs` on an app's agent server** (`@kernova/framework`) always answered with an empty list.
- **A failed call to an app's only model** is now a `model.failed` event (`@kernova/core`), like one with fallbacks.

### Removed

- **Studio's Context and Deploy pages, and the gateway endpoints behind them** (`@kernova/core`): `/v1/context/:id`, `/v1/deployments`, its `restart`, and `/v1/plugins/install`. Their figures were made up, and restarting or installing did nothing.

### Documentation

- **The Studio guide is rewritten** for apps run by `kernova dev`, with each page and what to do when Studio can't connect.
- **A new docs home page:** an agent and its answer, the command to start in your package manager, clear places to begin, `kernova free`, and a map of the docs.
- **The light theme's colours are readable:** the version and package manager menus had dark text on a dark background.
- **`npx @kernova/cli@latest free`:** the guides now name the latest version, because plain `npx` runs a copy that is already installed, which may not have `free`.

## [2.6.0] — 2026-12-28

Releases: `@kernova/core` 2.6.0, `@kernova/framework` 2.6.0, `@kernova/cli` 1.9.0, `create-kernova-app` 1.7.0.

`npx @kernova/cli free` runs Claude Code, Codex and your other AI tools on free models, with one command to connect them and a page to manage them. Agents also get free web search and free safety checks. [What's new in 2.6](https://docs-app.kernova.site/versions/whats-new-2-6/) explains it all; [Upgrading](https://docs-app.kernova.site/versions/upgrading/#from-25-to-26) lists what to check.

### Added

- **A page for `kernova free`** (`@kernova/cli`). Press `o`, or start with `--open`: see what you've saved and which model answers each request, connect your tools, paste a free key and have it tested and in use without a restart, see each model's limits and pauses, and try the models in a chat. It's served by `kernova free` itself, with nothing to install. It opens only on this computer, with a code that changes at each start; other websites are refused, and saved keys are never shown. In `@kernova/core`, `freeReport(profile)` gives the models in the order they're tried and which are paused, and `ModelApi` requests take `onAnswer`, told which model answered.
- **`kernova free connect`: set up your coding tools in one step** (`@kernova/cli`). It finds Claude Code, Codex, Continue, OpenCode, Aider and the Cline CLI on your computer, asks which to connect, and writes only the settings each needs to use `kernova free`. Every earlier value is kept, so `kernova free disconnect` puts each setting back (a setting changed since is left alone); files are also copied to `~/.kernova/free/backups/`. `kernova free status` shows what is connected and whether the server is running, and `kernova free run claude` (or `codex`, `opencode`, `aider`) starts one session on the free models without changing any settings, starting the server for it if needed. `kernova free` lists the connected tools when it starts.
- **OpenAI's Responses API in the model API** (`@kernova/core`). `POST /v1/responses`, streamed or not, on `kernova free` and on an app's `/models`: current Codex versions speak only this format, so Codex can now use Kernova's models. Function, custom (free-text) and namespaced (MCP) tools work; responses aren't stored, so `previous_response_id` is refused.
- **`free:vision`** (`@kernova/core`). A free profile with only models that see images, strongest first, for agents that read photos, receipts and screenshots: every request stays on those models, also when the image arrives as a link or through a tool rather than attached. With no key that gives such a model (Gemini, Cloudflare, OpenRouter, Z.ai), the error says images are needed.
- **`kernova free`: free AI models for the tools you already use** (`@kernova/cli`). It serves Kernova's free chain on `http://127.0.0.1:4141` in the OpenAI, Anthropic, Gemini and Ollama APIs, so Claude Code (`ANTHROPIC_BASE_URL`), Cursor, OpenAI SDKs and Ollama clients answer with free models. No project is needed; keys come from the environment, `~/.kernova/.env` and the folder's `.env` files, and keyless models answer when there are none. It listens on this computer only and refuses requests from web pages; `--host` needs `--token`. `ModelApi` is now exported from `@kernova/core`.
- **See what the free models saved** (`@kernova/core`, `@kernova/framework`, `@kernova/cli`, Studio). Kernova adds up the requests and tokens the free models answered this month and what they would have cost on a paid model (about $3 per million tokens):
  - `kernova dev` shows a `free` line, and the `f` key shows it again;
  - `kernova models free` shows the month's total (`thisMonth` in `--json`);
  - Studio has a Free Models page, with each model's use against its free limit;
  - apps answer `GET /free-models` (the core gateway `GET /v1/free-models`), and `kernel.models.freeReport()` returns it in code.
- **Free web search, built in** (`@kernova/core`). The `web-search` tool now works with no setup and no key. It tries the search services the app has keys for (Tavily, Exa, Linkup, Brave, a SearXNG server), then keyless ones (Keenable, and Parallel while developing); one that's out of credits or down is paused and the next answers. Results say which service answered. `KERNOVA_SEARCH` picks the services, or `off` turns search off. Before, `web-search` was offered only when the app supplied its own search backend.
- **`web-read` tool** (`@kernova/core`). Reads a web page as clean text: title, headings, paragraphs, lists and links. It runs on the app, with `http-fetch`'s guards, so it's free and private.
- **New apps search the web for free** (`create-kernova-app`, `kernova create`). The starter agents list `web-search` and `web-read`. The generated `agents/tools/web-search.ts` is gone: create-kernova-app's used Tavily or DuckDuckGo instant answers, and `kernova create`'s returned a made-up example result. An app's own `web-search` or `web-read` tool still takes the place of the built-in one.
- **Free safety checks** (`@kernova/core`, `@kernova/framework`). `safety: true` in kernova.config (or on an agent) checks what users send for sexual content, hate, harassment, self-harm, violence and illicit activity, and refuses flagged messages with `400` before the agent runs. `output: true` also checks answers that aren't streamed. It uses free services the app has keys for: OpenAI's moderation endpoint, Mistral's moderation, or Groq's `gpt-oss-safeguard-20b` safety model. Refusals are `governance.safety.flagged` events without the text. In core: `createFreeModeration()`.
- **Triggers can take a `filter`** (`@kernova/framework`). Only events whose data match it start a run: `filter: { channelType: 'whatsapp' }`. A list means any of its values, and a key can be a path (`'sender.id'`). It works in `triggers/*.ts` and in an agent's `triggers`. Before, `filter` was accepted but ignored, so every matching event started a run.
- **Schedules report the runs they missed** (`@kernova/framework`). When the app starts again, each cron time that passed while it was stopped (up to a week back) is logged and sent as a `scheduler.job.missed` event. With `catchUp: true` on a schedule or cron trigger, the task runs once at start to make up for them. Before, missed times were skipped without a word.

### Fixed

- **`kernova deploy` from Git Bash on Windows** (`@kernova/cli`). It stopped with "Packaging failed", because Git's `tar` took the drive letter in the path for another computer. It now uses Windows' own `tar`.
- **Budgets count free-model calls as $0** (`@kernova/core`, `@kernova/framework`). They were estimated at about $3 per million tokens, so an agent on free models could reach its `maxCostUsd` without spending anything. Their tokens still count toward token limits.

### Documentation

- **New guide: Free Models in Your Tools.** Step-by-step setup of `kernova free` for Claude Code (including a permanent setting), Cursor, VS Code with Continue, the OpenAI, Anthropic, Ollama and Gemini SDKs (JavaScript and Python), and curl, with model names, a sample `/free-models` response, safe use from other machines, and troubleshooting.
- **Core Concepts has six new pages,** and its pages are now in the order to learn them:
  - **The Kernel:** how a request becomes an answer.
  - **Models:** providers, chains and what the router adds.
  - **Free Models:** how Kernova gives every app a model at no cost.
  - **Skills, Teams, Triggers & Schedules, and Budgets & Limits.**
- **The existing concept pages are up to date:**
  - Agents shows the framework's `agents/*.agent.ts` files.
  - Tools explains which models call tools, and the rescue of tool calls written as text.
- **Free models are on the home page and in the introduction.**

## [2.5.1] — 2026-12-27

Releases: `@kernova/core` 2.5.1, `@kernova/framework` 2.5.1, `@kernova/cli` 1.8.0, `create-kernova-app` 1.6.0.

A chat with no API keys now answers, or says why it can't. The installer helps you get a free AI key, and `kernova dev` has a new, compact screen.

### Security

- **`@kernova/core` needs `ws` 8.23.0 or later.** Earlier versions can be made to use too much memory by a flood of pings (GHSA-37g9-w4hg-h9qr). Core's WebSocket support uses `ws`.
- **The repository's lockfile has the fixed versions** of cross-spawn, vite and ws, and Studio uses Next.js 16.5.3 instead of 16.4.4. Next.js had stopped building Studio because of 16.4.4's advisories.

### Changed

- **`kernova dev` shows a clear, compact screen** (CLI).
  - A one-line header with the version.
  - One status line each for the agents (with their counts, memory and skills), the app (Next.js version and bundler) and the models (a warning when no AI keys are set).
  - A box with the links: app, chat, network address, agents and health.
  - Then the two servers' logs, each line with the time and a coloured `agents` or `app` label.
  - The startup details that the status lines and the box sum up (route list, counts, Next.js's own address lines) are no longer printed twice. `--verbose` shows every line.
- **The CLI's header is one line** (`◆ K E R N O V A  v1.8.0`) instead of a box, and its marks are coloured in a terminal. `NO_COLOR` turns colour off.

### Added

- **Keys in `kernova dev`:** `o` opens the app in the browser, `r` restarts the agents, `c` clears the screen, and `q` stops both servers.
- **`kernova dev` reports agent reloads:** after you save a file it shows that the agents are reloading, and how long the reload took.
- **create-kernova-app helps you get a free AI key.** A new question, "AI models: add a free key?", offers:
  - **Groq** (recommended) or **Gemini.** The installer opens the provider's key page, takes the key you paste (hidden as you type), checks it with the provider, and writes it to `.env.local`.
  - **A key you already have set:** `GROQ_API_KEY` or `GEMINI_API_KEY` in your shell.
  - **Skip:** the keyless free models answer while you develop.

  Kernova has no keys to hand out: a shared key would be in every project's code and run out at once. Set `BROWSER=none` to stop the installer opening the page. With `--yes` there is no question.

### Fixed

- **`kernova dev` shows each output line once and under its label.** Multi-line output came through with only its first line labelled.
- **`kernova dev` reports a failed agent start straight away.** It no longer waits 60 seconds.
- **A chat with no API keys showed nothing when the free models failed.** Four problems combined:
  - **The chat page didn't show errors.** The new-project chat pages (Next.js, React and the two older scaffolds) now show the error when the assistant can't answer. Before, the page just stopped.
  - **Streaming didn't fall back to models without tools.** When every model that takes tools fails before writing anything (LLM7 out of its daily allowance, say), streaming now asks the models without tools, AI Horde among them, as the non-streaming path already did. Both the failure and the retry are logged in the terminal.
  - **A stream could wait forever.** AI Horde answers at once, then sends only keep-alive notes while a request waits in its queue. The time limit now runs until the answer's first event, not just until the server first replies.
  - **AI Horde's wait was too long for a chat.** It is now 90 seconds, down from 180.
- **When only the keyless free models were there to try,** the error now says how to get steady answers: add a free key (`GROQ_API_KEY` or `GEMINI_API_KEY`), and run `kernova models free` to see the list.

## [2.5.0] — 2026-12-26

Releases: `@kernova/types` 1.4.0, `@kernova/core` 2.5.0, `@kernova/sdk` 2.3.0, `@kernova/framework` 2.5.0, `@kernova/cli` 1.7.0, `create-kernova-app` 1.5.0, `kernova` 1.0.1, `@kernova/client` 0.1.1, `@kernova/expo` 0.1.1.

Free models are built in: `free` answers with the free tiers of the providers you have keys for, and an app that sets no model answers with no key at all while you develop. Kernova pays for no models.

2.4.0 and 2.4.1 were never published to npm, so this release also brings their changes (below) to npm.

### Security

- **An agent can load only its own Agent Skills.** Each agent's prompt listed only its own skills, but the skill tools opened any skill the model named, so one agent could load another's skills and, with scripts enabled, run its scripts. Now the skill tools refuse a skill that isn't the calling agent's and tell the model which skills it has.
  - Tools get the calling agent as an optional second argument, `execute(params, caller)`, with `caller = { agentId, agentName, skills }` (`ToolCaller`, exported from core).
  - A tool called without a caller (directly, or from a workflow) works as before.

### Added

- **`kernova skill`** (CLI):
  - `new <name>` writes a `SKILL.md` from a template.
  - `list` shows each skill and its description.
  - `validate [folder]` checks skills with core's own parser, so a skill that passes is one the framework loads.
  - `add <source>` installs skills from a folder, a git URL (`#path` for a folder in it) or a GitHub folder link. Before installing, it shows each skill's whole `SKILL.md`, every file with its size, its scripts, its links and the web addresses its files mention, then asks. `--yes` skips the question, `--only` picks skills, and `--force` replaces an installed skill. Links, `node_modules` and `.git` aren't copied.
- **New projects get an example skill,** `skills/clear-writing`, given to the generated agents, and depend on framework and core 2.5.0, so `model: 'free'` and the other 2.5.0 features work in them.
- **Fusion, `free:fusion`** (F8): up to three free models, from different providers where possible, answer at once, and the free chain merges their answers.
  - **Cost:** about four times the quota.
  - **Metadata:** `metadata.fusion` names the models; usage adds up every call.
  - **Failures:** the answers that came still count, and the strongest one stands if no model merges.
  - **Tools:** requests with tools go to the free chain instead, since tool calls can't be merged.
  - **Elsewhere:** works anywhere a model is named, the model API included.
- **Model API on the gateway** (F8, off by default): `gateway: { models: true }` serves the app's models under `/models`, free ones included.
  - **Formats:** OpenAI (`/v1/chat/completions`), Anthropic (`/v1/messages`, so Claude Code works with `ANTHROPIC_BASE_URL=<app>/models`), Gemini (`/v1beta/models/{model}:generateContent`) and Ollama (`/api/chat`).
  - **What's passed through:** streaming, tools, images and JSON output, each in its own format.
  - **Model names:** `free`, `free:fast` and `groq:<model>` pick the app's models; any other name means the app's default model.
  - **Auth:** the gateway token, which Anthropic and Gemini clients may also send as `x-api-key` or `x-goog-api-key`.
- **Response cache** (F4, opt-in): with `KERNOVA_MODEL_CACHE=on` (or the kernel's `models.cache: true`), an identical request with `temperature` 0.2 or less is answered from memory.
  - **No spend:** no model call, tokens, cost or free quota, and budgets aren't charged. Cached answers carry `metadata.cached: true` and zero usage.
  - **What's kept:** finished answers only. Streamed and plain requests share entries.
  - **Size:** 500 answers for an hour by default, in memory. `ModelRouter.responseCacheStats()` gives the counts.
  - **Fixes after review:**
    - A stream that ended without a finish reason isn't kept. `StreamChunk.unfinished` marks it, in the OpenAI-compatible, Gemini, Anthropic, Bedrock and Ollama adapters.
    - Streamed JSON answers keep `parsed`.
    - The kept copy can't be changed by the caller.
    - Changing failover chains (`setFallbacks`) stops old answers being reused.
- **Speech, transcription and images** (F5 batch 4, part 2): `kernel.models.transcribe()`, `speak()` and `generateImage()`.
  - **Routing:** each call goes to the first provider set up for it, the default provider first. Failed providers are paused as in chat failover. `provider` in the request picks one.
  - **Free:** Groq Whisper and Cloudflare Workers AI Whisper for transcription, Gemini TTS for speech (free of charge on its free tier), and Cloudflare FLUX.1 schnell for images.
  - **Your own key:** OpenAI's transcription and TTS models, and Groq's Orpheus voices.
  - **New:** `CloudflareAIProvider`, plus the provider options `transcriptionModel`, `speechModel`, `speechVoice` and `imageModel`.
- **Embeddings keep one model** (F5 batch 4, part 1). Vectors from different models can't be compared, so the router keeps the first provider that embeds for the whole process and records it in `kernova.db`, so a restart keeps it too.
  - **No switching:** a busy, rate-limited or out-of-quota provider is waited for, not replaced. The next provider is tried only while choosing, when one can't embed at all.
  - **Naming one:** `KERNOVA_EMBEDDING_PROVIDER` names the provider.
  - **When it changes:** if the recorded provider is gone, or its model changed, the app says so: memories saved earlier won't be found by meaning until they're saved again.
  - **API:** `ModelRouter.embeddingChoice()`, `ModelProvider.embeddingModelName()`, and `SqliteEmbeddingChoiceStore`.
  - **Fixed:** Cloudflare Workers AI asked for OpenAI's `text-embedding-3-small`. It now uses `@cf/baai/bge-large-en-v1.5`, the model Cloudflare documents for its OpenAI-style `/v1/embeddings`.
- **Free models, built in** (F1 of `docs/free-models-plan.md`). `model: { provider: 'free' }`, `KERNOVA_MODEL=free`, an agent's `model: 'free'`, or `fallbacks: ['free']` uses the free tiers of the providers you have keys for. No FreeLLMAPI server is needed, and Kernova pays for no models.
  - **Free model list:** Kernova's own list, `FREE_MODELS`. Each entry gives the model's free limits, when they reset, its context size, whether it calls tools or takes images, and how strong and fast it is. It also records the date and the provider page its limits were checked on (all on 2026-12-25).
  - **Providers:** Groq, Cloudflare Workers AI (new: `CLOUDFLARE_AI_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`), Gemini and OpenRouter, then the Cerebras and Cohere trials.
  - **Profiles:** `free:smart` (the default) puts the strongest model first, `free:fast` the fastest, and `free:tools` uses only models that call tools.
  - **Requests fit their model:** tool requests go only to models that call tools, images only to models that see, and long prompts only to models with room. When no free model fits, `NoFreeModelError` says which keys to get.
  - **Several keys per provider:** `GROQ_API_KEYS=key1,key2` (the key variable plus `S`, for any provider) makes the keys take turns (`KeyPoolProvider`). A rate-limited or refused key rests while the others answer. The keys must be your own.
  - **`kernova models free`** shows the project's free chain, its limits, and where to get more keys.
- **Unofficial gateways, off until named** (F5 batch 3, decision 2).
  - **ElectronHub:** five of its open-weight `:free` models, 5 requests a minute and 50 a day per its rate-limits page, with a new `electronhub` adapter.
  - **The gate:** providers marked `unofficial` are left out of `free` everywhere, even while developing, unless the app names them in `KERNOVA_FREE_ALLOW`. Naming one prints a warning at start, and unofficial providers are never suggested as keys to get.
  - **Left out:** api.airforce (its model list marks every model paid only) and Puter (its server-side auth is documented only by third parties).
- **More official free tiers** (F5 batch 2, checked 2026-12-26 on each provider's own pages).
  - **Z.ai:** GLM-4.7 Flash, GLM-4.5 Flash and GLM-4.6V Flash, which takes images. Z.ai publishes no free limits.
  - **SambaNova:** `gpt-oss-120b` and `gemma-4-31B-it`, each 20 requests a minute, 20 a day and 200,000 tokens a day. SambaNova says these are not for production, so `free` leaves them out in production unless named in `KERNOVA_FREE_ALLOW`.
  - **Left out:** NVIDIA (its pages give no limit or terms to check) and Hugging Face (free users no longer get monthly credits).
- **Keyless free models while developing** (F5 batch 1 of `docs/free-models-plan.md`).
  - **What happens:** an app with no AI key now answers. `free` becomes the default, and LLM7 and AI Horde answer with no key, last in every chain (the new `keyless` tier).
  - **Off in production:** their terms and privacy fall short (decision 5), so in production they're off unless named in `KERNOVA_FREE_ALLOW`, which prints a warning at start. An app in production with no keys gets `NoFreeModelError` naming the free keys to get.
  - **Providers:** `llm7` and `aihorde` join the catalog. `createKeylessProviders()` builds them: LLM7 sends no key, and AI Horde sends its documented anonymous key.
  - **`minMaxTokens`:** a new option for OpenAI-compatible providers. AI Horde refuses `max_tokens` under 16.
- **The free model list updates itself** (F7 of `docs/free-models-plan.md`).
  - **Fetching:** Kernova Cloud serves a newer list as a signed file. `FreeModelList` fetches it when an app first uses `free`, then twice a day, and puts it in use only when the signature checks against `FREE_LIST_KEYS` (Ed25519) and the list is newer.
  - **Refused lists:** a changed, unknown-key, wrongly formatted or future-dated list is refused (`model.free_list_refused`), and the list in use stays.
  - **Saved copy:** the last good list is kept in `kernova-data/free-models.json` and read at start.
  - **Unknown providers:** models of providers that this version can't call are left out.
  - **Turning it off:** `KERNOVA_FREE_MODELS_UPDATE=off` keeps the built-in list, and `KERNOVA_FREE_MODELS_URL` points elsewhere.
  - **`kernova models free`** shows which list is in use.
- **Choosing free models well** (F3 of `docs/free-models-plan.md`; scoring ported from FreeLLMAPI, MIT).
  - **Scores:** each free model is scored by reliability (a Beta posterior over its recent results, sampled to explore), speed (measured tokens per second, until then its speed rank) and strength, weighted per profile. The score is cut as the model nears its tightest free limit and while it keeps hitting rate limits.
  - **Order:** trials still come after lasting free tiers. A new model starts as mostly reliable, so a new app begins with the strongest models.
  - **Sticky threads:** a thread stays on the free model that last answered it for 30 minutes, unless that model is paused or used up. The kernel runs each intent's model calls in its thread (`ModelRouter.inThread`), and `CompletionRequest.metadata.threadId` works too.
  - **Early recovery:** a free model paused by rate limits for over a minute gets a one-token check every 30 seconds, up to five times. It comes back when one answers (event `model.recovered`; `recoveryChecks: false` turns this off; `ModelRouter.close()` stops pending checks).
  - **Degraded mode:** when most recent calls fail across providers, the router stops exploring, puts reliability first, and tries providers that answered lately first.
  - New: `FreeScorer`, `FreeUsageTracker.usedFraction()`, and `ModelRouterConfig` options `freeScorer`, `explore`, `recoveryChecks` and `random`.
- **Tool calls written as text become real tool calls** (F4 of `docs/free-models-plan.md`, ported from FreeLLMAPI, MIT; see `THIRD_PARTY_NOTICES.md`).
  - **Formats:** when a request offers tools and the answer holds a tool call as text, the router turns it into `toolCalls`. It reads six formats: Kimi/DeepSeek tokens, `<function=…>`, `<tool_call>`, a whole JSON answer naming a tool, `<dots_function_call>` and `<function_calls>`.
  - **Only offered tools:** a call must name a tool the request offered.
  - **Broken calls:** a tool call that can't be read throws `BrokenToolCallError`, so the next model in the chain answers. With a single model, the answer is returned as it came.
  - **Streams:** text is sent as it comes. Only what may be a tool call is held back: text from a marker on, a possible marker at the end of a chunk, or an answer that opens with `{`. Reasoning is never held.
  - New exports: `rescueToolCalls` and `BrokenToolCallError`. Event: `model.tool_calls_rescued`.
- **Free limits counted before sending** (F2 of `docs/free-models-plan.md`).
  - **Counts:** each free model's requests and tokens are counted per minute, day and month. A model whose allowance is used up is skipped until it starts again: UTC midnight, or Pacific midnight for Gemini. Limits a provider shares across its models (OpenRouter, Cloudflare, Cohere) are counted together, and each key in a pool has its own allowance.
  - **Headers:** the router reads providers' `x-ratelimit-*` headers (OpenAI, Groq, Cerebras and OpenRouter styles). When a provider says nothing is left, the model is skipped until the reset it gave.
  - **Survives a restart:** the kernel keeps the counts in `<dataDir>/kernova.db` (tables `free_model_usage` and `free_model_limits`), and an ephemeral kernel keeps them in memory. `kernova models free` shows each model's use today.
  - Paid models are never counted.
  - New exports: `FreeUsageTracker`, `SqliteFreeUsageStore`, `InMemoryFreeUsageStore`, `parseRateLimitHeaders`, and `ModelRouterConfig.freeUsage`.

### Changed

- **A new look for `create-kernova-app`:** the KERNOVA wordmark (shaded in terminals with 24-bit colour), arrow-key menus with a hint for each choice, a package-manager choice with the detected one first, a review of the choices before anything is written, the install's output in a live panel (kept on screen if it fails), and a "ready" box with numbered next steps. It installs with the package manager that runs it (npm, pnpm, Yarn or Bun), or the one given with `--pm`, and prints that one's commands (`pnpm dev`, `pnpm run deploy`). `--yes` skips the questions; with no terminal (CI) it uses the defaults. A name that isn't a valid package name, or a folder that isn't empty, is caught before anything is made. It no longer downloads `@kernova/framework` just to start.
- **New projects start on free models.** `create-kernova-app` and `kernova create` set `model: { provider: 'free', model: 'smart' }` instead of OpenAI's `gpt-4o`, and the generated agents use the project's model. `.env.local` no longer has an `OPENAI_API_KEY` placeholder, which made OpenAI look set up with a fake key; it lists free keys to add, in comments. A new project answers with no key while you develop, and `kernova models free` shows which keys give better models. `kernova init`'s `kernova.json` says `free` too. Existing projects don't change.
- **The docs moved to [docs-app.kernova.site](https://docs-app.kernova.site).** Every package's homepage and README, the CLI's links and the new-project landing page point there, and the SDKs for other languages link to it. The website's own docs now name Kernova Cloud's address, www.kernovacloud.com.
- `@kernova/client` and `@kernova/expo` are now published by the release workflow, after the other packages.
- **The docs show commands for npm, pnpm, Yarn and Bun.** A menu in the header (and tabs above each block) picks the package manager, and the choice is remembered. Blocks are written for npm and translated when the site is built.
- **New docs sections:** *Versions* (versioning and support, What's new in 2.5, Upgrading, and a Changelog page built from `CHANGELOG.md` on every publish, with the current package versions) and *Community* (where to get help, the contribution guides for code and docs, the Code of Conduct and governance). A version menu in the header links to earlier versions' docs. The contributing page moved to `/community/contribution-guide/`.
- **The docs website runs on Astro 7 and Starlight 0.43** (needs Node 22.23.4 or later). On Windows machines that block Astro's native compiler (Device Guard), `npm run dev` and `npm run build` install its WebAssembly build first.

### Fixed

- **`kernova dev` with pnpm** (`@kernova/cli`): the agent backend didn't start ("'tsx' is not recognized"). The CLI ran `npx tsx` through a shell, and pnpm doesn't put a dependency's dependency in the project's `node_modules/.bin`. It now runs its own tsx with Node, and the project's own Next.js the same way, with no shell, so the `DEP0190` warning is gone too. `kernova build` checks `kernova.config.ts` the same way.
- **`pnpm create kernova-app`** (`create-kernova-app`): the install stopped on pnpm 11 and later (`ERR_PNPM_IGNORED_BUILDS`: esbuild's install script wasn't approved), so `pnpm dev` had nothing to run. A pnpm project now gets a `pnpm-workspace.yaml` approving the install scripts it needs (better-sqlite3, esbuild, sharp, unrs-resolver), in both pnpm 10's and pnpm 11's forms.
- **`yarn create kernova-app`** (Yarn 1 and Yarn 4): the install failed on a computer without a C++ compiler (Windows without Visual Studio). Yarn ignores better-sqlite3's `"gypfile": false` and compiled it from source instead of using its ready-made binaries. A Yarn project now has `.yarnrc` (`ignore-scripts true`, Yarn 1) and `dependenciesMeta` (`built: false`, Yarn 2+), plus `.yarnrc.yml` with `nodeLinker: node-modules` and its own `yarn.lock`. The installer also starts Yarn 2+ on Windows, whose own program is a shim Windows can't run directly.
- **Slow answers in a Next.js project**: the development proxy gave up after 30 seconds ("socket hang up") while a free model was still answering. New projects set `experimental.proxyTimeout` to 2 minutes.
- **The `kernova`, `create-kernova-app` and `create-kernova` commands are kept when published.** npm 11 removed bin paths written as `./dist/...` from the package it published ("script name … was invalid and removed"), so installing the package could leave no command. The paths are now written as `dist/...`.
- **Budgets hold** (R1 of `docs/runtime-plan.md`).
  - **Survive a restart:** usage is kept in `<dataDir>/kernova.db` (`SqliteBudgetStore`). An ephemeral kernel keeps it in memory, as before.
  - **Reset by the clock:** hourly and daily limits start again on their own each hour and day (UTC). Before, nothing called `resetHourly()` or `resetDaily()`, so a reached limit stayed reached until a restart.
  - **No overrun:** an intent reserves its likely cost before it starts (`budget.reserve()`), so two intents at once can't both take the last of a budget. It is stopped between model calls once it reaches a limit (`budget.guard()`). Before, the budget was checked once before the intent, and a tool loop could use many times the limit.
  - **Failures are charged:** an intent that fails after using tokens is charged them (`budget.settle()`). Before, only successful intents were charged.
  - A budget stop fails the intent with `Budget exceeded: <reason>` (`BudgetExceededError`) and is never retried.
  - `ModelRouter.measureUsage(fn, { usage, beforeCall })` takes the totals to add to and a check run before each model call.
- **Workflow runs survive a restart.** Before, runs and pending approvals lived only in memory, so a restart lost them. The kernel now saves each run to `kernova.db` after every top-level step and on every approval wait, and `kernel.start()` carries unfinished runs on once their workflow is defined:
  - steps already done aren't run again; the step under way is run again (at least once);
  - an approval that was waiting is asked for again and can be answered with `resolveApproval()` as before;
  - a `wait` step waits only for the time left;
  - `getInstance()` finds runs from before the restart; finished runs are kept 30 days.
  - A resumed run publishes `workflow.resumed`. Definitions need a fixed `id` for their runs to carry on.
  - New exports: `WorkflowRunStore`, `SqliteWorkflowRunStore`, `InMemoryWorkflowRunStore`; `WorkflowEngineConfig.store` and `retentionDays`; `WorkflowEngine.start()` and `stop()`.
- **A run that undid its steps ends `failed`.** It used to stay `compensating` for ever.
- **Step timeouts are cleared** when the step ends, so a finished workflow no longer keeps the process alive for up to a minute.
- **`kernel.durable`**: the `DurableExecutor` is now wired into the kernel, with its checkpoints in `kernova.db` (none are kept when `ephemeral`). Before, it was exported but nothing created it with a database.

## [2.4.1] — 2026-12-21

Releases: `@kernova/core` 2.4.1, `@kernova/framework` 2.4.1, `@kernova/sdk` 2.2.1.

### Security

- **Memories are kept per user in the framework server.** Before, auto-recall put the last 50 long-term memories of *every* user into each prompt, and auto-save, the memory tool and `POST /memory` saved memories with no user. In an app with more than one user, a fact one user told the agent could be recalled for another. This happened even for memories an agent saved under the right user.
  - Recall now returns the caller's own memories plus shared ones. Shared means memories with no user: those saved before this release, or by requests with no signed-in user. `memory.shared: false` keeps shared memories from signed-in users.
  - Auto-save and the memory tool save under the caller. The recall cache is kept per user. This works the same with memory v2 (namespace = user id), a v1 provider (`metadata.owner`) and kernel memory (owner).
  - `GET /memory/search?user=` and `POST /memory` `{ user }` work on one user's memories.
  - The SDK's `app.remember()` and `app.recall()` take an `owner` option. The gateway's `POST /v1/memory/search` takes `owner`.

## [2.4.0] — 2026-12-17

Releases: `@kernova/types` 1.3.0, `@kernova/core` 2.4.0, `@kernova/sdk` 2.2.0, `@kernova/framework` 2.4.0, `@kernova/cli` 1.6.0, `create-kernova-app` 1.4.1.

The docs and the code now agree: settings that did nothing are gone or warn, and limits the docs promised are enforced.

### Changed

- **Agents' `timeoutMs` and `retries` are enforced.** Before, `defineAgent` filled them in but nothing read them: a slow model call waited for ever and a failed one wasn't tried again.
  - `timeoutMs` (default 120 s; `0` = none) fails a request that takes longer with "Agent ... timed out after N ms" and an agent `timed_out` event. The model call already sent isn't cancelled; its answer is dropped.
  - `retries` (default 1) tries a model call again after a rate limit (429), server error (5xx), timeout or network error, waiting 1 s and then twice as long each time. Each retry publishes `agent.model_retry`. Other errors (a bad key, a used-up quota, a rejected request) aren't retried. Neither are tools that already ran, nor a streamed answer that already sent text.
  - Set both on `defineAgent`, on a framework agent, or on `app.agent()` in the SDK.
- **The SDK's `app.stream()` goes through an agent,** like `ask()`. The agent's instructions, memory, budget, permission checks, rate limits, time limit, retries and events now apply. Before, it asked the model router directly with none of them. Every model turn streams, tool-calling turns included, with a blank line between them. It throws if the request fails. The old behaviour is `app.streamModel()`.
- `kernel.submit(intent, { onToken })` streams the answer's tokens (`SubmitOptions`). Self-reflection doesn't grade a streamed answer, since it has already been sent.
- Agent events carry the kernel's real environment (its config, else `NODE_ENV`, else `development`). Before, they always said `development`.
- **The CLI uses Kernova Cloud's address, `https://www.kernovacloud.com`.** `kernova doctor` warns when `KERNOVA_CLOUD_URL` or your saved login still uses the old one (`kernova-cloud.vercel.app`). The old address still works for now.

### Deprecated

- `deploy.region`, `deploy.scale`, `deploy.domain` and `deploy.env` in `kernova.config.ts` were never used. `defineConfig` now warns about each one and says where to set it instead: Kernova Cloud chooses the server; scaling, domains and environment variables are set in the project's dashboard (or `kernova.json` and `kernova env`). The same warning covers `memory.provider: 'cloud'`, which doesn't exist.
- `kernova deploy --region` warns that it isn't used, and deploys.
- `AgentConfig.concurrency` was never enforced. `defineAgent` no longer sets it.

### Docs

- Memory v2 and its storage adapters are marked experimental: the core kernel doesn't use them, no test covers them yet, and their database drivers aren't installed for you.
- The skills page's package example uses a made-up name, `@your-scope/skill-nextjs`. Kernova doesn't publish skill packages yet.
- Kubernetes advice says it's for hosting a Kernova app yourself. Kernova Cloud doesn't use Kubernetes.
- The config reference documents `version`. A test now fails if the reference and the config type list different options.
- Sample output and links no longer show a region or the old Cloud address.

## [2.3.1] — 2026-12-11

Releases: `@kernova/cli` 1.5.0.

### Added

- **`kernova start` runs Next.js's standalone server** when the build made one: a `standalone: true` in `.kernova-build/manifest.json` and a `server.js` in the project's folder. It starts `node server.js` on the port, listening on every address (`KERNOVA_APP_HOSTNAME` to change it), with the agents as before. Kernova Cloud uses it for projects whose `next.config` sets `output: 'standalone'`, so their image needs only the trimmed copy of `next` the build traced, without the full package and the SWC compilers. Without the manifest flag, or without `server.js`, it runs `next start` as before

## [2.3.0] — 2026-12-11

Releases: `@kernova/core` 2.3.0, `@kernova/framework` 2.3.0, `@kernova/sdk` 2.1.0.

### Added

- **Agent Skills (the open [agentskills.io](https://agentskills.io) standard).** A skill is a folder with a `SKILL.md` (a `name` and `description` in YAML frontmatter, then instructions), plus any reference files and scripts. Skills load in stages, so an agent can have many while its prompt stays small: only each skill's name and description go into the agent's instructions; the model loads a skill's instructions with `skills_load_skill` when a request matches, and reads its other files with `skills_read_file` only when the instructions point to them. Skills written for Claude Code and other agents that support the standard work unchanged
  - Framework: `skills: ['brand-voice']` on an agent loads `skills/brand-voice/SKILL.md` (or an npm package with a `SKILL.md` at its root). `defineSkill` modules keep working as before, with their instructions added up front
  - SDK: `app.skills('./skills')`, then `app.agent(name, { instructions, skills: true })` for every skill or `skills: ['brand-voice']` for some
  - Core: `SkillLibrary`, `skillsPlugin()`, `parseSkillFile()`, and `defineAgent({ skills })`
- **Skill scripts** (`.js`, `.mjs`, `.cjs`, `.py`, `.sh`) can be run with `skills_run_script` when enabled (framework: `skills.scripts.enabled` in `kernova.config.ts`; SDK: `app.skills(dir, { scripts: { enabled: true } })`). Off by default. Scripts run without a shell, with a timeout, and without the host's environment (so API keys stay hidden), starting in `kernova-data/workspace` in the framework
- Skill files can't be read outside their folder, through `..`, backslashes or links

## [2.2.0] — 2026-12-07

Releases: `@kernova/core` 2.2.0, `@kernova/framework` 2.2.0, `@kernova/cli` 1.4.0.

### Fixed

- **Agents didn't load on Kernova Cloud, or in any production `kernova start`,** when their files import without an extension (`'../lib/settings'`). The published `kernova start` ran them with Node's own type stripping, which can't resolve those imports, so every such agent, tool and trigger failed with `Cannot find module` and the server came up with 0 agents. It now loads them through tsx. (The fix was on `main` since 30 November but wasn't released.)
- **`kernova start` gave the agents no API keys:** it didn't read the project's env files, so agents found no model providers (`Model provider "openai" not registered. Available: `) while the Next.js app, which reads them itself, worked. The agent backend now reads `.env.production.local`, `.env.local`, `.env.production` and `.env`, as `next start` does; variables already set in the environment still win
- The file tools refuse a path that leaves the sandbox through backslashes (`..\..\etc\passwd`) on every platform, not only on Windows: an agent's path is untrusted
- `kernova start` starts without a `kernova build` manifest by looking at the project, and `kernova build` no longer fails the whole build when the agents' TypeScript check fails

### Added

- **`kernova deploy` deploys any project to Kernova Cloud,** not only Kernova ones: Next.js, static sites (Vite, Astro, React…), Node.js servers, Bun, Deno, Python (FastAPI, Django, Flask, Streamlit, Gradio), Go, Rust, Ruby, PHP, plain HTML, or anything with a Dockerfile. Kernova Cloud detects the stack and writes the Dockerfile. Optional settings go in `kernova.json`: `type: "worker"` (background apps with no web address), `crons` (Vercel-style scheduled requests, with `CRON_SECRET`), `redis: true`, `volumes`, and `build`/`start`/`port` overrides. The project's name comes from `kernova.json`, `package.json`, or its folder
- **Uploads leave out more:** Python virtualenvs and caches, framework build folders (`.nuxt`, `.svelte-kit`, `.output`, `.turbo`, `.vercel`), Rust's `target/`, and anything listed in `.kernovaignore`

### Approvals

- Tools marked `requiresConfirmation` now wait for a person: the request shows in `GET /approvals` (and Kernova Cloud's Workflows tab) until `POST /approvals/:id/approve` or `/deny`, or until it times out (`KERNOVA_APPROVAL_TIMEOUT_MINUTES`, default 30). Before, the endpoints answered without doing anything
- `ApprovalManager` keeps at most 500 requests in memory, dropping the oldest decided ones first

### CLI

- **Kernova Cloud from the terminal**: `kernova whoami`, `projects`, `logs` (`-f` follows, `--since`, `--until`, `--search`, `--tail`), `deployments`, `rollback [id]` (without an id, the deployment before the live one), `restart`, and `env ls | set | rm`. They act on the folder's project, or `--project`. They use Kernova Cloud's versioned API (`/api/v1`)
- `kernova env set` and `env rm` send all their changes in one request, so the running app restarts once; `env set KEY < file` reads the value from stdin so it stays out of shell history. Values are never shown
- `KERNOVA_CLOUD_TOKEN` gives every command an API key in CI, where nothing is saved; `kernova deploy` uses it too
- `kernova login` checks a key with Kernova Cloud before saving it, and refuses one that's wrong, deleted or expired
- `~/.kernova/credentials.json` is now readable only by you; before, it was created with the default permissions

### Project

- Releases are published from GitHub Actions ([`release.yml`](https://github.com/GodwinAdu/kernova/blob/main/.github/workflows/release.yml)) with npm trusted publishing, so every package has a provenance attestation and no npm token is stored anywhere. `scripts/publish.mjs` publishes the packages whose version isn't on npm yet, in dependency order; `scripts/release-notes.mjs` turns a `CHANGELOG.md` section into the GitHub release notes
- Added [`GOVERNANCE.md`](https://github.com/GodwinAdu/kernova/blob/main/GOVERNANCE.md), [`ROADMAP.md`](https://github.com/GodwinAdu/kernova/blob/main/ROADMAP.md), and [`.github/CODEOWNERS`](https://github.com/GodwinAdu/kernova/blob/main/.github/CODEOWNERS). Contributions are licensed under MIT, like the project
- `kernova-data/kernova.db` (test data) and the docs site's `.astro/` cache are no longer tracked; both were already in `.gitignore`

## [2.1.0] — 2026-11-28

Releases: `@kernova/types` 1.2.0, `@kernova/core` 2.1.0, `@kernova/framework` 2.1.0, `@kernova/cli` 1.3.0, `create-kernova-app` 1.4.0, and the new `@kernova/client` 0.1.0 and `@kernova/expo` 0.1.0.

### Added

- **`ctx.store` for tools:** persistent key-value storage (`get`, `set`, `delete`, `list`) shared by an app's tools. It uses PostgreSQL when the app has a database (`memory.url` or `DATABASE_URL`, table `kernova_tool_store`) and `kernova-data/tool-store.json` otherwise, so a tool can remember things without database code
- **Typed tool arguments:** `defineTool` infers the type of each `execute` argument from `parameters` (enums become unions; required parameters and ones with a `default` are always present). `defineTool<MyArgs>(...)` still works
- **`runTool(tool, args, options)`** runs a tool as an agent would (argument checks, an in-memory store, captured logs) for tests; `memoryToolStore()` makes a store to pass in
- **`@kernova/expo` (new package):** build iOS and Android apps on Kernova agents. `KernovaProvider` finds `kernova dev` on your computer by itself in development and streams replies with `expo/fetch`; `useChat`, `useThreads`, and `useConnectionStatus` hooks; `secureToken()` keeps the signed-in user's token in the Keychain or Keystore. Guide: Mobile Apps (Expo)
- **`@kernova/client` (new package):** a client for Kernova agent servers that runs anywhere JavaScript does (web, React Native, Node): `ask`, `stream`, threads, and health, plus React hooks with no DOM dependencies (`@kernova/client/react`). It takes a per-user token (`getToken`) and any fetch implementation
- **Sign-in and per-user conversations (`auth` in `kernova.config.ts`).** `authenticate({ token })` turns each request's bearer token into a user. With it, requests without a valid token get 401, each user sees and continues only their own conversations, and agents, middleware, and tools get the signed-in user (a `user` the request names for itself is ignored). `KERNOVA_API_KEY` is for your own servers: they may act for a named user and use the admin routes (memory, tasks, logs, metrics), which signed-in users can't
- **OpenAI Responses API.** gpt-5.4 and later can't reason while using tools on Chat Completions, so those requests go to `/v1/responses` instead, statelessly, with the model's encrypted reasoning carried to the next turn of a tool loop. A model Chat Completions turns away the same way is retried there and remembered. `options: { api: 'responses' | 'chat' }` chooses yourself
- **Expo template:** `npx create-kernova-app my-app --expo` (or `--template expo`) makes a Kernova project and a `mobile/` Expo app with a streaming chat screen, signed in with a development token generated for the project
- **`kernova dev --lan`:** phones and other devices on the network can reach the agent server, for mobile apps
- **Failover chains.** When a model fails (rate limit, outage, rejected key, used-up quota), the next model in its chain answers, for normal and streamed replies, tool calls, and scheduled jobs. Set them per model with `fallbacks: ['claude', 'freellmapi:auto']` in `kernova.config.ts`, for every model with `KERNOVA_FALLBACKS`, or on the router with `kernel.models.setFallbacks()`. Failing models and providers are paused according to why they failed (a rejected key pauses the provider for 10 minutes; a rate limit pauses the model for its `Retry-After`), and an exhausted chain reports what happened with each model. A stream switches models only before its first word
- **`kernova connect freellmapi`:** finds a running FreeLLMAPI (desktop app or server), reads the desktop app's unified key itself (or asks for a server's), checks it, and saves the connection to `.env.local` with free models as the backup for every model
- **`kernova dev --free`:** runs FreeLLMAPI in Docker for the project, shares the free-tier keys already in `.env.local`, reads its unified key, and stops it with `kernova dev`. `kernova dev` and `kernova doctor` also say when FreeLLMAPI is running but not connected, or connected but not running
- **FreeLLMAPI provider (`freellmapi`):** free models through [FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi), which pools the free tiers of many providers behind one endpoint. Set `FREELLMAPI_API_KEY` (and `FREELLMAPI_BASE_URL` if it doesn't run on this machine); model `auto` picks a free model

### Changed

- **Threads have owners.** The conversation store adds an `owner_id` column (existing databases are upgraded in place; their threads have no owner). `listThreads(limit, ownerId)` and `addMessage(…, ownerId)` take it
- Replies no longer start with blank lines some models put before their answer
- **Tool arguments are checked before `execute` runs.** Missing required arguments, and values that don't fit their type or `enum`, go back to the model as an error instead of reaching your code; numbers and booleans sent as text are converted, `enum` values match regardless of case, and defaults fill in missing arguments
- `ToolContext` has a new required `store` field. Code that calls a tool's `execute` directly needs to pass one (`memoryToolStore()`), or use `runTool`

### Fixed

- **A streamed reply that used tools asked the model the same question twice.** The kernel's tool loop now starts from the tool calls the stream already received
- **`ModelFallbackManager` sent every candidate to the default provider,** because it passed each candidate's model but not its provider
- **Streamed agent replies asked the model twice.** The stream endpoint made a full model call, discarded the answer when no tool was needed, then asked again to stream it. It now makes one streamed call with the agent's tools available, which roughly halves the wait (and the cost) of every streamed reply, most of all with reasoning models
- **`useAgentStream` (`@kernova/framework/react`) pasted raw JSON into replies** when a streamed event arrived split across network chunks, ignored errors the server sent in the stream, and lost a stopped reply's text. It now uses the stream reader from `@kernova/client`
- **Tool schemas sent to the model left out each parameter's `enum`, `default`, and array `items`,** so models didn't see a parameter's allowed values, and an `array` parameter had no item type (which OpenAI rejects)

## [2.0.1] — 2026-11-04

Releases: `@kernova/framework` 2.0.1, `@kernova/cli` 1.2.1.

### Security

- **The agent server listened on every network interface** in `kernova dev`, and in `kernova start` behind a Next.js app, without authentication, so anyone on the same network could call your agents and their tools. It now listens on `127.0.0.1` in those setups (the app forwards to it on localhost); set `KERNOVA_HOST` to change that. An agents-only `kernova start` still listens on all interfaces

### Fixed

- **`kernova dev` didn't start the agent server** on current versions of tsx (`node: bad option: --ignore`), and still printed "Agent backend running". It now uses `tsx watch --exclude …`, reports "running" only once the server answers `/health`, and says so when it fails to start. `tsx` is now a dependency of `@kernova/cli`, so the first `kernova dev` no longer downloads it
- Tools never received `ctx.threadId` or `ctx.user`, although the tool context documented them
- A trigger's `enabled: false` had no effect
- `kernova dev` printed a health URL that answered 404, and didn't accept quoted values in `.env.local`

### Added

- Tools get `ctx.autonomous` (`true` for trigger and schedule runs), `ctx.trigger`, and `ctx.agent`, so a tool can ask more of actions nobody asked for; `currentRequest()` returns the same from any code a request runs
- `when` on triggers: checked each time a trigger would fire; returning `false` skips the run before any model call
- `KERNOVA_HOST` sets the address the agent server listens on

## [2.0.0] — 2026-11-03

Releases: `@kernova/core` 2.0.0, `@kernova/sdk` 2.0.0, `@kernova/framework` 2.0.0, `@kernova/types` 1.1.0, `@kernova/cli` 1.2.0, `create-kernova-app` 1.3.0, `kernova` 1.0.0 (first release).

### Breaking

- **Node.js 22 or newer is now required** (`engines.node: ">=22.0.0"`). Node.js 20 reached end-of-life in April 2026. Docker images generated by `kernova deploy docker` now use `node:24-alpine`.
- **Unsafe built-in tools are off by default.** `shell-exec`, `code-eval`, `file-read`, `file-write`, and `database-query` are only available when listed in `builtInTools.enabled` (for example `enabled: [...DEFAULT_BUILT_IN_TOOLS, 'shell-exec']`). `database-query` also needs an explicit `databasePath`; it no longer defaults to the kernel's own database
- **The file-tool sandbox moved** from `<dataDir>` to `<dataDir>/workspace`, so file tools can't reach `kernova.db`
- **`web-search` is only offered when `builtInTools.webSearchProvider` is set.** It previously always returned no results
- **The gateway requires authentication.** `kernel.gateway.start()` throws unless `auth.tokens` (or `KERNOVA_API_KEY`) is set or `auth.allowAnonymous` is true. It now listens on `127.0.0.1` instead of `0.0.0.0` and sends no CORS headers unless `cors` lists origins (or is `true`)
- **Webhook routes with a `secret` always verify signatures**, using the `x-kernova-signature` header when `transform.signatureHeader` isn't set
- **Self-reflection is off by default** (`KernelConfig.reflection.enabled` defaults to `false`). It added at least one extra model call to every answer
- **Agents no longer share one conversation.** History is kept per `metadata.threadId` (`app.ask(goal, { threadId })`); intents without a thread are independent
- **Default models updated:** Anthropic `claude-sonnet-5-5`, Gemini `gemini-flash-latest`, Groq/Together `openai/gpt-oss-120b`, Fireworks `gpt-oss-120b`, Cerebras `gpt-oss-120b`, SambaNova `Meta-Llama-3.3-70B-Instruct`, Cohere `command-a-03-2025`, xAI `grok-4-latest`, Perplexity `sonar`. Several previous defaults have been retired by their providers
- `GeminiProvider.id` is now `'gemini'` (was `'custom'`)
- Persisted events older than 30 days are deleted at start and daily. Set `eventRetentionDays: 0` to keep them forever
- **Agents use their own model settings.** An agent definition's first `models` entry (provider and/or model) and its `config.temperature` / `config.maxTokens` are now sent with its model calls; they were ignored. The provider must be registered
- Providers passed in `KernelConfig.providers` replace auto-detected providers with the same ID (an auto-detected provider used to override yours)
- `DaemonRunner.start()` starts the kernel if it isn't running, and `port` now serves the gateway (which needs a token)
- `kernova studio` talks to the gateway through its own server, which adds the token (`--token` or `KERNOVA_API_KEY`), and listens on `127.0.0.1` only
- The development dashboard (`StudioServer`, started by `kernova dev`) no longer sends CORS headers and refuses cross-origin requests
- **Framework:** `defineConfig()` no longer sets a default `model` (it was `openai/gpt-4o`); without one, the first provider with an API key is used. `middleware/` files, agent `budget`, agent `model` / `temperature` / `maxTokens`, and `gateway.rateLimit` now take effect (none of them did). The framework kernel keeps no thread history of its own (`threadHistory: false`). On `SIGINT` / `SIGTERM` the server now shuts everything down and exits
- **Channel adapters verify inbound requests:** WhatsApp needs `appSecret` to receive messages; Teams requires a valid Bot Framework token; SMS and Voice require a valid `X-Twilio-Signature` (set `webhookUrl` behind a proxy); Telegram webhooks require the secret token the adapter registers. `WebhookChannelAdapter` and `WebSocketChannelAdapter` listen on `127.0.0.1` unless `secret` / `token` (or `host`) is set, and WebSocket browser connections need a listed origin or the token
- **Replies go to an explicit recipient.** `send(message, recipient)` takes an inbound message's `replyTo`. Without one, adapters use their configured default or the only conversation they've seen; with several active conversations they return an error instead of sending to whoever wrote last. `WebSocketChannelAdapter.send()` with a recipient reaches only that client
- **Framework:** self-reflection is off unless `reflection` is set in `kernova.config.ts` or on an agent (it graded nearly every answer with an extra model call). `defineAgent()` no longer fills in `temperature: 0.7`, `maxTokens: 4096`, or `middleware: []`
- `@kernova/core` now uses better-sqlite3 13 (N-API; prebuilt binaries ship in the package) and cron-parser 5
- **Azure OpenAI and Bedrock have real providers.** The `azure_openai` and `bedrock` catalog entries were placeholders that couldn't work (OpenAI format against `{resource}` URLs). Azure OpenAI's provider ID is now `azure` (`azure_openai` still works as an alias); see Added
- Audio and file parts sent to a provider that can't take them raise an error naming the provider and the input. They were sent as text such as `[audio: https://...]` (OpenAI-compatible, Anthropic) or dropped (Ollama, which also dropped image URLs)
- For subclasses: `OpenAICompatibleProvider.requestHeaders()` is now async, and URLs come from `endpoint(path, model)`; `GeminiProvider`'s settings are `protected` and its URLs come from the async `modelUrl()` and `authHeaders()`

### Security

- `code-eval` could escape its sandbox and run arbitrary code on the host (`Object.constructor('return process')()`). It now runs in a separate Node process under the permission model, with no host objects, an empty environment, a memory cap, and a hard kill on timeout
- `file-read` and `file-write` accepted paths in sibling directories that share the sandbox's name prefix (`../workspace-private/...`) and followed links out of the sandbox. Both are now rejected
- `shell-exec` passed the whole host environment, including API keys, to commands. Commands now get a minimal environment plus `builtInTools.shellEnv`
- `http-fetch` could reach localhost, private networks, and cloud metadata (`169.254.169.254`). Those addresses are blocked by default (including on redirects), and response bodies are capped
- The gateway was open to anyone who could reach the port, and to any web page via CORS `*`. See Breaking above. Token comparison is now constant-time
- Webhook signatures were checked against a re-serialized body (so real signatures failed) with a non-constant-time comparison, and a secret without `signatureHeader` skipped verification
- The tool-calling loop ran any registered tool the model named, even ones not offered to it
- The Postgres memory and conversation stores logged stored user content to stdout
- `SignalAdapter` built a shell command from message text, so a reply containing `$(...)` ran on the host. It now runs `signal-cli` without a shell. (The channel adapters are now exported, see Added)
- The development dashboard (`StudioServer`) sent `Access-Control-Allow-Origin: *` without authentication, so any web page open in the developer's browser could create API keys, read them, and submit intents
- The Studio page built into the CLI inserted memory contents, event messages, and logs as HTML (stored XSS); values are now escaped
- **Framework:** `middleware/` files never ran, so endpoints the authentication guide protected with middleware were open. `gateway.rateLimit` never limited anything (the rate limiter was constructed with the wrong arguments)
- Studio's Next.js is now 16.4.4; `npm audit --omit=dev` reports no vulnerabilities
- **Channel adapters accepted forged requests.** Teams trusted any posted activity and then sent the bot's access token to the activity's `serviceUrl`; SMS and Voice accepted any caller (a forged request could make the bot place calls on your Twilio account); WhatsApp messages, Telegram webhooks, and the generic webhook and WebSocket adapters had no checks at all. Each now verifies the platform's signature or token (see Breaking), and request bodies are capped at 1 MB
- The Email adapter didn't escape lines starting with `.`, so a reply could end the message and inject SMTP commands (sending mail anywhere through the bot's account). The IRC adapter let a `\r` in a reply inject IRC commands. Both are fixed, and recipients are validated
- Browsers don't apply CORS to WebSockets, so any web page could connect to a WebSocket channel; connections from browser origins are now refused unless listed in `allowedOrigins` or authenticated with `token`

### Added

- `kernova` package: an alias for `@kernova/cli`, so `npx kernova <command>` and `npm install -g kernova` work
- `@kernova/sdk` now exports `WebhookChannelAdapter` and `WebSocketChannelAdapter`, so `app.channel()` no longer needs a separate `@kernova/core` import
- `kernova studio` now serves the full Studio dashboard, bundled into `@kernova/cli`, and passes `--gateway` through to it
- `KernelConfig.toolPolicy` and per-agent `toolPolicy` in `defineAgent()` / `app.agent()`: allow/deny lists matched against tool IDs such as `shell-exec`
- `KernelConfig.gateway`, `rateLimits`, `eventRetentionDays`, and `shutdownTimeoutMs`; `kernel.gateway.start(config)` accepts overrides
- `app.ask(goal, { threadId })` and `thread.ask(goal)` in the SDK for multi-turn conversations
- `Kernova.create()` accepts `models`, `providers`, `toolPolicy`, `reflection`, and `gateway`
- `builtInTools.httpFetch` (`allowPrivateNetwork`, `maxResponseBytes`, `timeoutMs`), `shellEnv`, and `webSearchProvider`; `DEFAULT_BUILT_IN_TOOLS` and `UNSAFE_BUILT_IN_TOOLS` exports
- Model providers retry rate limits (429), Anthropic overload (529), and transient server errors, honouring `Retry-After`
- Image parts (`ContentPart` of type `image`) are sent to OpenAI, OpenAI-compatible, Anthropic, Gemini, and Ollama models
- Streaming reports tool calls and full token usage for OpenAI, Anthropic, and Gemini
- `ModelRouter.measureUsage()` measures the tokens used by one piece of work, even when other work runs concurrently
- `defineAgent()`, `app.agent()`, and the SDK `agent()` helper accept `model` (`{ provider?, model? }`), `temperature`, and `maxTokens`; `CompletionRequest.provider` routes a single request
- `KernelConfig.threadHistory`, `planning`, `rag`, and `identity` (session TTL); `Kernova.create()` also accepts `threadHistory`, `planning`, `rag`, and `rateLimits`
- `@kernova/core` exports the channel adapters (`SlackAdapter`, `DiscordAdapter`, `TelegramAdapter`, `WhatsAppAdapter`, `EmailAdapter`, `TeamsAdapter`, `SmsAdapter`, `SignalAdapter`, `MatrixAdapter`, `IrcAdapter`, `VoiceAdapter`, `PushAdapter`, `RssAdapter`), `ConnectorRegistry`, `Scheduler`, `BackgroundLoopModule`, `ApprovalManager`, `DurableExecutor`, `CheckpointStore`, and the `AssembleParams` / `CompactParams` types
- `kernel.events.subscribe()` accepts a single pattern string as well as an array
- `kernova serve --host`, `--shutdown-timeout`, `--heartbeat`; `DaemonConfig.host`; `kernova studio --token`; `KERNOVA_DATA_DIR` for `serve`, `status`, `schedule`, `queue`, and `triggers`
- `kernova schedule|triggers enable|disable` accept a name or an ID prefix (the list output shortens IDs)
- **Framework:** skills (instructions, knowledge files, tools, MCP servers), MCP servers from `mcp:`, agent `schedule` / `triggers` (event patterns now fire, not only cron and intervals), per-agent `budget`, `builtInTools` and `toolPolicy` in `kernova.config.ts`, `plugins`, `gateway.openaiCompat` (`POST /v1/chat/completions`), local providers and custom `baseUrl` / `apiKeyEnv`, `google` as an alias for `gemini`, and `close()` on the object `createServer()` returns
- `@kernova/sdk` exports `DEFAULT_BUILT_IN_TOOLS` and `UNSAFE_BUILT_IN_TOOLS`
- `kernel.channels.onMessage()` and `kernel.channels.reply()`; `InboundMessage.replyTo`; a `recipient` argument on every adapter's `send()`
- `app.reply(msg, content)` in the SDK, and `app.channel()` accepts platform adapters (`SlackAdapter`, `TeamsAdapter`, ...) as well as SDK adapters
- Channel options: `secret`, `signatureHeader`, `host` (webhook); `token`, `allowedOrigins`, `host` (WebSocket); `appSecret`, `webhookPort` (WhatsApp); `secretToken`, `webhookPort` (Telegram); `port`, `openIdMetadataUrl` (Teams); `webhookUrl` (SMS, Voice)
- **Framework:** `reflection` in `kernova.config.ts` and on agents; agent budget usage is saved in `kernova-data/agent-budgets.json`, so monthly limits hold across restarts
- **Cloud platforms**, authenticated without extra packages:
  - `AzureOpenAIProvider` (`azure`): Azure OpenAI and AI Foundry through the v1 API, with an API key or Microsoft Entra ID (app credentials, managed identity, or your own `getToken()`); `apiVersion` uses the older deployment-based API
  - `BedrockProvider` (`bedrock`): every Bedrock chat model through the Converse API, with a Bedrock API key (`AWS_BEARER_TOKEN_BEDROCK`) or SigV4-signed AWS credentials from the environment, `~/.aws` profiles (static keys or `credential_process`), web identity (EKS), container credentials (ECS), or EC2 instance metadata; Titan and Cohere embeddings; foundation models and inference profiles in `listModels()`
  - `VertexAIProvider` (`vertex`): Gemini on Vertex AI with a service account key, gcloud Application Default Credentials, the metadata server, or an express-mode API key; embeddings through `:predict`
  - `GoogleAuth`, `AwsCredentialChain`, and `signAwsRequest()` are exported for your own calls
- Catalog providers `qwen` (Alibaba Cloud Model Studio), `moonshot` (Kimi, default `kimi-k3.1-pro`), `zai` (GLM, default `glm-5.3`), `huggingface` (Inference Providers), and `nvidia` (NIM), and the aliases `azure_openai`, `vertex-ai`, `aws-bedrock`, `dashscope`, `kimi`, and `glm`. `ProviderConfig.options` and `options` on models in `kernova.config.ts` carry provider-specific settings (region, project, endpoint, ...)
- **Structured output:** `CompletionRequest.responseFormat` (`{ type: 'json' }` or `{ type: 'json_schema', schema }`) for every provider, mapped to OpenAI's `response_format`, Claude's `output_config.format`, Gemini's `responseJsonSchema`, Ollama's `format`, and a forced tool on Bedrock; the parsed answer is in `response.parsed`
- **Reasoning controls:** `CompletionRequest.reasoning` (`effort` from `none` to `max`, `budgetTokens`, `includeThoughts`), mapped to OpenAI `reasoning_effort`, Claude adaptive thinking and effort (Claude 4.6 and later, which don't take token budgets) or a thinking budget (earlier models), Gemini `thinkingLevel` / `thinkingBudget`, Bedrock's per-model settings, OpenRouter, Qwen, Kimi, GLM, and Ollama `think`. Levels a model doesn't take become the nearest one it does, and requests that ask for reasoning get a 16,384-token output limit by default (thinking counts toward it). The model's reasoning comes back in `response.reasoning` and in stream chunks' `reasoning`; `response.providerData` carries what a provider needs back during tool use (Claude's signed thinking, DeepSeek's and Kimi's `reasoning_content`), and agents send it back automatically
- **Prompt caching:** `CompletionRequest.cache` sets cache breakpoints for Claude and cache points for Bedrock; `TokenUsage` reports `cachedTokens`, `cacheWriteTokens`, and `reasoningTokens` for every provider that returns them, and the router's totals include them
- **Audio and file input:** OpenAI-compatible APIs take `input_audio` and `file` parts; Claude takes PDF and plain-text documents; Gemini and Vertex AI take audio, video, and files as inline data or file URIs; Bedrock takes images and documents as bytes or `s3://` URIs. File parts accept a `filename`
- `ModelProvider.listModels()` and `embedMany()`, implemented by every built-in provider, and `ModelRouter.listModels(provider?)` and `embedMany()`. Model listings include context windows and capabilities when the API reports them
- `defineAgent()` (core and framework), `app.agent()`, and the SDK `agent()` helper accept `reasoning`, `responseFormat`, and `promptCache`
- `OPENAI_ORG_ID` / `OPENAI_PROJECT_ID` (or `organization` / `project`), `ANTHROPIC_BASE_URL`, `OLLAMA_HOST`, and Ollama's `embeddingModel`
- OpenAI-compatible provider options `reasoningEfforts`, `omitTemperature`, `maxTokensField`, and `defaultMaxTokens` (in code or a provider config's `options`), for APIs with their own rules
- **`kernova doctor` checks every provider** through the kernel's own provider classes (it only knew OpenAI, Anthropic, Gemini, and Ollama, through its own requests), including cloud sign-in for Azure, Bedrock, and Vertex AI; `--provider` checks the providers you name. It exits with code 1 when no provider works
- `setLongTimeout()` and `setLongInterval()` in `@kernova/core`: timers for delays past `setTimeout`'s limit of about 24.8 days

### Fixed

- **Anthropic tool calling failed** on the request after any tool call: the assistant's `tool_use` blocks weren't sent back, so the API rejected the `tool_result`. Parallel tool results are now grouped into one message, and all system messages are sent (only the first was)
- **Only OpenAI and Anthropic keys worked out of the box.** With any other auto-detected provider, every request asked for a model literally named `"default"`. The kernel now uses each provider's own default model (and `OPENAI_MODEL` is respected)
- Gemini tool results were named after the call ID instead of the function; thought signatures are now returned with function calls; tool schemas use `parametersJsonSchema` (the old field rejected `additionalProperties` and `default`, used by the built-in tools); the API key is sent in a header instead of the URL; embeddings use `gemini-embedding-001`
- OpenAI: reasoning models (`gpt-5`, `o*`) rejected `temperature`, `stop`, and `max_tokens`; streamed responses never reported token usage; malformed tool arguments failed the whole response
- Local OpenAI-compatible servers (LM Studio, vLLM, llama.cpp) were unusable because they were treated as unavailable without an API key, and declared embedding support was ignored
- Cohere pointed at its native API instead of its OpenAI-compatible endpoint
- `ModelRouter.embed()` failed if the first provider couldn't embed instead of trying the next one; routing overrides were ignored for agent and vision calls (`metadata.purpose`)
- Documents ingested into `kernel.rag` were retrieved but never given to the agent
- `KernelConfig.toolPolicy` and the tool policy engine had no effect on what agents could call; MCP tools were never available to agents despite the docs. Connected MCP servers' tools are now registered as plugin tools
- Submitting with an `owner` that isn't a registered identity failed with "Permission denied". Unregistered owners are now treated as labels; registered identities still need `intent:submit`
- All requests without an owner shared one 100-requests-per-minute limit, including the kernel's own sub-agents and schedules. The internal `system` owner is now only limited by an explicit rule
- Budgets charged concurrent intents for each other's tokens; usage is now measured per intent, including reflection
- Reflection with no `threshold` set rewrote every answer (an undefined threshold replaced the default), and an unparseable grade triggered rewrites. `defineAgent({ reflection })` was ignored, and a per-agent `enabled: true` didn't apply when reflection was globally off
- `kernel.stop()` left the identity database open (the data folder stayed locked on Windows) and didn't wait for active intents; it now refuses new intents and waits up to `shutdownTimeoutMs`
- `shell-exec` timeouts killed only the shell on Windows, leaving the command running; the whole process tree is now killed. The model can no longer raise the configured timeouts of `shell-exec`, `code-eval`, or `http-fetch`
- `regex-match` couldn't stop catastrophic backtracking and froze the process; patterns now run in a worker thread with a hard timeout
- An async infinite loop in `code-eval` hung the host process
- The library printed debug lines to stdout on every request (agent logs, tool lists, OpenAI responses). Agent `log()` output now goes to events, and to the console only with `debug: true`
- `@kernova/core/gateway` and `@kernova/core/daemon` imports in the docs didn't resolve; they're imported from `@kernova/core`
- **Framework apps sent conversation history twice** (and the prompt grew every turn) once the kernel kept thread history; the framework keeps its own
- `kernova serve` never started the kernel (every intent failed with "Kernel is not running"), ignored `--port`, and printed "Daemon is running" only after shutdown
- `app.channel()` never connected its adapter, so SDK webhook and WebSocket channels never listened
- Projects from `kernova init` didn't run (`kernovaKernel` import, agent never registered) and installed `@kernova/core` 0.1.x
- `kernova status` always reported the daemon as "Unknown" (wrong column), missed `src/agents/` and `.agent.yaml` when counting agents, and saw no heartbeat for the first 60 seconds (the daemon now sends one at start)
- `kernova deploy docker` wrote a Dockerfile that failed for core projects and left out framework folders such as `tools/`, `middleware/`, and `skills/`
- `${VAR}` references in `.kernova/mcp.json` were passed to MCP servers literally
- A `measureUsage()` scope nested in another counted only toward the inner one
- The SDK `agent()` helper dropped `reflection` and `toolPolicy`; daemon agent config files ignored `model`
- Approval events used an invalid severity (`warning`)
- **Messages received through `kernel.channels` went nowhere:** the registry had no way to register a handler
- Every channel adapter replied to whoever wrote last, and `WebSocketChannelAdapter.send()` broadcast each reply to every connected client
- Slack messages were dropped as invalid (Slack's `ts` was used as the timestamp)
- Telegram replies with unbalanced Markdown were rejected (they're now resent as plain text), and long-polling retried in a tight loop while the network was down
- The Teams adapter's access token expired after an hour and was never refreshed
- Framework agents created with `defineAgent()` got `middleware: []`, so no middleware ran for them
- `getNextCronDate()` returned a meaningless date for an invalid reference date; it now throws
- `jsonMode` was ignored by every provider; it now asks for JSON (`response_format`, `responseMimeType`, Ollama's `format`, or an instruction for Claude)
- Mistral and Cohere embeddings asked for OpenAI's `text-embedding-3-small`; they now use `mistral-embed` and `embed-v4.0`
- Ollama streams lost tool calls and the length stop reason, and the "Ollama is not running" hint never appeared (Node's fetch reports the refused connection in `cause`)
- Gemini prompts blocked by its safety filters (`promptFeedback`), answers stopped for recitation or prohibited content, and Claude refusals were reported as a normal stop; they now finish with `error`
- Simulated streaming (providers without `stream()`) dropped tool calls from the final chunk
- API errors now show the provider's error message instead of the whole response body
- **Scheduled jobs due more than about 24.8 days out ran immediately** (Node fires longer `setTimeout` delays after 1 ms), and a cron job such as a yearly report then ran again and again. The same limit made approvals with long timeouts expire at once, background loops with long intervals run constantly, and framework triggers such as `schedule.30d` fire every millisecond. All of them now wait the full time
- `OPENAI_BASE_URL`, `OPENAI_MODEL`, `ANTHROPIC_BASE_URL`, and `OLLAMA_HOST` were ignored when the provider was auto-detected (the catalog's defaults took precedence), so requests went to the default endpoint and model

- **`ephemeral: true` now keeps every store in memory.** The scheduler, background loops, task queue, and triggers previously wrote to `./kernova-data/kernova.db` even in ephemeral mode
- The scheduler no longer hangs on startup when a frequent job has been offline for a long time. Missed-run reporting is capped at 100 events per job, and the last one is marked `truncated: true`
- `kernova studio` crashed with `__dirname is not defined`
- `kernova studio` could serve files outside its asset folder through `..` paths. Requests outside the folder now get `403`
- `kernova --version` always printed `0.1.0`. It now reports the installed version
- `kernova --help` now lists every command (`create`, `build`, `start`, `login`, `logout`, `studio`, `doctor` were missing)
- `PluginRegistry.executeTool()` and `getTool()` accept the original tool ID (`math:add`) as well as the sanitized one (`math_add`)
- `PluginRegistry.unregister()` now removes the plugin's tools. They were previously left behind
- Published packages no longer include compiled test files. Builds start from a clean `dist/`, and `prepublishOnly` rebuilds before publishing

### Documentation

- Rewrote the README for every published package (`@kernova/core`, `@kernova/sdk`, `@kernova/framework`, `@kernova/cli`, `@kernova/types`, `create-kernova-app`) with verified API examples, configuration, and troubleshooting
- Added READMEs for `create-kernova-app`, `kernova`, and `@kernova/studio`
- Documentation links now point to the docs site, [kernova2026.vercel.app](https://kernova2026.vercel.app)
- Replaced remaining "Nexus" naming with "Kernova" across code, docs, specs, the website, and the language SDKs. The deprecated `Nexus*` aliases are still exported for backward compatibility
- Added `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, issue and pull request templates
- Checked every docs page against the code: fixed 23 imports and 17 method calls that didn't exist (for example `kernel.events.on`, `kernel.identity.register`, `kernel.budget.setBudget`, `app.ingest`), the workflow examples (wrong step format), the core API method tables (workflows, plugins, channels, identity, sandbox), `kernova daemon` (it's `kernova serve`), six broken links, the Studio and gateway setup, retired Groq models, and the CLI workflow example (rewritten from real command output)
- The channels guide documents each adapter's request verification, `replyTo` and replies, and the new channel options
- The providers guide covers Azure OpenAI, Bedrock, and Vertex AI setup and authentication, and a per-provider table of structured output, reasoning, caching, audio, and file support. Fixed the model routing examples in the core API reference and the core examples, which used a `purposes` key and an array `fallback` that don't exist (it's `overrides` and `fallback: { provider, model }`)

### Changed

- Package metadata now points to the correct repository (`github.com/GodwinAdu/kernova`) and the docs site, with `bugs`, `engines`, and `publishConfig` fields
- Each published package now includes the `LICENSE` file
- `@kernova/cli` publishes only `dist/` and the bundled `studio/` (no longer ships `src/` and `tsconfig.json`)
- CI builds and tests every pull request on Node.js 22 and 24
- Development: TypeScript 6, Vitest 5, and fast-check 4; `rimraf` replaced by a built-in clean script, so `npm audit` reports no vulnerabilities. Projects from `kernova init` and `create-kernova-app` use TypeScript 6 (with `"types": ["node"]`)

## [0.2.0] — 2025-07-10

### Added

- **Daemon Mode**
  - `kernova serve` CLI command for persistent agent execution
  - `app.serve(options)` SDK method to start a DaemonRunner
  - Graceful shutdown with configurable timeout (default: 30s)
  - Heartbeat emission (`daemon.heartbeat` event) at configurable intervals

- **Scheduler Enhancement**
  - One-shot delayed jobs via `delayMs` field on `ScheduledJobInput`
  - `app.schedule(name, cronOrDelay, handler)` SDK method (accepts cron string or delay in ms)

- **Task Queue Enhancement**
  - Configurable concurrency limit (default: 5) with worker pool
  - Priority-ordered dequeue (critical > high > medium > low), FIFO within same level
  - `app.enqueue(handler, payload, options)` SDK method

- **Channel System**
  - `ChannelAdapter` interface with `connect()`, `disconnect()`, `send()`, `onMessage()` methods
  - `WebhookChannelAdapter` — HTTP POST receiver with configurable port and path
  - `WebSocketChannelAdapter` — WS server with ping/pong keepalive (30s interval)
  - `app.channel(name, adapter)` and `app.onMessage(handler)` SDK methods

- **Conversation Threads**
  - Sliding window with summarization (oldest messages summarized when exceeding window size)
  - `app.thread(threadId)` SDK method returning a `ThreadHandle` with `addMessage()` and `getContext()`

- **Agent Planning**
  - Plan-and-execute pattern with `plan.step.started` and `plan.step.completed` events
  - Replanning on step failure (invokes model to replan remaining steps with error context)
  - `maxSteps` limit (default: 10) to prevent unbounded plan execution
  - `app.plan(goal, options)` SDK method

- **Agent Config Files**
  - YAML/JSON declarative agent definitions (`.agent.yaml`, `.agent.yml`, `.agent.json`)
  - `extends` field for config inheritance (merge base + child configs)
  - Hot-reload when `--watch` flag is set on `kernova serve`
  - `kernova init` now generates a starter `.agent.yaml` file

- **Built-in Tools**
  - `http-fetch` — HTTP requests with configurable method, headers, body
  - `file-read` — read file contents within sandbox directory
  - `file-write` — write content to files within sandbox directory
  - `shell-exec` — execute shell commands with timeout (default: 30s) within sandbox
  - `date-time` — current date, time, timezone, and formatted strings
  - `web-search` — web search with configurable provider (stub/adapter pattern)
  - Sandbox enforcement for file and shell tools (path traversal rejected)
  - Per-tool enable/disable configuration via `KernelConfig`

- **Self-Reflection**
  - Configurable confidence threshold (default: 0.7) — regenerates response if score is below
  - Max regeneration limit (default: 2) to prevent infinite loops
  - `reflection.regenerated` event with original and new confidence scores
  - Per-agent and global configuration for enabling/disabling reflection

- **Proactive Triggers**
  - Event-driven rule engine with SQLite persistence
  - Cooldown enforcement — rules cannot fire more than once per `cooldownMs` period
  - `app.trigger(name, eventPattern, action)` SDK method

- **CLI Commands**
  - `kernova serve` — persistent daemon with `--config`, `--watch`, `--port`, `--data-dir` options
  - `kernova schedule list|enable|disable` — scheduler management
  - `kernova queue status|replay` — task queue management
  - `kernova triggers list` — trigger rule listing

- **Testing**
  - 14 property-based tests covering scheduler, task queue, conversations, triggers, config, tools, reflection, and backward compatibility
  - Integration tests for CLI commands and full autonomy flow

### Changed

- Renamed `NexusKernel` → `KernovaKernel` (deprecated alias preserved)
- Renamed `Nexus` → `Kernova` SDK class (deprecated alias preserved)
- Renamed all `Nexus*` types to `Kernova*` (`NexusId` → `KernovaId`, `NexusObject` → `KernovaObject`, `NexusEvent` → `KernovaEvent`)
- CLI commands now use `kernova` prefix instead of `nexus`

### Deprecated

- `NexusKernel` — use `KernovaKernel`
- `Nexus` — use `Kernova`
- `NexusEvent` — use `KernovaEvent`
- `NexusId` — use `KernovaId`
- `NexusObject` — use `KernovaObject`

## [0.1.0] — 2026-07-08

### Added

- **Core Runtime** (`@nexus/core`)
  - NexusKernel with intent lifecycle management
  - Event-native architecture with SQLite persistence
  - Five-layer memory system with FTS5 search and vector embeddings
  - 20+ model providers (OpenAI, Anthropic, Gemini, DeepSeek, Groq, etc.)
  - Universal Model Protocol (config-driven provider support)
  - Plugin system with tools and middleware
  - Workflow engine with multi-step execution and human approval
  - Multi-agent coordination (delegation, ask, broadcast)
  - Identity & auth (API keys, sessions, roles, permissions)
  - Rate limiting & cost control (budgets, throttling)
  - Streaming responses (AsyncGenerator)
  - Hot reload for development
  - Studio web dashboard (localhost:4200)
  - AgentCoordinator for multi-agent patterns

- **SDK** (`@nexus/sdk`)
  - `Nexus.create()` — one-line setup
  - `app.agent()` — minimal agent definition
  - `app.tool()` — minimal tool registration
  - `app.ask()` — submit intents
  - `app.remember()` / `app.recall()` — memory operations

- **CLI** (`@nexus/cli`)
  - `nexus init` — project scaffolding
  - `nexus dev` — development runtime with hot reload + Studio
  - `nexus agent create/list` — agent management
  - `nexus status` — runtime status

- **Types** (`@nexus/types`)
  - Universal Object Model
  - Intent, Agent, Event, Memory, Workflow, Identity, Model types
  - Streaming types

- **Documentation**
  - Architecture document
  - Vision document
  - 9 Architecture Decision Records
  - 7 Protocol specifications (NP-000 through NP-006)
  - Getting started guide
  - API reference
  - Configuration guide
  - Progress tracker
  - Contributing guide

- **Testing**
  - 63 tests across 7 test files
  - Covers kernel, events, memory, plugins, identity, budgets, coordination
