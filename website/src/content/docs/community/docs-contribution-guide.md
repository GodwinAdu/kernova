---
title: Docs Contribution Guide
description: How these docs are organized, how to preview a change, and how to write pages that fit.
---

These docs are open source, like the rest of Kernova. Small fixes take a minute: click **Edit page** at the bottom of any page, change it on GitHub, and open a pull request. For anything larger, work locally as below.

## Preview your change

The site is built with [Astro Starlight](https://starlight.astro.build) and lives in `website/`. It needs Node.js 22.23.4 or newer.

```bash npm-only
cd website
npm install
npm run dev
```

Open the address it prints (usually `http://localhost:4321`). Pages reload as you save. Before opening a pull request, check that the whole site builds and the docs' own tests pass:

```bash npm-only
npm run build
npm test
```

## Where things are

| Path | What it holds |
|---|---|
| `website/src/content/docs/` | The pages, one Markdown (`.md`) or MDX (`.mdx`) file each. The path is the URL: `guides/providers.md` is `/guides/providers/` |
| `website/astro.config.mjs` | The sidebar, and site settings |
| `website/src/components/` | Components that replace parts of Starlight (the header menus) |
| `website/src/plugins/package-managers.mjs` | Turns npm commands into pnpm, Yarn and Bun versions |
| `website/src/versions.mjs` | The version menu's older versions |
| `CHANGELOG.md` (repository root) | The source of the [Changelog](/versions/changelog/) page, which is generated |

A new page must also be added to the sidebar in `astro.config.mjs`, unless its folder is listed there with `autogenerate`.

## Page metadata

Every page starts with frontmatter:

```text
---
title: Model Providers
description: Configure any of the supported model providers, including free ones.
---
```

- `title` (required) is the page's heading and the browser tab's title. Don't repeat it as a `#` heading.
- `description` (required) is the summary search engines and link previews show. One sentence.
- Optional: `sidebar: { label: 'Short name', badge: 'New' }`, `tableOfContents: false`, and anything else [Starlight's frontmatter](https://starlight.astro.build/reference/frontmatter/) supports.

## Commands for every package manager

Write install and run commands **for npm**, in a `bash` code block. The site gives every such block pnpm, Yarn and Bun versions, and shows the one the reader picked in the header menu or the tabs above the block. For example:

````text
```bash
npm install @kernova/sdk
npx create-kernova-app my-app
npm run dev
```
````

becomes `pnpm add @kernova/sdk`, `pnpm create kernova-app my-app` and `pnpm run dev` for pnpm, and likewise for Yarn and Bun.

- **What's translated:** `npm install` (with `-D`, `-g` and `-E`), `npm uninstall`, `npm run`, `npm test`, `npm start`, `npm ci`, `npm create`, `npm init`, `npm exec`, and `npx`.
- **Left as written:** blocks with any other npm command (`npm publish`, `npm config`), with an npm flag that has no clear equivalent (`--workspace`, `--legacy-peer-deps`), or that already name another package manager.
- **`npx` of a tool your project installs** (`tsc`, `kernova`, `expo`, `vitest`) runs it from the project: `pnpm exec`, `yarn <tool>`, `bunx`. Any other `npx` fetches the tool: `pnpm dlx`, `yarn dlx`, `bunx`. To add a tool to the first group, add it to `LOCAL_BINS` in the plugin.
- **npm only:** add `npm-only` after the language when a block must stay npm, such as commands run inside this repository (an npm workspace):

  ````text
  ```bash npm-only
  npm run build --workspace=@kernova/core
  ```
  ````

## Code blocks

- Give each block a language: `ts`, `tsx`, `bash`, `json`, `env` files as `bash`.
- Name the file when it helps: ` ```ts title="kernova.config.ts" `.
- Highlight lines with `{3-5}` after the language, and mark changes with `ins={4}` and `del={3}`. See [Expressive Code](https://expressive-code.com/key-features/text-markers/).
- Examples must run as written. Use real package names, real options and real defaults, and check them against the code.

## Notes and callouts

Use Starlight's asides for things the reader mustn't miss:

```text
:::note
Keyless free models are off in production.
:::

:::caution
This deletes the data directory.
:::
```

Types: `note`, `tip`, `caution` and `danger`. Use them sparingly: one per section at most.

## New features and releases

Kernova's rule is that docs ship with the code: **a pull request that changes what users can do updates the docs in the same pull request.**

- **A new feature:** add it to the page that covers its area, or a new page for a new area, with a working example. Add new environment variables to [Environment Variables](/framework/environment-variables/) and new CLI commands to the [CLI Reference](/framework/cli-reference/).
- **A changed behavior:** update every page that describes the old one. Search the docs for the option's name.
- **A removed or renamed API:** say what to use instead, on the page and in the [Upgrading](/versions/upgrading/) guide.
- **Every user-facing change:** an entry in `CHANGELOG.md` under `## [Unreleased]`. The [Changelog](/versions/changelog/) page updates itself from it.
- **A minor or major release:** a "What's new" page under `versions/` that tells the release's story, the previous version added to `OLDER_DOCS` in `website/src/versions.mjs`, and the upgrade steps in [Upgrading](/versions/upgrading/).

## Style guide

- **Lead with what the reader can do.** Start a page with what it's for, then the shortest working example, then the details.
- **Address the reader as "you"**, and use active verbs: "Set `KERNOVA_MODEL`", not "`KERNOVA_MODEL` can be set".
- **Short sentences, plain words.** "Use", not "utilize". One idea per sentence.
- **Be exact.** Name the option, the default and the unit: "120 seconds by default", not "a while".
- **No marketing.** Avoid "simply", "just", "easy", "powerful" and "seamless".
- **Short headings.** They become the page's table of contents and its links.
- **Link instead of repeating.** If another page explains it, link to it.
