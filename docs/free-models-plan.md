# Free models in Kernova: plan

Today a Kernova app can use free models only through a separate FreeLLMAPI server (`provider: 'freellmapi'`), which has to run somewhere the app can reach. Aura ran that way on 8 December: about 20 seconds a turn, and the deployed Aura couldn't use the FreeLLMAPI app on a PC.

This plan builds what FreeLLMAPI does into `@kernova/core`, so any Kernova app routes across free tiers itself, and lets apps on Kernova Cloud answer with no keys at all. Kernova pays nothing for models: customers use providers that need no key, or their own free or paid keys.

FreeLLMAPI ([github.com/tashfeenahmed/freellmapi](https://github.com/tashfeenahmed/freellmapi)) is MIT-licensed. Code ported from it keeps its copyright notice in `THIRD_PARTY_NOTICES.md`. Its live model catalog is the author's paid product: Kernova keeps its own list instead (part F7).

Two choices were made before this plan, on 25 December 2026:

- **Kernova pays nothing for models.** Apps with no keys use the providers that need none; free and paid models use the customer's own keys (part F6). Kernova's own free-tier keys are not shared with customers: the shared limits are tiny (OpenRouter's free models allow 50 requests a day per account), provider terms point against it, and Gemini's free tier uses prompts to improve Google's products. (A Kernova-paid default was chosen first, then dropped the same day to keep model costs at zero.)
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
- **Built (PR `feat/free-models-f1`), and what checking found on 2026-12-25:**
  - **GitHub Models** closed on 30 July 2026, so it is left out.
  - **Mistral's** free mode no longer covers the API (requests fail with 402), so it is out of the free list.
  - **Cerebras** now gives a 30-day $5 trial rather than a lasting free tier, and so does **Cohere** (a trial key of 1,000 calls a month). Both are marked `trial` and come after lasting free tiers.
  - **Gemini** shows its free limits only inside AI Studio, so its entry is marked `limitsChecked: false`.
  - **Cloudflare Workers AI** was added. It reads its own `CLOUDFLARE_AI_API_TOKEN`, because `CLOUDFLARE_API_TOKEN` is often set for deploys and shouldn't turn models on.
  - **Waiting for confirmation:**
    - OVHcloud's base URL couldn't be confirmed, and its keys need a payment method.
    - LLM7's site gives no limits or terms.
    - OpenCode Zen, Kilo, MiniMax and Pollinations still need their terms checked.
    - These move to F5. Pollinations and other keyless providers also go with F6's apps that have no keys.
  - OpenRouter's pages don't say which free models call tools, so they are marked without tools until that is checked.

### F2. Counting usage before sending

- **Counted:** each request and its tokens, per provider, model and key, in sliding windows (per minute and per day), stored in the kernel's database (`<dataDir>/kernova.db`, the store R1 adds). An ephemeral kernel counts in memory.
- **Learned:** a provider's own ceilings from its `x-ratelimit-*` headers, which replace the list's numbers when they differ.
- **Skipped before sending:** a model that would go over a limit, rather than sent and failed.
- **Proof:**
  - with a model limited to 2 requests a minute, the third request in a minute goes to the next model without a call to the first;
  - counts survive a restart.
- **Built (PR `feat/free-models-f2`), and how it differs:**
  - **Windows:** counts use fixed minute, day and month windows that end when the provider's allowance starts again (UTC midnight, Pacific midnight for Gemini), rather than sliding ones.
  - **Keys:** counts are per model, or per provider where its limits are shared. A pool of keys gets each key's allowance, rather than a count per key.
  - **Headers:** when a provider's headers say nothing is left, the model is skipped until the reset they give. Otherwise the list's numbers stay, so one unusual header can't raise a limit.

### F3. Choosing well and recovering

- **Score:** each model gets a score from reliability (learned from its results, so a model that fails a few times is tried again later rather than dropped for good), speed and quality. Two guards lower a model's score as it nears its daily limit or while it is returning rate-limit errors. Ported from FreeLLMAPI's `scoring.ts`.
- **Sticky threads:** a conversation (`threadId`) stays on the model that last answered it for 30 minutes, unless that model is paused.
- **Early recovery:** a model paused by a short rate limit is probed with a cheap call and brought back when it answers.
- **Degraded mode:** when most providers are failing at once, exploration stops and routing uses only the ones still answering.
- **Proof:** tests of the score (a model at 95% of its daily limit drops below a weaker one with room); a thread keeps its model across five turns.
- **Built (PR `feat/free-models-f3`), and how it differs:**
  - **Prior:** a new model starts at Beta(4, 1), about 80% reliable, rather than FreeLLMAPI's Beta(1, 1), so a new app starts with the strongest models.
  - **Profiles:** smart uses FreeLLMAPI's "smartest" weights, fast "fastest", and tools "balanced".
  - **The 95% proof** holds for the balanced and fast profiles. Smart weighs strength most, so a strong model keeps first place until about 99% of its limit.
  - **Memory:** scores live in memory and start fresh after a restart. Free usage counts (F2) do survive restarts.
  - **Recovery checks** are one-token requests, and they count against the free allowance.

### F4. Making free models behave

- **Tool-call rescue:** a tool call the model wrote as text (JSON in the answer, `<tool_call>` tags) is turned into a real tool call. Ported from FreeLLMAPI's handling, with a test for each format it handles.
- **Fixes per provider:** reasoning formats, unsupported options dropped, the models that need a nudge to call tools.
- **Exact-match cache**, opt-in (`models.cache: true`): an identical request with a low temperature is answered from memory without spending quota.
- **Proof:** the rescue tests; Aura's agent loop runs on `model: 'free'` with only free keys (the 8 December test, without FreeLLMAPI).
- **Built so far (PR `feat/free-models-f4`):**
  - **The rescue:** all six of FreeLLMAPI's formats, with a test for each.
  - **Applies to every model,** not only free ones: a call must name a tool the request offered, so it's safe.
  - **Broken calls:** a tool call that can't be read moves the request to the next model.
  - **Still to do:** the per-provider fixes.
  - **The cache, 26 December:** `models.cache: true` or `KERNOVA_MODEL_CACHE=on`.
    - **What it keeps:** requests with `temperature` 0.2 or less, set on the request, and only finished answers.
    - **Spend:** none; budgets aren't charged.
    - **Storage:** in memory, 500 answers for an hour. Streamed and plain requests share entries.
  - **Aura run:** needs real free keys, so it waits for the owner.

### F5. The rest of FreeLLMAPI's providers

- **Ported in batches** from FreeLLMAPI's adapters, each with Kernova's own checked list of its models (F1's rules).
- **Batch order (owner, 26 December):**
  1. **Keyless** (LLM7, AI Horde), for apps with no key: while developing only, and in production only when named (`KERNOVA_FREE_ALLOW`). Pollinations was left out: its API now needs a key.
  2. Official free tiers that need a key.
  3. Unofficial gateways.
  4. Beyond chat, and the cache.
- **Batch 2 (official free tiers), 26 December:**
  - **Z.ai:** GLM-4.7/4.5/4.6V Flash, free per its pricing page, with no published limits.
  - **SambaNova:** `gpt-oss-120b` and `gemma-4-31B-it`, 20 RPM, 20 RPD and 200K TPD, while no card is linked. Its docs say "should not be used in production", so it is `restricted`.
  - **NVIDIA:** left out. Its official pages gave no limit, terms or base URL; third-party trackers say 40 RPM and "trial, not production".
  - **Hugging Face:** left out. Its pricing page says free users get no monthly credits.
- **Batch 3 (unofficial gateways), 26 December:**
  - **ElectronHub:** in, with five open-weight `:free` models. Official limits are 5 RPM and 50 RPD on the free plan. It is `unofficial`, so it's off everywhere until named in `KERNOVA_FREE_ALLOW`; that env variable takes the place of the `free: { allow }` config.
  - **api.airforce:** out. Its `/v1/models` marks all 664 models `paid_only`.
  - **Puter:** out for now. Its OpenAI-style endpoint is documented, but its server-side auth token only by third parties.
- **Batch 1 checks, 26 December:**
  - **LLM7:** answered with no key on its unbilled "turbo" models, then gave 429 with `Retry-After` (a per-minute and a daily allowance).
  - **AI Horde:** answered in 4 seconds with the anonymous key, from a volunteer's phone.
- **Unofficial gateways** (Puter, api.airforce and others that resell or reverse-engineer other services) are included, but each is **off until the app names it** (`free: { allow: ['puter'] }`), and the docs mark them unofficial (decision 2). They are never used for apps that have no keys (F6).
- **Beyond chat:** embeddings (the router's existing `embed()`), then speech, transcription and images, which are new to core, through the same counting and failover.
  - **Batch 4 part 1, embeddings, 26 December:** the free providers that embed (Gemini, Mistral, Cohere's trial, Cloudflare) already worked through `embed()`; what was missing was keeping one model. Failover across models is wrong for embeddings, since the stored vectors would stop matching. So the router keeps the first provider that embeds and records it in `kernova.db`, and a busy provider is waited for. `KERNOVA_EMBEDDING_PROVIDER` names one. Cloudflare now asks for its own model. Speech, transcription and images are next.
  - **Batch 4 part 2, speech, transcription and images, 26 December:** new to core as `transcribe()`, `speak()` and `generateImage()`. The free ones are Groq and Cloudflare Whisper, Gemini TTS ("Free of charge" on Google's pricing page; its image models are "Not available" there) and Cloudflare FLUX.1 schnell. Failover across providers, with the chat pauses: unlike embeddings, these calls don't depend on earlier ones. Not counted against free limits yet: Groq's free audio limits aren't clearly published, and Cloudflare counts neurons, not requests.
- Search and classifier services are tools, not models: they become built-in tools (`web-search` providers) rather than routes.
- **Proof:** per batch, a recorded-response test per adapter, and the list's limits with their check dates.

### F6. Free AI on Kernova Cloud, at no cost to Kernova

- **No keys:** an app with no AI keys uses the providers that need none (Pollinations, AI Horde, LLM7 and others found in F5), through the same router. It answers from its first deploy, slowly and with weaker models. A line at start and a note on the dashboard say so, and point to free keys.
- **Free keys, the customer's own:** an AI keys page on the dashboard lists the providers with a free tier, with sign-up links, what each gives, and whether it needs a card. A pasted key is saved as an encrypted environment variable (as other variables are today) and used from the next deploy. With a few free keys, F1-F4 spread requests across them.
- **Paid models, the customer's own keys:** added on the same page.
- **Usage:** the dashboard shows which providers served an app's requests and how close each is to its free limits, from the counts the app keeps (F2).
- **No Kernova keys in customers' apps,** and none behind them: Kernova pays for no model calls.
- **Proof:** an app deployed with no AI keys answers through a keyless provider; after a Groq key is added on the dashboard, the next deploy's requests go to Groq first; the dashboard shows both.

### F7. Kernova's own model list updates

- **Hosted list** (core: built 2026-12-25, `models/free-list.ts`): Kernova Cloud serves the free model list as a signed file, checked against a public key built into core (Ed25519, as FreeLLMAPI does). Core fetches it twice a day; a bad signature or a failed fetch keeps the list it has.
- **Kept fresh:** a nightly job on Kernova Cloud probes each listed model with Kernova's keys, and marks models that stopped answering or whose limits changed for a person to confirm.
- **Free for everyone**, unlike FreeLLMAPI's paid feed (decision 6).
- **Proof:** a tampered file is refused; a new model in the hosted list is used without a release.

### F8. Extras, later

- **Fusion:** several models answer and a judge model merges them. Useful only where quality matters more than speed and quota.
  - **Built, 26 December:** the `free:fusion` profile.
    - **How it works:** three free models, from different providers where possible, answer in parallel, counted and scored as usual. The free chain then merges them.
    - **When some fail:** with one answer, or no merge, the strongest stands.
    - **Tools:** requests with tools aren't fused.
- **Other API shapes on a Kernova app's gateway:** Anthropic `/v1/messages`, Gemini `/v1beta`, Ollama. They let tools like Claude Code use a Kernova app's free models.
  - **Built, 26 December:** the model API under `/models` on the gateway, off until `gateway.models` turns it on, since it spends the app's keys and quota.
    - **Formats:** OpenAI, Anthropic (Claude Code: `ANTHROPIC_BASE_URL=<app>/models`), Gemini and Ollama, with streaming, tools and images in each.
    - **Model names:** `free`, `free:fast` and `groq:<model>` name the app's models; any other name is the app's default model.

## Order

1. **F1, F2 and F4's tool-call rescue.** That is enough for Aura to drop FreeLLMAPI.
2. **F3.**
3. **F6**, the dashboard part in `kernova-cloud`.
4. **F7.**
5. **F5**, in batches, and F4's cache.
6. **F8**, if wanted.

Each part is a PR in `kernova`, released as a minor version of the packages it touches. F6 also needs a PR in `kernova-cloud`. F2 uses the kernel database added by R1 (#15): F2 comes after R1 is merged.

## Decisions

All eight were approved on 25 December 2026, each as recommended. Later that day decisions 3, 4 and 5 were changed so that Kernova pays nothing for models.

1. **Naming:** `model: 'free'`, with the profiles `free:fast`, `free:smart` and `free:tools`. *Recommended.*
2. **Unofficial gateways:** included (decided 25 December), and *recommended*:
   - each off until the app names it;
   - marked unofficial in the docs;
   - never used for apps that have no keys.

   They see every prompt sent to them, and can change or disappear without notice.
3. **No model costs for Kernova:** apps with no keys use keyless providers; free and paid models use the customer's own keys. No allowance, no gateway with Kernova's keys. *Decided 25 December.*
4. **Kernova's own free keys are used only for F7's nightly check of the list,** never to serve customers' requests. *Recommended.*
5. **Keyless providers serve production apps only where their terms allow it.** Each one's terms are checked when it is added; one whose free use is non-commercial (one source says so of Pollinations' anonymous tier) is used outside production only, unless the app allows it by name. *Recommended.*
6. **The hosted model list is free for everyone,** signed. *Recommended.*
7. **Several keys per provider** are allowed. The docs say they must be the developer's own keys for one account (an organization's keys, for example), not extra accounts made to get around free limits. *Recommended.*
8. **Privacy warning:** the docs and `kernova models free` say that free tiers can use prompts for training (Google's terms say so for Gemini's free tier), and production apps print a one-line notice at start when `model: 'free'` uses such a tier. *Recommended.*

## Risks

- **The list goes stale.** Free tiers change weekly. FreeLLMAPI's author funds daily testing with the paid feed. Kernova's answer is F7's nightly probe, but limits still need a person now and then. Without it, apps quietly get worse models.
- **Unofficial gateways** can break, change terms or log prompts. Hence off by default.
- **Keyless providers are slow, weak and can disappear.** Apps with no keys depend on them, so the dashboard keeps pointing to free keys, and an app whose keyless providers all fail says to add one.
- **Free models are weaker and slower.** `model: 'free'` is for prototypes, personal agents and low-traffic apps. The docs say so, with customers' own free and paid keys as the way up.
