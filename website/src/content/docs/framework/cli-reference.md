---
title: CLI Reference
description: Complete reference for all kernova CLI commands.
---

The `kernova` CLI is your primary tool for developing and deploying Kernova applications.

## Installation

The CLI is included when you install `@kernova/cli`:

```bash
npm install -g @kernova/cli
```

Or use it via npx (no install needed):

```bash
npx @kernova/cli dev
```

## Commands

### `kernova create <name>`

Scaffold a new full-stack project.

```bash
kernova create my-app
kernova create my-app --template multi-agent
kernova create my-app --no-frontend
kernova create my-app --react        # Use Vite instead of Next.js
kernova create my-app --no-install   # Skip npm install
```

| Flag | Description |
|------|-------------|
| `--template, -t` | Template: `default`, `minimal`, `multi-agent` |
| `--no-frontend` | Agents only (no React/Next.js) |
| `--react` | Use Vite + React instead of Next.js |
| `--no-install` | Don't run `npm install` |

---

### `kernova dev`

Start the development server.

```bash
kernova dev
kernova dev --port 4000
kernova dev --agent-port 5000
kernova dev --agents-only
kernova dev --app-only
kernova dev --verbose
```

| Flag | Default | Description |
|------|---------|-------------|
| `--port, -p` | `3000` | Frontend port |
| `--agent-port` | `4555` | Agent backend port. When another app has 4555, `kernova dev` uses the next free one; with `--agents-only`, `--lan` or `--agent-port` it stops and says so |
| `--agents-only` | — | Only start agent backend |
| `--app-only` | — | Only start frontend |
| `--free` | — | Also run FreeLLMAPI in Docker as a free-model backup |
| `--lan` | — | Let phones and other devices on your network reach the agents (mobile apps) |
| `--verbose` | — | Show every line the agent server and Next.js print, startup included |

In full-stack mode, this starts both the Next.js frontend and the agent backend behind a single URL. Once both answer, it shows one line for each, a box with the links, and then their logs:

```
  ◆ K E R N O V A  v1.12.0  ·  dev

  ✓ agents   ready in 2.6s  ·  1 agent · 1 tool · sqlite memory · skill clear-writing
  ✓ app      ready in 1.5s  ·  Next.js 16.5.3 · Turbopack
  ▲ models   no AI keys: keyless free models (weak, not private)  ·  a free key: kernova models free
  ✓ free     1,240 requests, 2.1M tokens this month: about $6.30 saved

  ╭────────────────────────────────────────────────────────╮
  │  App       http://localhost:3000                       │
  │  Chat      http://localhost:3000/chat                  │
  │  Network   http://192.168.1.10:3000                    │
  │  Agents    http://localhost:3000/api/agents/assistant  │
  │  Health    http://127.0.0.1:4555/health                │
  ╰────────────────────────────────────────────────────────╯
  press o open in browser  ·  s studio  ·  r restart agents  ·  f free models  ·  c clear  ·  q quit

  22:42:30 app    │ ○ Compiling /chat ...
  22:42:41 app    │ GET /chat 200 in 1000ms
  22:43:04 agents │ [conversation] Saving user message to thread: thread_1798…
```

- **The startup details are summed up, not repeated.** The agent server's route list and counts, and Next.js's own address lines, are read into the status lines and the box. `--verbose` shows them as they come.
- **When you save an agent file**, the agents restart on their own and say so: `◌ agents reloading (agents/assistant.agent.ts changed)`, then `✓ agents reloaded in 2.2s`.
- **If the agent server doesn't start**, you see everything it printed, then `✗ agents could not start`.
- **What the free models saved:** the `free` line shows this month's free requests and tokens, and what they would have cost on a paid model (about $3 per million tokens). It appears once the app has used free models; `f` shows it again at any time.
- **Keys** (in a terminal): `o` opens the app in your browser, `s` opens [Studio](/guides/studio), `r` restarts the agents, `f` shows what the free models saved this month, `c` clears the screen and shows the links again, and `q` or Ctrl+C stops both servers.
- **Colour** turns off when the output isn't a terminal or `NO_COLOR` is set. `FORCE_COLOR=1` turns it on.

### `kernova build`

Build the project for production.

```bash
kernova build
kernova build --agents-only
kernova build --app-only
kernova build --verbose
```

| Flag | Description |
|------|-------------|
| `--agents-only` | Only compile agents |
| `--app-only` | Only build frontend |
| `--verbose, -v` | Show full build output |

This:
1. Validates `kernova.config.ts`
2. Compiles agents (TypeScript → JavaScript)
3. Builds frontend (`next build`)
4. Generates build manifest

---

### `kernova start`

Start the production server (must run `kernova build` first).

```bash
kernova start
kernova start --port 8080
kernova start --agents-only
```

| Flag | Default | Description |
|------|---------|-------------|
| `--port` | `3000` | Frontend port |
| `--agent-port` | `4555` | Agent backend port |
| `--agents-only` | — | Only start agent backend |

---

### `kernova deploy`

Deploy to Kernova Cloud or generate deploy artifacts.

```bash
kernova deploy                    # Deploy to Kernova Cloud
kernova deploy --agents-only      # Deploy only agents
kernova deploy --app-only         # Deploy only frontend
kernova deploy docker             # Generate Dockerfile
kernova deploy node               # Generate Node.js entry
```

| Flag | Description |
|------|-------------|
| `--agents-only` | Deploy only the agent backend |
| `--app-only` | Deploy only the frontend |
| `docker` | Generate Dockerfile for self-hosting |
| `node` | Generate Node.js production entry |

---

### `kernova login`

Authenticate with Kernova Cloud.

```bash
kernova login                        # Opens browser for key creation
kernova login --key kn_live_xxxxx    # Use existing key
```

The key is checked with Kernova Cloud before it's saved, to `~/.kernova/credentials.json` (readable only by you). A key that's wrong, deleted or expired is refused. In CI, set `KERNOVA_CLOUD_TOKEN` to a key instead; every command uses it.

---

### `kernova logout`

Remove saved Kernova Cloud credentials.

```bash
kernova logout
```

---

### Kernova Cloud: `whoami`, `projects`, `logs`, `deployments`, `rollback`, `restart`, `env`

Work with a project deployed on Kernova Cloud, with the key from `kernova login`.

```bash
kernova whoami                          # who the key is, its scope and workspace
kernova projects                        # the workspace's projects
kernova logs                            # the app's newest 200 lines
kernova logs -f                         # keep printing new lines (Ctrl+C stops)
kernova logs --since 1h --search error  # a time range (30m, 2h, 7d, or a date) and a search
kernova deployments                     # recent deployments, ● on the live one
kernova rollback                        # back to the deployment before the live one
kernova rollback <deployment-id>        # or to that one
kernova restart                         # restart the app in place
kernova env ls                          # variable names; values are never shown
kernova env set API_URL=https://api.example.com --production
kernova env set --file .env.production
kernova env set STRIPE_SECRET_KEY < key.txt   # the value from stdin, out of shell history
kernova env rm OLD_FLAG
```

They act on the folder's project (the name `kernova deploy` uses), or `--project <name or id>` (`-p`). `env set` and `env rm` send all their changes in one request, so the running app restarts once.

What a key may do depends on its scope, chosen when it's made: **Read only** for `whoami`, `projects`, `logs`, `deployments` and `env ls`; **Deploy** also for `deploy`, `rollback` and `restart`; **Full access** also for `env set` and `env rm`. Your role in the workspace applies too, and Kernova Cloud's refusal says which is missing.

---

### `kernova init`

Create a legacy project (agents-only, no frontend). Use `kernova create` for full-stack projects.

```bash
kernova init my-agent-app
```

---

### `kernova serve`

Start the agent runtime with the Gateway API (legacy mode).

```bash
kernova serve
kernova serve --port 4200
```

---

### `kernova studio`

Open [Studio](/guides/studio), the dashboard for your running app: ask its agents something, read its conversations and memories, and follow its events, errors and model use.

```bash
kernova studio                # in the app's folder, while kernova dev runs
kernova studio --port 5000
kernova studio --no-open      # don't open the browser
```

It finds the app by itself. For an app elsewhere: `--gateway <url> --token <its KERNOVA_API_KEY>`.

---

### `kernova agent`

Manage agent definitions.

```bash
kernova agent create my-agent    # Create a new agent file
kernova agent list               # List registered agents
kernova agent inspect my-agent   # Show agent details
```

---

### `kernova skill`

Create and check [Agent Skills](/framework/skills) (`SKILL.md` folders).

```bash
kernova skill new brand-voice --description "..."  # Create skills/brand-voice/SKILL.md
kernova skill new pdf --dir agents/skills          # In another folder (default: skills)
kernova skill list [folder]                        # Skills and their descriptions
kernova skill validate [folder]                    # Check against the standard; exit code 1 on errors
```

Install skills someone else wrote with `add`. It takes a folder, a git URL (with `#path` for a folder inside the repository) or a GitHub folder link:

```bash
kernova skill add https://github.com/anthropics/skills/tree/main/skills/pdf
kernova skill add https://github.com/acme/skills.git#skills/brand-voice
kernova skill add ../shared/skills --only brand-voice,release-notes
```

Before installing, it shows each skill's whole `SKILL.md`, every file with its size, which files are scripts, and every web address the skill mentions, then asks for a yes. `--yes` skips the question (required when there's no terminal to ask in). An installed skill is never replaced without `--force`. Links aren't copied.

`validate` takes a skills folder or a single skill's folder. Errors (no frontmatter, a missing or invalid name or description) fail it. Warnings don't: a placeholder description, a name that differs from its folder, a `SKILL.md` over 500 lines, or a file the instructions mention that isn't in the folder.

---

### `kernova status`

Show the runtime status.

```bash
kernova status
```

Shows: instance ID, environment, registered agents, providers, memory status.
