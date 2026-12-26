---
title: Contribution Guide
description: How to contribute code to Kernova, from your first clone to a merged pull request.
---

Thanks for helping build Kernova. This page covers code contributions. For changes to these docs, see the [Docs Contribution Guide](/community/docs-contribution-guide/). The full reference, including releases, is [`CONTRIBUTING.md`](https://github.com/GodwinAdu/kernova/blob/main/CONTRIBUTING.md) in the repository.

## Before you start

**Small changes** (typos, docs, small bug fixes) can go straight to a pull request.

**Larger changes** (a new feature, a new public API, an architectural change) start with an [issue](https://github.com/GodwinAdu/kernova/issues), so the approach is agreed before you spend time on it. Kernova is docs-first:

> Nothing gets built unless documentation already defines it.

For a new feature:

1. Check [`ROADMAP.md`](https://github.com/GodwinAdu/kernova/blob/main/ROADMAP.md) and the [open issues](https://github.com/GodwinAdu/kernova/issues).
2. Write a spec in `docs/specs/<feature-name>.md`: what it does, and why.
3. For an architectural decision, add a record in [`docs/decisions/`](https://github.com/GodwinAdu/kernova/tree/main/docs/decisions).
4. Then build it.

Every feature should answer: who will use it, what problem it solves today, why existing tools don't solve it, and how we'll know it works.

## Set up

You need **Node.js 22 or newer**, **npm 10 or newer** and **Git**. The repository is an npm workspaces monorepo, so use npm inside it, whichever package manager your own projects use. `better-sqlite3` may need native build tools if no prebuilt binary fits your platform (Xcode command line tools, `build-essential` and `python3`, or Visual Studio Build Tools).

1. [Fork the repository](https://github.com/GodwinAdu/kernova/fork), then clone your fork:

   ```bash npm-only
   git clone https://github.com/<your-username>/kernova.git
   cd kernova
   git remote add upstream https://github.com/GodwinAdu/kernova.git
   ```

2. Install, build and test:

   ```bash npm-only
   npm install
   npm run build
   npm test
   ```

3. Try the CLI from source:

   ```bash
   node packages/cli/dist/bin.js --help
   ```

Tests don't need a model key. Running the examples against a real model does (for example `GROQ_API_KEY`, which is free).

## Repository structure

```
kernova/
├── packages/
│   ├── types/               # @kernova/types: shared type definitions
│   ├── core/                # @kernova/core: the runtime kernel
│   ├── sdk/                 # @kernova/sdk: high-level API over core
│   ├── framework/           # @kernova/framework: full-stack framework and React hooks
│   ├── cli/                 # @kernova/cli: the `kernova` command
│   ├── kernova/             # kernova: so `npx kernova` runs @kernova/cli
│   ├── client/              # @kernova/client: talk to agents from any JavaScript app
│   ├── expo/                # @kernova/expo: mobile apps with Expo
│   ├── create-kernova-app/  # the project scaffolder
│   └── studio/              # Studio dashboard, bundled into the CLI
├── sdks/                    # HTTP clients: Python, Go, Rust, Java, C#, Swift
├── examples/                # runnable TypeScript examples
├── docs/                    # design docs: vision, architecture, specs, decisions
└── website/                 # these docs (Astro Starlight)
```

Packages build in dependency order (Turborepo does it for you): `@kernova/types` → `@kernova/core` → `@kernova/sdk`, `@kernova/framework`, `@kernova/cli`. After changing `types` or `core`, rebuild so the others see the change.

| Command | What it does |
|---|---|
| `npm run build` | Build every package (cached) |
| `npm run dev` | Watch every package |
| `npm test` | Run every test once |
| `npm run build --workspace=@kernova/core` | Build one package |
| `npx vitest run packages/core` | Test one package |

## Make a change

1. Sync with upstream, then branch off `main`:

   ```bash npm-only
   git checkout main
   git pull upstream main
   git checkout -b fix/sdk-tool-timeout
   ```

   Prefixes: `feat/`, `fix/`, `docs/`, `refactor/`, `test/`, `chore/`.

2. Make the change, with tests:
   - Every bug fix includes a test that fails without the fix.
   - Every feature has tests for the main path and the important edge cases.
   - Tests never call real model APIs: use `MockModelProvider` from `@kernova/core`, and `ephemeral: true` or a temporary `dataDir`.

3. **Update the docs in the same pull request** when users will notice the change:
   - the package's `README.md` (what npm shows),
   - the page on this site that covers it (sources in `website/src/content/docs/`; see the [Docs Contribution Guide](/community/docs-contribution-guide/)),
   - [`CHANGELOG.md`](https://github.com/GodwinAdu/kernova/blob/main/CHANGELOG.md), under `## [Unreleased]`. The [Changelog](/versions/changelog/) page is built from it.

4. Check it: `npm run build && npm test`.

5. Commit with [Conventional Commits](https://www.conventionalcommits.org/), `<type>(<scope>): <description>`:

   ```
   feat(core): add Cerebras model provider
   fix(framework): reconnect useAgentStream after network drop
   docs(sdk): document builtInTools configuration
   ```

   Scopes: `types`, `core`, `sdk`, `framework`, `cli`, `create-app`, `studio`, `sdks`, `docs`, `examples`, `website`. Mark a breaking change with `!` and explain it in the body.

6. Push to your fork and [open a pull request](https://github.com/GodwinAdu/kernova/compare) against `main`. Keep it to one logical change.

## Coding standards

- **TypeScript, ESM.** Relative imports end in `.js`.
- **Strict types.** No `any`; use `unknown` and narrow it.
- **Shared types live in `@kernova/types`.**
- **Document public APIs** with doc comments.
- **Helpful errors** say what went wrong and how to fix it.
- **Events for state changes:** new state transitions go through the event bus.
- **Provider-agnostic:** core features work with any model provider.

## Review

A maintainer reviews your pull request once CI passes. Answer feedback with new commits rather than force-pushes, so changes are easy to follow. Approved pull requests are squash-merged, so the title becomes the commit message. If a week passes with no response, leave a polite comment.

## Common contributions

### A model provider

Most providers are OpenAI-compatible: add an entry to `packages/core/src/models/adapter-registry.ts` with `adapter: 'openai'`, a `baseUrl`, an `apiKeyEnv`, a `defaultModel` and its `capabilities` (copy `groq`). A provider with its own API gets a `*-provider.ts` in `packages/core/src/models/`. A provider with a free tier also gets entries in `free-catalog.ts`, with its limits and the page they were checked on. Check that `kernova doctor` reports it.

### A channel adapter

Add it to `packages/core/src/channels/adapters/`, implement `SDKChannelAdapter` from `@kernova/types`, export it from `packages/core/src/index.ts`, and add tests.

### A built-in tool

Add it to `packages/core/src/built-in-tools/` and register it in that folder's `index.ts`. File and shell access must stay in the sandbox directory.

## License

By opening a pull request, you agree that your contribution is licensed under the [MIT License](https://github.com/GodwinAdu/kernova/blob/main/LICENSE). There's no separate agreement to sign.
