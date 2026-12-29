---
title: Free Models in Your Tools
description: Use Kernova's free models in Claude Code, Cursor, VS Code, the OpenAI SDK, Ollama clients and anything else that speaks an AI API, with one command.
---

`kernova free` puts Kernova's free models on your computer, behind one address that speaks the OpenAI, Anthropic, Gemini and Ollama APIs. Point a tool at it, and the tool runs on free models: Kernova picks the best one your keys allow, and moves to the next when one is busy or used up.

You don't need a Kernova project, and you don't need a key to start.

## Try it in five minutes

From nothing to Claude Code answering with a free model, using the page. You need [Node.js 22 or newer](https://nodejs.org).

**1. Start it and open its page.**

```bash
npx @kernova/cli@latest free --open
```

Your browser opens the page. Leave the terminal running: it's what answers your tools.

**2. Ask something.** Open **Try it**, type a question and press Enter:

> Explain what a webhook is in two sentences.

Under the answer you'll see which model wrote it and how long it took. With no key yet, that's a small shared model with a small daily allowance, so it can be slow. If nothing has come after a minute, don't wait: add a free key in the next step.

**3. Add a free key.** Open **Keys** and find Groq. Press **Get a key**, create one on Groq's site, paste it into the box and press **Save and test**. When it says *Groq works*, ask your question again in **Try it**: it's faster, and the model is a stronger one.

**4. Connect a tool.** Open **Tools** and press **Connect** next to Claude Code (or Codex, Continue, OpenCode, Aider or the Cline CLI). Then use the tool as you always do, in any project:

```bash
claude -p "Read the README and list three things a new contributor should know"
```

**5. Watch it work.** Open **Home**. The request is in the list, with the model that answered, its tokens and its time, and the amount saved has gone up.

**6. Go back whenever you like.** Press **Disconnect** in **Tools**, and Claude Code is on its own settings again.

### The same in the terminal

```bash
npx @kernova/cli@latest free                  # start it; leave it running

# then, in another terminal:
npx @kernova/cli@latest free connect claude   # connect
claude -p "Read the README and list three things a new contributor should know"
npx @kernova/cli@latest free status           # what's connected
npx @kernova/cli@latest free disconnect       # put it back
```

### More things to try

| To | Do this |
|---|---|
| Use Claude Code on free models once, changing nothing | `kernova free run claude` |
| Have Codex look into a bug | `kernova free run codex exec "The date in the footer is wrong. Find out why"` |
| Get the quickest answers | `kernova free --profile fast`, or pick **Fastest** in **Try it** |
| Do agentic coding | `kernova free --profile tools`, with a Groq or Gemini key |
| Compare two models | In **Try it**, pick a model, ask, then press **Clear**, pick another and ask again |
| See why an answer came from another model | **Models** shows which are paused, why, and for how long |
| Use it from your own code | Any OpenAI SDK with base URL `http://127.0.0.1:4141/v1` ([examples](#openai-sdk-javascript)) |

`kernova` on its own works after `npm i -g @kernova/cli`. Otherwise write `npx @kernova/cli@latest` in its place. (`@latest` matters: without it, `npx` runs a copy you already have, even an old one.)

## 1. Start it

```bash
npx @kernova/cli@latest free
```

Or, with the CLI installed (`npm i -g @kernova/cli`), just `kernova free`. You'll see:

```
  ◆ K E R N O V A  v1.11.2  ·  free

  ✓ free     ready in 0.2s  ·  9 free models · profile smart
  ✓ keys     Groq, Google Gemini

  ╭──────────────────────────────────────────────────────────────╮
  │  Address     http://127.0.0.1:4141                           │
  │  OpenAI      base URL http://127.0.0.1:4141/v1 · key: any    │
  │  Anthropic   base URL http://127.0.0.1:4141                  │
  │  Ollama      host http://127.0.0.1:4141                      │
  │  Gemini      base URL http://127.0.0.1:4141                  │
  ╰──────────────────────────────────────────────────────────────╯

  Claude Code: ANTHROPIC_BASE_URL=http://127.0.0.1:4141 ANTHROPIC_AUTH_TOKEN=kernova claude
  Ctrl+C to stop
```

Leave it running in its own terminal. Each request shows up as a line:

```
  14:02:11 ✓ /v1/messages             claude-cli · 200 · 2.3s
```

Check it from another terminal:

```bash
curl http://127.0.0.1:4141/health
```

### Its page

`kernova free` has a page of its own, for doing all of this with a mouse. Press **`o`** in its terminal, or start it with `kernova free --open`. Nothing extra is installed.

| Section | What it's for |
|---|---|
| **Home** | What you've saved this month, which models answer and in what order, and each request as it's answered |
| **Tools** | Connect and disconnect Claude Code, Codex, Continue, OpenCode, Aider and the Cline CLI |
| **Keys** | Get a free key, paste it, and have it tested and in use at once, with no restart |
| **Models** | Every free model in the order it's tried, its limits, how much is used, and which are paused and why |
| **Try it** | Ask something, and see which model answers and how fast |

The page can change your keys and settings, so it's well guarded:
- **It opens only from the terminal.** The address holds a code that changes at each start. Going to `http://127.0.0.1:4141` without it shows how to open the page, and nothing else.
- **Only on this computer,** also when you use `--host`. Other websites are turned away.
- **Saved keys are never shown,** only their last four characters. A key the provider refuses isn't saved.
- **What you ask isn't kept.** The request list shows the tool, the model, the tokens and the time, and is gone when `kernova free` stops.

## 2. Add free keys (recommended)

With no keys, the keyless models answer: they work, but they're weak and slow, and others may see your prompts. A free key or two makes a big difference. The easiest way is the page: press `o`, open **Keys**, and paste them. Or put them in `~/.kernova/.env` (`C:\Users\<you>\.kernova\.env` on Windows), so they work from any folder:

```bash
# ~/.kernova/.env
GROQ_API_KEY=gsk_...          # free: https://console.groq.com/keys
GEMINI_API_KEY=AIza...        # free: https://aistudio.google.com/apikey
OPENROUTER_API_KEY=sk-or-...  # free models: https://openrouter.ai/keys
```

Restart `kernova free` after adding keys to a file. `kernova models free` lists every free provider, its limits, and where to get its key. Keys are also read from the environment and from the current folder's `.env.local` and `.env`.

## 3. Connect your tools

### In one step: `kernova free connect`

Kernova can write your tools' settings for you. In another terminal:

```bash
kernova free connect
```

It lists the tools it knows and which ones it found on your computer, and asks which to connect:

```
  Use the free models in your tools (http://127.0.0.1:4141)

   1. Claude Code  found
   2. Codex        not found
   3. Continue     found
   4. OpenCode     not found
   5. Aider        found
   6. Cline CLI    not found

  Connect which? (numbers or names; Enter for 1 3 5)

  ✓ claude   Claude Code connected  ·  ~/.claude/settings.json
      Start claude as usual. Every model name it asks for is answered by the free chain.
  ✓ continue Continue connected  ·  ~/.continue/config.yaml
      Pick "Kernova free" in Continue's model menu.
  ✓ aider    Aider connected  ·  ~/.aider.conf.yml
      Start aider as usual.
```

Or name them: `kernova free connect claude continue`, or `kernova free connect --all` for every tool it found.

| Tool | What `connect` changes |
|---|---|
| `claude`: Claude Code | `ANTHROPIC_BASE_URL` and `ANTHROPIC_AUTH_TOKEN` under `env` in `~/.claude/settings.json` (or `$CLAUDE_CONFIG_DIR`) |
| `codex`: Codex | `model`, `model_provider` and a `[model_providers.kernova]` table in `~/.codex/config.toml` (or `$CODEX_HOME`) |
| `continue`: Continue (VS Code, JetBrains, `cn`) | A "Kernova free" model added to `models` in `~/.continue/config.yaml` |
| `opencode`: OpenCode | A `kernova` provider, and `kernova/free` as the default model, in `~/.config/opencode/opencode.json` |
| `aider`: Aider | `openai-api-base`, `openai-api-key` and `model: openai/free` in `~/.aider.conf.yml` |
| `cline`: Cline CLI | A `kernova` provider, selected, in `~/.cline/data/settings/providers.json` |

Only those settings change; everything else in the file stays as it was. Kernova notes what each setting was before, in `~/.kernova/free/connections.json`, and copies each file to `~/.kernova/free/backups/` before the first change.

**To undo:**

```bash
kernova free disconnect            # every connected tool
kernova free disconnect claude     # just one
```

Each setting goes back to what it was, or is removed if Kernova added it. A setting you've changed since is left alone, and `disconnect` says so.

**Is it set up?**

```bash
kernova free status
```

```
  ✓ free     running at http://127.0.0.1:4141  ·  9 free models
  ✓ claude   Claude Code: connected
  ✓ continue Continue: connected
  ◌ codex    Codex: not found
  ◌ opencode OpenCode: not found
  ✓ aider    Aider: connected
  ◌ cline    Cline CLI: not found
```

`kernova free` shows the connected tools when it starts, too.

:::note
A connected tool sends every request to `kernova free`, so it only answers while `kernova free` is running. Disconnect it to go back to your usual models.
:::

### One session, nothing changed: `kernova free run`

To try the free models without changing any settings:

```bash
kernova free run claude
kernova free run codex
kernova free run opencode
kernova free run aider
kernova free run --profile tools claude --resume   # options before the name are Kernova's, after it the tool's
```

It starts the tool pointed at the free models for that session only. If `kernova free` isn't running, it starts it for the session and stops it when the tool exits. `run` works with Claude Code, Codex, OpenCode and Aider. Continue and Cline read their settings only from files, so use `connect` for them.

### By hand

You can also set each tool up yourself.

### Claude Code

Claude Code talks to the Anthropic API, so set its base URL to the address. The token can be any text (or your `--token`, see [below](#other-machines-and-tokens)).

**macOS / Linux:**

```bash
ANTHROPIC_BASE_URL=http://127.0.0.1:4141 ANTHROPIC_AUTH_TOKEN=kernova claude
```

**Windows (PowerShell):**

```powershell
$env:ANTHROPIC_BASE_URL="http://127.0.0.1:4141"; $env:ANTHROPIC_AUTH_TOKEN="kernova"; claude
```

**Every time, without typing it:** `kernova free connect claude`, or add the two variables to Claude Code's settings file, `~/.claude/settings.json`, yourself:

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "http://127.0.0.1:4141",
    "ANTHROPIC_AUTH_TOKEN": "kernova"
  }
}
```

Claude Code asks for Claude models by name; any name Kernova doesn't know uses the free chain (`--profile`, smart by default). Agentic coding needs models that call tools well: start with `kernova free --profile tools`, and add a Groq or Gemini key.

### Codex

`kernova free connect codex`, or add this to `~/.codex/config.toml` (the first two lines above any `[table]`):

```toml
model = "free"
model_provider = "kernova"

[model_providers.kernova]
name = "Kernova free"
base_url = "http://127.0.0.1:4141/v1"
wire_api = "responses"
experimental_bearer_token = "kernova"
```

Codex warns that it has no metadata for the model `free`. That's expected: it doesn't know the name, and uses its defaults.

### Cursor

In **Settings → Models**:

1. Under **OpenAI API Key**, enter any text (for example `kernova`) and turn the key on.
2. Turn on **Override OpenAI Base URL** and enter `http://127.0.0.1:4141/v1`.
3. Add a model named `free` (or `free:fast`, `free:tools`) and select it.

:::caution
Cursor sends some requests from its own servers rather than from your computer, and those can't reach `127.0.0.1`. If chat in Cursor gets no answer, that's why: use an extension that calls the model from your computer (Continue, below), or Claude Code.

For Cursor to work every time, the models need a public address: deploy a Kernova app with your free keys, turn on its [model API](/guides/gateway/#model-api-the-apps-models-for-other-tools), and use `https://<your-app>.kernova.site/models/v1` as the base URL with the app's gateway token as the key.
:::

### VS Code with Continue

In Continue's `config.yaml`:

```yaml
models:
  - name: Kernova free
    provider: openai
    model: free
    apiBase: http://127.0.0.1:4141/v1
    apiKey: kernova
```

Other VS Code extensions with an "OpenAI-compatible" provider take the same three settings: base URL `http://127.0.0.1:4141/v1`, any API key, model `free`.

### OpenAI SDK (JavaScript)

```typescript
import OpenAI from 'openai';

const client = new OpenAI({ baseURL: 'http://127.0.0.1:4141/v1', apiKey: 'kernova' });

const answer = await client.chat.completions.create({
  model: 'free',
  messages: [{ role: 'user', content: 'Explain recursion in one paragraph.' }],
});
console.log(answer.choices[0].message.content);
console.log('answered by', answer.model);   // e.g. groq/openai/gpt-oss-120b

// Streaming works too
const stream = await client.chat.completions.create({
  model: 'free:fast',
  messages: [{ role: 'user', content: 'Write a haiku about Accra.' }],
  stream: true,
});
for await (const chunk of stream) process.stdout.write(chunk.choices[0]?.delta?.content ?? '');
```

### OpenAI SDK (Python)

```python
from openai import OpenAI

client = OpenAI(base_url="http://127.0.0.1:4141/v1", api_key="kernova")

answer = client.chat.completions.create(
    model="free",
    messages=[{"role": "user", "content": "Explain recursion in one paragraph."}],
)
print(answer.choices[0].message.content)
```

Frameworks built on the OpenAI SDK (LangChain's `ChatOpenAI`, LlamaIndex, the Vercel AI SDK's OpenAI provider) take the same base URL and key.

### Anthropic SDK

```typescript
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic({ baseURL: 'http://127.0.0.1:4141', apiKey: 'kernova' });

const message = await client.messages.create({
  model: 'free',
  max_tokens: 500,
  messages: [{ role: 'user', content: 'Give me three names for a bakery.' }],
});
console.log(message.content);
```

### Ollama clients

Anything that talks to Ollama (Open WebUI, the `ollama` libraries, editor plugins) can use Kernova as its Ollama server: set the host to `http://127.0.0.1:4141`.

```typescript
import { Ollama } from 'ollama';

const ollama = new Ollama({ host: 'http://127.0.0.1:4141' });
const reply = await ollama.chat({ model: 'free', messages: [{ role: 'user', content: 'Hello!' }] });
console.log(reply.message.content);
```

`/api/tags` lists the model names, so model pickers show `free`, `free:fast` and the rest.

### Gemini SDK

```typescript
import { GoogleGenAI } from '@google/genai';

const ai = new GoogleGenAI({ apiKey: 'kernova', httpOptions: { baseUrl: 'http://127.0.0.1:4141' } });
const result = await ai.models.generateContent({ model: 'free', contents: 'Summarise the water cycle.' });
console.log(result.text);
```

### curl

```bash
curl http://127.0.0.1:4141/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model": "free", "messages": [{"role": "user", "content": "Say hello"}]}'
```

## Model names

| Name | What answers |
|---|---|
| `free` or `free:smart` | The strongest free model with quota left |
| `free:fast` | The fastest |
| `free:tools` | Only models that call tools: coding agents, function calling |
| `free:vision` | Only models that see images |
| `groq:openai/gpt-oss-120b` | That provider's model, when you have its key |
| anything else | The `--profile` chain (smart by default) |

`GET /v1/models` lists the names your keys allow. The answer's `model` field says which model really answered.

## Options

```bash
kernova free --port 8080          # another port (or KERNOVA_FREE_PORT)
kernova free --profile fast       # the chain for names Kernova doesn't know
kernova free --profile tools      # for coding agents
```

## What it saved

Kernova counts every free request against each provider's limits, in `~/.kernova/free/kernova.db`, so it skips a model before its quota runs out. It also adds up what the month's requests would have cost on a paid model, at about $3 per million tokens:

```bash
curl http://127.0.0.1:4141/free-models
```

```json
{
  "month": "2026-12",
  "requests": 1240,
  "tokens": 2104330,
  "savedUsd": 6.31,
  "costPerMillionTokens": 3,
  "models": [
    {
      "provider": "groq",
      "model": "openai/gpt-oss-120b",
      "name": "GPT-OSS 120B (Groq)",
      "tier": "free",
      "today": { "requests": 41, "tokens": 88213 },
      "month": { "requests": 512, "tokens": 1003420 },
      "usedFraction": 0.04
    }
  ]
}
```

Ctrl+C prints the same total: `✓ free  1,240 requests, 2.1M tokens this month: about $6.31 saved`.

## Other machines and tokens

By default `kernova free` listens on `127.0.0.1`: only programs on your computer can reach it. It also refuses requests from web pages (any request with an `Origin` header), so a site you visit can't spend your quota.

To use it from another machine (a laptop using your desktop's keys, say), listen on all addresses and set a token:

```bash
kernova free --host 0.0.0.0 --token my-long-secret
```

Clients then send the token as their API key: `apiKey: 'my-long-secret'`, `ANTHROPIC_AUTH_TOKEN=my-long-secret`, or `Authorization: Bearer my-long-secret`. Without `--token`, Kernova won't start on another address. Only do this on a network you trust: the server speaks plain HTTP.

## Good to know

- **Free tiers have limits.** A day of heavy agentic coding can use up a free tier; Kernova moves between providers, and more keys means more room.
- **Free tiers may keep your prompts.** Gemini's free tier may use prompts to improve Google's products, and some OpenRouter hosts log them. Don't send private code or secrets to free models. See [Honest limits](/concepts/free-models/#honest-limits).
- **Free models are good, not the best.** For hard coding work, a paid model is still stronger; `kernova free` is for everything else, and for trying things at no cost.
- **Inside a Kernova app**, you don't need `kernova free`: set `model: 'free'`, or turn on the [model API](/guides/gateway/#model-api-the-apps-models-for-other-tools) to share the app's models with other tools.

## Troubleshooting

| You see | What to do |
|---|---|
| `Unknown command: free` | Your installed CLI is older than 1.9.0. Update it with `npm i -g @kernova/cli@latest`, or run `npx @kernova/cli@latest free` |
| `Port 4141 is in use` | Another copy is running, or another program uses the port: `kernova free --port 4142` |
| `kernova free answers tools on this computer, not web pages` | A browser page called it. Call it from code or a tool instead |
| `No free model is set up` | Add a free key to `~/.kernova/.env` and restart |
| `…can take this request (tool calls)` | None of your free models call tools: add a Groq or Gemini key |
| Slow answers with no keys | Keyless models queue for volunteers' machines. Add a free key |
| `401 Unauthorized` | You started it with `--token`: send that token as the API key |
| A connected tool gets no answer | Start `kernova free`, or `kernova free status` to check. If you started it with `--port`, connect again with the same port: `kernova free connect --port 4142` |
| `…isn't plain JSON (comments?)` | The settings file has comments, which Kernova won't rewrite. Add the settings by hand (above) |
| `Continue still uses the old config.json` | Open Continue once to move it to `config.yaml`, then connect again |
| `Open this page from your terminal` | The page needs the code of the current start: press `o` in the terminal running `kernova free`, or open the page address it shows |
| A tool should go back to normal | `kernova free disconnect <tool>` |
