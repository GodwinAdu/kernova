---
title: Create a Project
description: Scaffold a new full-stack Kernova project in seconds.
---

## Using npx (recommended)

```bash
npx create-kernova-app my-app
cd my-app
npm run dev
```

The installer asks what you want (arrow keys to choose, Enter to confirm):
- the project's name;
- the frontend;
- a starting point;
- the package manager;
- whether to install the dependencies and make a Git repository;
- whether to add a free AI key.

It shows your choices to review, then:
- creates the project;
- installs its dependencies, with the installer's output in a live panel;
- makes a Git repository with a first commit;
- ends with the commands to run.

Open http://localhost:3000 and the chat answers with free models.

### A free AI key

Kernova has no AI keys to hand out, so the installer helps you get your own free one:

| Choice | What happens |
|---|---|
| **Get a free Groq key** (recommended) | Opens [console.groq.com/keys](https://console.groq.com/keys). Sign in (free, no card), create a key and paste it. Fast, and its models use tools. |
| **Get a free Gemini key** | Opens [aistudio.google.com/apikey](https://aistudio.google.com/apikey). On the free tier, Google may read your prompts. |
| **Use the key you have set** | Shown when `GROQ_API_KEY` or `GEMINI_API_KEY` is already set in your shell. |
| **Skip for now** | The keyless free models answer while you develop. They're slow, share daily limits and aren't private, and they're off in production. |

- The installer checks the key with the provider before saving it. A key the provider refuses can be pasted again, or skipped with Enter.
- The key goes in `.env.local`, which the project's `.gitignore` keeps out of Git. The installer never prints it.
- Set `BROWSER=none` to stop it opening the page.
- With `--yes`, or when no one is at the keyboard, the step is skipped.

You can add a key later in `.env.local` at any time. `kernova models free` lists the providers.

Pick your package manager with the menu above a command block: the project is made with the one that runs `create-kernova-app`. With pnpm, Yarn or Bun it installs with that one, and the commands it prints are its own (`pnpm dev`). Each gets the settings it needs:

| Package manager | Added to the project | Why |
|---|---|---|
| npm | `allowScripts` in package.json | From a lockfile, npm compiles better-sqlite3, which needs a C++ compiler, instead of using its ready-made binaries. npm 11.16 and later read this setting |
| pnpm | `pnpm-workspace.yaml` approving esbuild, better-sqlite3, sharp and unrs-resolver | pnpm 10 and later run no install script they weren't told about, and pnpm 11 and later stop the install |
| Yarn | `.yarnrc`, `.yarnrc.yml` (`nodeLinker: node-modules`), `dependenciesMeta` in package.json, an empty `yarn.lock` | Yarn compiles better-sqlite3 from source, which needs a C++ compiler, instead of using its ready-made binaries; Plug'n'Play doesn't work with Next.js |
| Bun | nothing | |

Tried with npm 11, pnpm 12, Yarn 1.22, Yarn 4.9 and Bun 1.5 on Windows: each installs, and `dev` starts the app and the agents.

## Options

```bash
# Default template (1 agent + chat UI)
npx create-kernova-app my-app

# Multi-agent template (support + researcher agents)
npx create-kernova-app my-app --template multi-agent

# React with Vite, an Expo mobile app, or agents only
npx create-kernova-app my-app --react
npx create-kernova-app my-app --expo
npx create-kernova-app my-app --no-frontend

# No questions: the defaults for anything not given (also when there's no terminal, as in CI)
npx create-kernova-app my-app --yes

# Another package manager than the one running it
npx create-kernova-app my-app --pm pnpm

# Skip installing dependencies, or the Git repository
npx create-kernova-app my-app --no-install --no-git
```

## Using the CLI

If you already have `@kernova/cli` installed globally:

```bash
kernova create my-app
kernova create my-app --template multi-agent
kernova create my-app --no-frontend
```

## What You Get

After running `create-kernova-app`, you'll have:

```
my-app/
├── app/
│   ├── layout.tsx         # Wraps your app with KernovaProvider
│   ├── page.tsx           # Landing page
│   ├── globals.css        # Starter styles
│   └── chat/
│       └── page.tsx       # Chat page using useAgentStream
├── agents/
│   ├── assistant.agent.ts # Your first agent
│   └── tools/             # Your tools (web-search and web-read are built in and free)
├── memory/
│   └── conversations.ts   # Memory schema
├── kernova.config.ts      # Project configuration
├── next.config.ts         # Next.js rewrites (auto-configured)
├── .env.local             # Your API keys go here
├── package.json
└── tsconfig.json
```

## Configuration

The `kernova.config.ts` file defines your project settings:

```typescript
import { defineConfig } from '@kernova/framework/config';

export default defineConfig({
  name: 'my-app',
  // Free models: the free tiers of the providers you have keys for, and keyless ones while you develop
  model: {
    provider: 'free',
    model: 'smart', // or 'fast', or 'tools'
  },
  memory: {
    provider: 'local',
    embeddingModel: 'text-embedding-3-small',
  },
  gateway: {
    openaiCompat: true,
    cors: ['*'],
    rateLimit: { requests: 100, window: '1m' },
  },
  app: {
    framework: 'next',
    port: 3000,
  },
});
```

## Environment Variables

No AI key is needed to start. New projects use free models: with no key, keyless free models answer while you develop. They're weak and not private, and they're off in production, so add a free key to `.env.local` for better ones:

```bash
GROQ_API_KEY=gsk_...   # free from console.groq.com
```

`kernova models free` shows which free models your keys reach and which keys to get next. See [Free Models, Built In](/guides/providers/#free-models-built-in).

To use a paid model instead, add its key and set it in `kernova.config.ts`:

```typescript
model: { provider: 'openai', model: 'gpt-4o' },   // with OPENAI_API_KEY in .env.local
```

Run `kernova dev` and your agent is ready to talk.

## Development Commands

| Command | What It Does |
|---------|-------------|
| `kernova dev` | Start frontend + agents (one URL) |
| `kernova build` | Build for production |
| `kernova start` | Run production server locally |
| `kernova deploy` | Deploy to Kernova Cloud |
