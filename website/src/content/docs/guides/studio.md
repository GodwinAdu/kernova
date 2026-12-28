---
title: Kernova Studio
description: A dashboard for your running app. Ask its agents something, read its conversations and memories, and follow its events, errors and model use.
---

Studio is a dashboard for the app running on your computer. It shows what people asked and what your agents answered, what the agents remember, every event and error, and which models were used and what they cost. It comes with the CLI, so there is nothing to install.

## Open it

Start your app, then open Studio in the same folder:

```bash
kernova dev        # terminal 1
kernova studio     # terminal 2
```

```
  ◆ K E R N O V A  ·  studio

  ✓ studio   ready
  ✓ app      connected to my-app

  ╭──────────────────────────────────╮
  │  Studio   http://localhost:4200  │
  │  App      http://127.0.0.1:4555  │
  ╰──────────────────────────────────╯
```

Or press `s` in `kernova dev`, which needs no second terminal.

Studio finds the app by itself. You can also open it first: it connects as soon as the app runs, and again after a restart.

:::note
Your app needs `@kernova/core` and `@kernova/framework` 2.7 or later. For an older app, Studio says so and shows the command that updates it.
:::

## Try it

1. Open **Agents**, choose an agent, and type a question. The answer appears below it.
2. Open **Events**. The question is there with the model that answered, how long it took, and any tools it used. Click a line for its details.
3. Chat with your app at `http://localhost:3000/chat`, then open **Conversations** to read what was said.

## The pages

| Page | What it shows |
|---|---|
| **Dashboard** | The last 24 hours at a glance, the latest events, installed versions, and a box to ask an agent something |
| **Agents** | Each agent's model, tools, and how many requests it answered or failed in the last 24 hours |
| **Conversations** | What people asked and what the agents answered, message by message |
| **Memory** | What the agents remember, and whose memory it is. Search it, or see the latest first |
| **Events** | Everything that happens, live: requests, model calls, tools, errors. Filter by kind and level |
| **Logs** | The same activity as plain lines |
| **Monitoring** | Calls, failures, tokens in and out, answer times and estimated cost over the last 24 hours, for each model |
| **Free Models** | What the [free models](/concepts/free-models/) answered this month, what that saved, and how much of each limit is used |
| **Tools** | The tools your agents can use, built in or your own, by the name you put in `tools` |
| **Workflows** | The workflows defined in your code, when there are any |
| **Permissions** | Identities and API keys, for apps that use the [kernel's identity](/guides/identity-security/) directly |

The sidebar lists only the pages your app has something for.

The 24-hour figures come from the app's stored events, so they include the time before a restart. Costs are rough estimates (free models count as $0); your provider's bill is the exact figure.

## Apps elsewhere

Give Studio the address and the app's `KERNOVA_API_KEY`:

```bash
kernova studio --gateway https://staging.example.com --token "$STAGING_API_KEY"
```

The address is the agent server's, or the gateway's for an app that uses the kernel directly:

```bash
export KERNOVA_API_KEY=pick-a-long-random-token
kernova serve --config ./agents --port 3000                      # terminal 1
kernova studio --gateway http://localhost:3000                   # terminal 2
```

In your own code, `await kernel.gateway.start({ port: 3000, auth: { tokens: [token] } })` starts the same gateway.

## Options

| Option | Default | |
|---|---|---|
| `-p, --port <number>` | `4200`, or the next free port | Studio's port |
| `-g, --gateway <url>` | found on this computer | The app's address |
| `-t, --token <token>` | `KERNOVA_API_KEY`, also from `.env.local` | The app's key |
| `--no-open` | | Don't open the browser |

Studio looks for the app where `kernova dev` last ran it in this folder, then at `KERNOVA_PORT`, `4555` and `3000`.

## When it doesn't connect

| Studio says | What to do |
|---|---|
| **Start your app** | Run `kernova dev` in the app's folder. If it runs on another port or machine, use `--gateway` |
| **Update** your app | Run the command shown, then start the app again |
| Your app **needs its key** | Run Studio in the app's folder, so it reads the same `.env.local`, or pass `--token`. An app that uses [`auth`](/framework/authentication/) needs a `KERNOVA_API_KEY` in `.env.local` for Studio |
| **Studio was stopped** | Run `kernova studio` again |
| `Port 4200 is in use` | Only shown when you asked for that port: choose another with `--port` |

## Who can see it

Studio shows what your users wrote, so it's closed by default:

- It listens on your computer only.
- The app's key stays in Studio's own process and never reaches the browser.
- Other websites you visit can't call Studio or read the app through it.
- An app with no `KERNOVA_API_KEY` answers Studio only while developing, from the same computer. In production, or from elsewhere, the key is required.

## Read the same data yourself

An app answers these requests with its `KERNOVA_API_KEY` as a bearer token (while developing, without one from the same computer):

| Request | Answer |
|---|---|
| `GET /v1/studio` | The app's name, versions, and the pages it can fill |
| `GET /v1/agents` | The agents |
| `GET /v1/conversations`, `/v1/conversations/:id` | Conversations, and one's messages (framework apps) |
| `GET /v1/events?category=&severity=&limit=` | Events, latest first |
| `GET /v1/logs?level=&limit=` | Events as log lines |
| `POST /v1/memory/search` | Memories containing `query` (the latest ones when it's empty); `layer` and `owner` narrow it |
| `GET /v1/metrics` | Model use over the last 24 hours |
| `GET /v1/free-models` | The free models' use and savings |
| `GET /v1/plugins`, `/v1/workflows` | Tools and workflows |

```bash
curl http://127.0.0.1:4555/v1/metrics
```

## Customizing Studio

Studio is a Next.js app in the [Kernova repository](https://github.com/GodwinAdu/kernova/tree/main/packages/studio). In development mode the browser calls a gateway directly, so the gateway must allow Studio's origin:

```typescript
const kernel = new KernovaKernel({
  environment: 'development',
  gateway: { port: 3000, auth: { allowAnonymous: true }, cors: ['http://localhost:4200'] },
});
await kernel.start();
await kernel.gateway.start();
```

```bash
cd packages/studio
NEXT_PUBLIC_KERNOVA_URL=http://localhost:3000 npm run dev
```

`allowAnonymous` is for your own computer only.
