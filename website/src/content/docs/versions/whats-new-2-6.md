---
title: What's New in 2.6
description: Free models in Claude Code, Codex and your other coding tools with one command, free web search, free safety checks, and a count of what you saved.
sidebar:
  badge:
    text: New
    variant: tip
---

Kernova 2.5 gave every Kernova app free models. Kernova 2.6 (released 2026-12-28) brings them to the tools you already use, with no Kernova project needed. Agents can also search the web and check messages for abuse at no cost, and Kernova shows how much the free models saved you.

To upgrade, see [Upgrading](/versions/upgrading/#from-25-to-26). Every change is in the [Changelog](/versions/changelog/).

## Free models in your coding tools

One command starts them, and opens a page to manage them:

```bash
npx @kernova/cli@latest free --open
```

It runs on your computer and speaks the OpenAI, Anthropic, Gemini and Ollama APIs, so most AI tools can use it. Kernova picks the best free model your keys allow, and moves to the next when one is busy or used up. You don't need a key to start; a free one from Groq or Gemini gives much better answers.

### Connect a tool in one step

```bash
npx @kernova/cli@latest free connect
```

It finds Claude Code, Codex, Continue, OpenCode, Aider and the Cline CLI on your computer, asks which to connect, and writes only the settings each one needs. Your earlier settings are kept, and `kernova free disconnect` puts them back.

To try one session without changing any settings:

```bash
npx @kernova/cli@latest free run claude   # or codex, opencode, aider
```

### A page to manage it

Press `o` in the terminal, or start with `--open`:

- **Home:** what you've saved, and which model answered each request.
- **Tools:** connect and disconnect with a button.
- **Keys:** paste a free key; it's tested and used at once, with no restart.
- **Models:** each model's limits, and which are paused and why.
- **Try it:** a chat with any of the models.

The page opens only on your computer, and never shows a saved key.

[Try it in five minutes](/guides/free-models-in-your-tools/#try-it-in-five-minutes), or read the [full guide](/guides/free-models-in-your-tools/), which also covers Cursor, the OpenAI and Anthropic SDKs, and curl.

## See what you saved

Kernova counts the requests and tokens the free models answered this month, and estimates what they would have cost on a paid model (about $3 per million tokens). Find it in:

- `kernova dev`, on the `free` line (press `f` to see it again);
- `kernova models free`;
- Studio's Free Models page;
- `GET /free-models` on your app, or `kernel.models.freeReport()` in code.

## Free web search

The `web-search` tool now works with no setup and no key, and the new `web-read` tool reads a page as clean text:

```typescript
export default defineAgent({
  name: 'Researcher',
  model: 'free',
  instructions: 'Search the web, read the best sources, and answer with links to them.',
  tools: ['web-search', 'web-read'],
});
```

Search uses the services you have keys for, then ones that need no key, and moves on when one runs out. New projects have both tools from the start. See [Free web search](/concepts/free-models/#free-web-search).

## Free safety checks

A chat open to the public needs a filter. One line checks what users send, and refuses abuse before an agent runs:

```typescript
export default defineConfig({
  model: { provider: 'free' },
  safety: true,
});
```

It costs nothing with a Groq, OpenAI or Mistral key, and is off unless you turn it on. See [`safety`](/framework/config-reference/#safety).

## Models that see

`free:vision` uses only free models that read images, for agents that work with photos, receipts and screenshots:

```typescript
export default defineAgent({
  name: 'Receipts',
  model: 'free:vision',
  instructions: 'Read the receipt and list each item with its price.',
});
```

It needs a free key for a provider with such a model: Gemini, Cloudflare, OpenRouter or Z.ai.

## Triggers and schedules you can rely on

- **`filter` on a trigger** picks which events start a run: `filter: { channelType: 'whatsapp' }`. See [Filters](/concepts/triggers/#filters).
- **Missed runs are reported** when the app starts again. With `catchUp: true`, the task runs once to make up for them. See [Missed runs](/concepts/triggers/#missed-runs).
- **Free-model calls count as $0 in budgets,** so an agent on free models no longer reaches its `maxCostUsd` without spending anything.

## Also in this release

- **The model API speaks OpenAI's Responses API** (`POST /v1/responses`), the only format current Codex versions use.
- **`kernova deploy` works from Git Bash on Windows.**
- **Core Concepts has six new pages,** among them [The Kernel](/concepts/kernel/), [Models](/concepts/models/) and [Free Models](/concepts/free-models/).
