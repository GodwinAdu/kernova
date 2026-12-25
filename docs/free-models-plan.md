# Free models in Kernova: plan

Today a Kernova app can use free models only through a separate FreeLLMAPI server (`provider: 'freellmapi'`), which has to run somewhere the app can reach. Aura ran that way on 8 December: about 20 seconds a turn, and the deployed Aura couldn't use the FreeLLMAPI app on a PC.

This plan builds what FreeLLMAPI does into `@kernova/core`, so any Kernova app routes across free tiers itself, and adds a model on Kernova Cloud that works with no keys at all.

FreeLLMAPI ([github.com/tashfeenahmed/freellmapi](https://github.com/tashfeenahmed/freellmapi)) is MIT-licensed. Code ported from it keeps its copyright notice in `THIRD_PARTY_NOTICES.md`. Its live model catalog is the author's paid product: Kernova keeps its own list instead (part F7).

Two choices were made before this plan, on 25 December 2026:

- **Customers with no keys** get a default model **Kernova pays for**, with a monthly allowance per plan (part F6). Kernova's own free-tier keys are not shared with customers: the shared limits are tiny (OpenRouter's free models allow 50 requests a day per account), provider terms point against it, and Gemini's free tier uses prompts to improve Google's products.
- **Providers:** all of FreeLLMAPI's, including the unofficial gateways (part F5, decision 2).

## What exists, checked on 25 December

| | FreeLLMAPI | Kernova `main` (5be577e) |
|---|---|---|
| Providers | 116 adapters (its site says 87 providers), including search, speech, image and classifier services | 27 in `models/adapter-registry.ts`, including Gemini, Groq, Cerebras, SambaNova, Mistral, Cohere, OpenRouter, Z.ai, Hugging Face, NVIDIA, Ollama, and FreeLLMAPI itself |
| Free model list | Model rows with free limits (requests and tokens per minute and per day), context size, quality and speed ranks; about 20 platforms in the repo, the rest only in its paid feed | None: each provider has one default model |
| Picking a model | `auto`: the best model with a key that is under all its limits | A fixed chain set by the developer (`fallbacks`, `KERNOVA_FALLBACKS`) |
| Limits | Counted per provider, model and key before sending; ceilings learned from `x-ratelimit-*` headers | None before sending; reacts to errors |
| Failures | Classified, with cooldowns, early recovery by probing, a degraded mode | Classified with pauses (`models/failover.ts`, modeled on FreeLLMAPI's); no probing |
| Several keys per provider | Yes, rotated | One key per provider |
| Same conversation, same model | Sticky for 30 minutes | No |
| Tool calls written as text | Turned into real tool calls | No |
| Response cache | Exact-match, opt-in | No |
| Several models, one answer | "Fusion": a panel answers, a judge merges | No |

## Parts

### F1. The free model list and `model: 'free'`

- **List:** `models/free-catalog.ts` lists each free model:
  - provider and model ID;
  - its free limits (requests and tokens per minute and per day) and when each resets (UTC midnight, Pacific midnight for Gemini, rolling 24 hours);
  - context size;
  - what it supports: tools, images, JSON output;
  - a quality and a speed rank;
  - the date its limits were checked, and the provider page they were checked on.
- **Checked, not copied:** each limit is checked against the provider's own documentation, not taken from FreeLLMAPI's rows.
- **Choosing a model:** `model: 'free'` (and `KERNOVA_MODEL=free`) builds a chain at start from the providers whose keys are set (`GROQ_API_KEY`, `GEMINI_API_KEY`, ...), best first.
  - **Profiles:** `free:fast`, `free:smart` and `free:tools` sort the same list differently.
  - **Fit:** a request with tools only goes to models that support tools; one with images only to vision models; a long prompt only to models whose context fits it.
- **Several keys:** `GROQ_API_KEYS=key1,key2` (comma-separated) gives a provider several keys, used in turn.
- **New providers with official free tiers** join the adapter registry in this part: GitHub Models, Cloudflare Workers AI, OVHcloud AI Endpoints, OpenCode Zen, Kilo, LLM7, MiniMax, and Pollinations (no key; for development, decision 5).
- **Proof:**
  - a test app with only `GROQ_API_KEY` and `CEREBRAS_API_KEY` set answers with `model: 'free'`;
  - a request with tools never goes to a model marked without tools;
  - `kernova models free` prints the chain the app would use.

### F2. Counting usage before sending

- **Counted:** each request and its tokens, per provider, model and key, in sliding windows (per minute and per day), stored in the kernel's database (`<dataDir>/kernova.db`, the store R1 adds). An ephemeral kernel counts in memory.
- **Learned:** a provider's own ceilings from its `x-ratelimit-*` headers, which replace the list's numbers when they differ.
- **Skipped before sending:** a model that would go over a limit, rather than sent and failed.
- **Proof:**
  - with a model limited to 2 requests a minute, the third request in a minute goes to the next model without a call to the first;
  - counts survive a restart.

### F3. Choosing well and recovering

- **Score:** each model gets a score from reliability (learned from its results, so a model that fails a few times is tried again later rather than dropped for good), speed and quality. Two guards lower a model's score as it nears its daily limit or while it is returning rate-limit errors. Ported from FreeLLMAPI's `scoring.ts`.
- **Sticky threads:** a conversation (`threadId`) stays on the model that last answered it for 30 minutes, unless that model is paused.
- **Early recovery:** a model paused by a short rate limit is probed with a cheap call and brought back when it answers.
- **Degraded mode:** when most providers are failing at once, exploration stops and routing uses only the ones still answering.
- **Proof:** tests of the score (a model at 95% of its daily limit drops below a weaker one with room); a thread keeps its model across five turns.

### F4. Making free models behave

- **Tool-call rescue:** a tool call the model wrote as text (JSON in the answer, `<tool_call>` tags) is turned into a real tool call. Ported from FreeLLMAPI's handling, with a test for each format it handles.
- **Fixes per provider:** reasoning formats, unsupported options dropped, the models that need a nudge to call tools.
- **Exact-match cache**, opt-in (`models.cache: true`): an identical request with a low temperature is answered from memory without spending quota.
- **Proof:** the rescue tests; Aura's agent loop runs on `model: 'free'` with only free keys (the 8 December test, without FreeLLMAPI).

### F5. The rest of FreeLLMAPI's providers

- **Ported in batches** from FreeLLMAPI's adapters, each with Kernova's own checked list of its models (F1's rules).
- **Unofficial gateways** (Puter, api.airforce and others that resell or reverse-engineer other services) are included, but each is **off until the app names it** (`free: { allow: ['puter'] }`), and the docs mark them unofficial (decision 2). They are never used for Kernova's paid default (F6).
- **Beyond chat:** embeddings (the router's existing `embed()`), then speech, transcription and images, which are new to core, through the same counting and failover.
- Search and classifier services are tools, not models: they become built-in tools (`web-search` providers) rather than routes.
- **Proof:** per batch, a recorded-response test per adapter, and the list's limits with their check dates.

### F6. A default model on Kernova Cloud, no keys needed

- **Gateway:** Kernova Cloud runs a Kernova AI gateway on the control plane. It is core's router (F1-F4) with Kernova's **paid** keys for a few low-cost models (decision 3).
- **Keys stay out of containers:** Kernova's provider keys never enter a customer's container. Each app gets `KERNOVA_AI_URL` and its own token, and core uses them when the app sets no model and no keys. Locally, the same app with no keys says how to add one.
- **Allowance:** each plan includes a monthly allowance, counted per app, shown on the usage page like the other meters, and stopped (or charged, decision 3) when used up.
- **Customers' own keys:** free or paid keys added in the dashboard are set as environment variables, and F1-F4 route across them. They are used before the gateway.
- **Proof:** an app deployed with no AI keys answers; its usage shows on the dashboard; a request over the allowance gets a clear error naming the plan.

### F7. Kernova's own model list updates

- **Hosted list:** Kernova Cloud serves the free model list as a signed file, checked against a public key built into core (Ed25519, as FreeLLMAPI does). Core fetches it twice a day; a bad signature or a failed fetch keeps the list it has.
- **Kept fresh:** a nightly job on Kernova Cloud probes each listed model with Kernova's keys, and marks models that stopped answering or whose limits changed for a person to confirm.
- **Free for everyone**, unlike FreeLLMAPI's paid feed (decision 6).
- **Proof:** a tampered file is refused; a new model in the hosted list is used without a release.

### F8. Extras, later

- **Fusion:** several models answer and a judge model merges them. Useful only where quality matters more than speed and quota.
- **Other API shapes on the gateway:** Anthropic `/v1/messages`, Gemini `/v1beta`, Ollama. They let tools like Claude Code use a Kernova app's free models.

## Order

1. **F1, F2 and F4's tool-call rescue.** That is enough for Aura to drop FreeLLMAPI.
2. **F3.**
3. **F6**, in `kernova-host` and `kernova-cloud` as well as here.
4. **F7.**
5. **F5**, in batches, and F4's cache.
6. **F8**, if wanted.

Each part is a PR in `kernova`, released as a minor version of the packages it touches. F6 also needs PRs in `kernova-host` and `kernova-cloud`. F2 uses the kernel database added by R1 (#15): F2 comes after R1 is merged.

## Decisions

All eight were approved on 25 December 2026, each as recommended. Decision 3's allowance per plan is still to be set by the owner before F6 is built.

1. **Naming:** `model: 'free'`, with the profiles `free:fast`, `free:smart` and `free:tools`. *Recommended.*
2. **Unofficial gateways:** included (decided 25 December), and *recommended*:
   - each off until the app names it;
   - marked unofficial in the docs;
   - never used for Kernova's paid default.

   They see every prompt sent to them, and can change or disappear without notice.
3. **The paid default on Kernova Cloud:**
   - which models (*recommended:* the lowest-cost paid tiers of Gemini Flash-Lite, Groq and Cerebras, checked for price when F6 is built);
   - the allowance per plan, as tokens per month (*the owner's numbers*);
   - and what happens past it (*recommended:* stop, with a message to add keys or upgrade, rather than charge).
4. **Kernova's paid keys stay on the control plane,** behind the gateway, never in a customer's container. *Recommended.*
5. **Pollinations** (no key) is used only when `NODE_ENV` is not `production`, unless the app allows it by name. One source says its anonymous tier is for non-commercial use. *Recommended.*
6. **The hosted model list is free for everyone,** signed. *Recommended.*
7. **Several keys per provider** are allowed. The docs say they must be the developer's own keys for one account (an organization's keys, for example), not extra accounts made to get around free limits. *Recommended.*
8. **Privacy warning:** the docs and `kernova models free` say that free tiers can use prompts for training (Google's terms say so for Gemini's free tier), and production apps print a one-line notice at start when `model: 'free'` uses such a tier. *Recommended.*

## Risks

- **The list goes stale.** Free tiers change weekly. FreeLLMAPI's author funds daily testing with the paid feed. Kernova's answer is F7's nightly probe, but limits still need a person now and then. Without it, apps quietly get worse models.
- **Unofficial gateways** can break, change terms or log prompts. Hence off by default.
- **Cost of the paid default** grows with free customers. The allowance and the per-app count bound it. The usage page shows it before it matters.
- **Free models are weaker and slower.** `model: 'free'` is for prototypes, personal agents and low-traffic apps. The docs say so, with the paid default and customers' own keys as the way up.
