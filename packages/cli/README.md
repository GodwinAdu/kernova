# @kernova/cli

[![npm version](https://img.shields.io/npm/v/@kernova/cli.svg)](https://www.npmjs.com/package/@kernova/cli)
[![npm downloads](https://img.shields.io/npm/dm/@kernova/cli.svg)](https://www.npmjs.com/package/@kernova/cli)
[![license](https://img.shields.io/npm/l/@kernova/cli.svg)](https://github.com/GodwinAdu/kernova/blob/main/LICENSE)
[![node](https://img.shields.io/node/v/@kernova/cli.svg)](https://nodejs.org)

**The `kernova` command: create, develop, build, diagnose, and deploy Kernova AI agent apps.**

**[Documentation](https://docs-app.kernova.site)** · [CLI reference](https://docs-app.kernova.site/framework/cli-reference/) · [GitHub](https://github.com/GodwinAdu/kernova)

```bash
npx create-kernova-app my-app && cd my-app
npm run dev   # → kernova dev
```

Or, with no project, run Claude Code, Codex and your other AI tools on free models:

```bash
npx @kernova/cli@latest free --open
```

---

## Installation

Projects created with [`create-kernova-app`](https://www.npmjs.com/package/create-kernova-app) already include the CLI as a dependency, so run it through `npm run <script>` or `npx kernova <command>` inside the project.

To run it anywhere without installing:

```bash
npx @kernova/cli <command>
```

To use it globally:

```bash
npm install -g @kernova/cli
kernova --help
```

Requirements: Node.js **22+**. New projects use free models, so no AI key is needed while you develop; add one (a free `GROQ_API_KEY`, or `OPENAI_API_KEY`) for better answers and for production.

## Commands at a glance

| Command | Description |
|---------|-------------|
| [`kernova create <name>`](#kernova-create) | Scaffold a full-stack project |
| [`kernova dev`](#kernova-dev) | Start frontend + agents with hot reload |
| [`kernova build`](#kernova-build) | Build for production |
| [`kernova start`](#kernova-start) | Run the production build |
| [`kernova deploy [target]`](#kernova-deploy) | Deploy to Kernova Cloud, or generate Docker/Node artifacts |
| [`kernova login` / `logout`](#kernova-login) | Manage Kernova Cloud credentials |
| [`kernova logs`, `deployments`, `rollback`, `restart`, `env`](#work-with-a-deployed-project) | Work with a project on Kernova Cloud |
| [`kernova doctor`](#kernova-doctor) | Test every configured AI provider |
| [`kernova free`](https://docs-app.kernova.site/guides/free-models-in-your-tools/) | Free models at a local address, for the tools you already use |
| [`kernova free connect`](https://docs-app.kernova.site/guides/free-models-in-your-tools/) | Set up Claude Code, Codex, Continue, OpenCode, Aider or the Cline CLI to use them (`disconnect` undoes it) |
| [`kernova connect freellmapi`](#kernova-connect-freellmapi) | Use free models from a running FreeLLMAPI |
| [`kernova serve`](#kernova-serve) | Run agents as a long-lived daemon |
| [`kernova studio`](#kernova-studio) | Open Studio, the dashboard for your running app |
| [`kernova agent <action>`](#kernova-agent) | Create, list, and inspect agents |
| [`kernova schedule <action>`](#kernova-schedule) | Manage scheduled jobs |
| [`kernova queue <action>`](#kernova-queue) | Inspect the task queue and replay dead letters |
| [`kernova triggers <action>`](#kernova-triggers) | Manage proactive triggers |
| [`kernova status`](#kernova-status) | Show runtime status |
| [`kernova init <name>`](#kernova-init) | Create an agents-only project (legacy) |

Global flags: `-h, --help` and `-v, --version`.

---

## Develop

### `kernova create`

```bash
kernova create my-app
kernova create my-app --template multi-agent
kernova create my-app --react          # Vite + React instead of Next.js
kernova create my-app --no-frontend    # agents only
kernova create my-app --no-install
```

Templates: `default`, `minimal`, `multi-agent`. Same as `npx create-kernova-app`.

### `kernova dev`

```bash
kernova dev
kernova dev --port 3001 --agent-port 4600
kernova dev --agents-only
```

Starts the Next.js frontend (port `3000`) and the agent server (port `4555`) behind one URL, with hot reload for both.

```
  ✓ Ready at http://localhost:3000

    App:     http://localhost:3000
    Chat:    http://localhost:3000/chat
    Agents:  http://localhost:3000/api/agents/*
```

| Flag | Description |
|------|-------------|
| `--port <n>` | Frontend port (default `3000`) |
| `--agent-port <n>` | Agent server port (default `4555`, or `KERNOVA_PORT`) |
| `--agents-only` | Start only the agent server |
| `--app-only` | Start only the frontend |
| `--lan` | Let phones and other devices on this network reach the agent server (for mobile apps; pair it with `auth` in `kernova.config.ts`) |
| `--free` | Also run [FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi) in Docker for this project, sharing the free-tier keys in `.env.local`, as a free-model backup for every model. Needs Docker |

### `kernova doctor`

```bash
kernova doctor
kernova doctor --verbose
kernova doctor --provider bedrock,vertex   # check only these providers
```

Finds every configured AI provider (from environment variables, `.env.local`, or `.env`) and a local Ollama server, then tests chat completion, tool calling, streaming, and embeddings against each one with the same provider classes the kernel uses, so Azure, Bedrock, and Vertex AI sign-in is checked too. `--provider` checks only the providers you name, for example Bedrock with your AWS credentials (which isn't auto-detected). Exits with code 1 when no provider works. Run this first when something isn't working.

### `kernova connect freellmapi`

```bash
kernova connect freellmapi                         # find it on this computer
kernova connect freellmapi --url http://host:3001  # a server elsewhere
kernova connect freellmapi --as default            # free models as the main model
```

Finds a running FreeLLMAPI (the desktop app, or a Docker or self-hosted server), gets its unified key (read from the desktop app itself; for a server, `--key`, `FREELLMAPI_API_KEY`, or a hidden prompt), checks it, and saves `FREELLMAPI_API_KEY`, `FREELLMAPI_BASE_URL`, and `KERNOVA_FALLBACKS=freellmapi:auto` to `.env.local`. With `--as fallback` (the default) free models answer whenever the main model fails or runs out of quota; `--as none` saves only the connection.

## Build and run

### `kernova build`

```bash
kernova build
kernova build --agents-only | --app-only
kernova build --verbose
```

Compiles agents, builds the frontend, and validates `kernova.config.ts`.

### `kernova start`

```bash
kernova start
kernova start --port 8080 --agent-port 4555
```

Runs the production build. Accepts the same `--port`, `--agent-port`, `--agents-only`, and `--app-only` flags as `dev`.

## Deploy

### `kernova login`

```bash
kernova login                       # opens the browser to create an API key
kernova login --key kn_live_xxxxx   # use an existing key (CI-friendly)
kernova logout
```

The key is checked with Kernova Cloud before it's saved to `~/.kernova/credentials.json` (readable only by you). In CI, set `KERNOVA_CLOUD_TOKEN` to a key instead; every command uses it.

### `kernova deploy`

```bash
kernova deploy                  # frontend + agents to Kernova Cloud
kernova deploy --agents-only
kernova deploy --app-only
kernova deploy --region us-east-1

kernova deploy docker           # generate Docker artifacts to self-host
kernova deploy node             # generate a Node.js production entry
```

`KERNOVA_CLOUD_URL` overrides the Kernova Cloud endpoint.

### Work with a deployed project

These act on the folder's project (the name `kernova deploy` uses), or `--project <name or id>`:

```bash
kernova whoami                      # who the key is, its scope and workspace
kernova projects                    # the workspace's projects
kernova logs -f                     # follow the app's output (Ctrl+C stops)
kernova logs --since 1h --search error
kernova deployments                 # recent deployments, ● on the live one
kernova rollback                    # back to the deployment before the live one
kernova rollback <deployment-id>
kernova restart
kernova env ls                      # names only; values are never shown
kernova env set API_URL=https://api.example.com --production
kernova env set --file .env.production
kernova env set STRIPE_SECRET_KEY < key.txt   # keeps the value out of shell history
kernova env rm OLD_FLAG
```

`env set` and `env rm` send all their changes in one request, so the app restarts once. What a key may do depends on its scope (read, deploy or full) and your role; Cloud's refusal says which is missing.

## Operate

### `kernova serve`

```bash
kernova serve
kernova serve --config ./agents/ --watch
KERNOVA_API_KEY=secret kernova serve --port 3000 --data-dir ./data
```

| Flag | Description |
|------|-------------|
| `-c, --config <path>` | Agent config file or directory (`.agent.yaml` / `.agent.json`) |
| `-w, --watch` | Hot-reload config changes |
| `-p, --port <n>` | Serve the HTTP gateway on this port (needs `KERNOVA_API_KEY`) |
| `--host <address>` | Interface the gateway binds to (default `127.0.0.1`; `0.0.0.0` in containers) |
| `-d, --data-dir <path>` | Data directory (default `$KERNOVA_DATA_DIR` or `./kernova-data`) |
| `--shutdown-timeout <ms>` | Wait for active intents on shutdown (default `30000`) |
| `--heartbeat <ms>` | Heartbeat event interval (default `60000`) |

Starts the kernel and runs the scheduler, task queue, and triggers persistently, and shuts down gracefully on `SIGINT` / `SIGTERM`.

### `kernova studio`

```bash
kernova studio                                 # finds the running app and opens http://localhost:4200
kernova studio --gateway http://localhost:3000 # an app at another address
kernova studio --gateway https://staging.example.com --token $STAGING_TOKEN
```

Studio is a dashboard for your running app: ask its agents something, read its conversations and memories, and follow its events, errors, model use and free-model savings. Run it in the app's folder while `kernova dev` runs, or press `s` in `kernova dev`. It ships inside the CLI package, so there is nothing else to install.

| Option | Description |
|--------|-------------|
| `--port <number>` | Studio's port (default `4200`, or the next free one) |
| `--gateway <url>` | The app's address, when it isn't found by itself |
| `--token <token>` | The app's key (default `KERNOVA_API_KEY`, also from `.env.local`) |
| `--no-open` | Don't open the browser |

Studio listens on this computer only and adds the app's key to requests itself, so the key never reaches the browser. Apps need `@kernova/framework` 2.7 or later.

### `kernova agent`

```bash
kernova agent create my-agent
kernova agent list
kernova agent inspect my-agent
```

### `kernova schedule`

```bash
kernova schedule list
kernova schedule enable job_abc123
kernova schedule disable job_abc123 --data-dir /var/kernova/data
```

### `kernova queue`

```bash
kernova queue status
kernova queue replay dl_abc123   # retry a dead-lettered task
```

### `kernova triggers`

```bash
kernova triggers list
kernova triggers enable my-rule-id
kernova triggers disable my-rule-id
```

`schedule`, `queue`, and `triggers` accept `--data-dir <path>` to inspect a specific runtime's data.

### `kernova status`

Shows runtime status for the current project.

### `kernova init`

```bash
kernova init my-agent
```

Creates an agents-only project with a starter `.agent.yaml`. New projects should use `kernova create`.

## Environment variables

| Variable | Purpose |
|----------|---------|
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, ... | Model provider keys |
| `KERNOVA_PORT` | Agent server port (default `4555`) |
| `KERNOVA_API_KEY` | Require a bearer token on agent requests; the token for `serve --port` and `studio` |
| `KERNOVA_DATA_DIR` | Default data directory for `serve`, `status`, `schedule`, `queue`, `triggers` |
| `KERNOVA_CLOUD_URL` | Override the Kernova Cloud endpoint |

## Typical workflow

```bash
npx create-kernova-app my-app
cd my-app
npm run dev              # edit agents/ and app/, everything hot-reloads

npx kernova doctor       # verify providers
npx kernova build
npx kernova login
npx kernova deploy
```

## Related packages

| Package | Use it for |
|---------|-----------|
| [`create-kernova-app`](https://www.npmjs.com/package/create-kernova-app) | Scaffold a new project |
| [`@kernova/framework`](https://www.npmjs.com/package/@kernova/framework) | File-based agents and React hooks |
| [`@kernova/sdk`](https://www.npmjs.com/package/@kernova/sdk) | Backend-only agent services |

## Documentation and support

- [CLI reference](https://docs-app.kernova.site/framework/cli-reference/)
- [Create a project](https://docs-app.kernova.site/framework/create-project/)
- [Deploy to Kernova Cloud](https://docs-app.kernova.site/framework/deploy/) · [Self-hosting](https://docs-app.kernova.site/framework/self-hosting/)
- [Studio](https://docs-app.kernova.site/guides/studio/) · [Daemon mode](https://docs-app.kernova.site/guides/daemon/)
- [Troubleshooting](https://docs-app.kernova.site/framework/troubleshooting/)
- [Report a bug or request a feature](https://github.com/GodwinAdu/kernova/issues)

## Contributing

Contributions are welcome. See the [contributing guide](https://github.com/GodwinAdu/kernova/blob/main/CONTRIBUTING.md).

## License

[MIT](https://github.com/GodwinAdu/kernova/blob/main/LICENSE)
