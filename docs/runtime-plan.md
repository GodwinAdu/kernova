# Finishing what isn't wired: plan

The 17 December audit (`reports/kernova-ecosystem-audit`, the feature matrix) found pieces of `@kernova/core` and its packages that exist but are not connected, or that work only until a restart. This plan finishes them. Its goal is the audit's stage 3: **a hosted agent survives restarts and can run as several copies.**

The decisions at the end were approved on 21 December 2026, each as recommended. Each part is its own PR.

## What the audit found, checked again on 20 December

| Audit | What it is | State on `main` (5be577e) |
|---|---|---|
| K16 | Budgets | Used by the kernel, but kept in memory: a restart resets every count. Checked before an intent and charged after, so one intent can go far past the limit. |
| K14 | Durable executor | `DurableExecutor` and `CheckpointStore` (`src/durability/`) are used by nothing. |
| (new) | Workflow runs | `WorkflowEngine` keeps runs and pending approvals in a `Map`. A restart loses a run halfway, and any approval it was waiting for. |
| K11 | Memory v2 | The kernel uses the first memory engine (SQLite). The framework also starts a v1 provider (`memory.provider`) and a v2 engine (`memory.version: 2`) beside it. That is three paths. No test touches a v2 adapter, and the drivers are not declared. |
| K23 | Channel adapters | 15 adapters. Webhook, WebSocket and inbound handling have tests; Slack, Discord, Telegram, WhatsApp, Teams, email, SMS and the rest have none. |
| P5 | Go, Python, Rust, Java, C#, Swift SDKs | One file each, 123 to 199 lines. No tests, not published, and the docs don't say so. |
| R2, H31 | npm from CI; owned servers over the internet | Waiting on the owner: npmjs.com trusted publishers (T2), and a test server outside Hetzner. Not in this plan. |

Already fixed since the audit: K5, F5, F6, P7, S4 (T1, #12), H28 (T4b, host #152).

## Parts

### R1. Budgets that hold

- **Stored:** usage per identity and per hour and day goes in the kernel's database (`<dataDir>/kernova.db`). An ephemeral kernel keeps it in memory, as now.
- **No overrun:** before an intent runs, its likely cost is reserved: the prompt's size plus the agent's `maxTokens` for the answer. After, the real usage replaces the reservation. The tool loop also checks the budget between model calls, and stops with a clear error when the limit is reached.
- **Proof:**
  - a budget survives a kernel restart;
  - an agent whose tool loop would use 3× its budget stops at the limit, with the reason in the intent's error;
  - two intents at once can't both fit into the last reservation.

### R2. Workflows that survive a restart

- `WorkflowEngine` writes each run, each step's result and each pending approval to the kernel's database as it goes, through `CheckpointStore`. It moves to the same database interface the other stores use.
- **On start,** the kernel resumes the runs that were running: the steps already done are not run again; the step that was under way is run again; and approvals it was waiting for still wait, and can be answered as before.
- `DurableExecutor` becomes a thin way to run a list of steps as a workflow, on the same store. There is one durable mechanism, not two.
- **Proof:** a test kernel is stopped in the middle of step 2 of 3, and a new kernel on the same data folder:
  - finishes the run without repeating step 1;
  - still holds an approval that was waiting, and can approve it.

### R3. One memory path

- Three paths today (kernel v1, framework v1 provider, framework v2) give three answers to "where do my agent's memories go". R3 makes it one: **memory v2 under the kernel, on Postgres when `DATABASE_URL` is set, otherwise SQLite.** Every app Kernova Cloud hosts has a pgvector database, so hosted agents get shared memory across copies.
- **Kept working:** `memory.provider` and `memory.version` keep working for a release, with a warning naming the new setting. Existing SQLite memories are copied over on first start.
- **Tested for real:** Postgres (with pgvector) as a CI service container, plus SQLite and in-memory. Their drivers become optional peer dependencies, so a missing driver gives a clear install message.
- **The other nine adapters** (Redis, MongoDB, Qdrant, Turso, Supabase, Pinecone, Weaviate, DynamoDB, Firestore): see decision 3.
- **Proof:**
  - an agent remembers on one kernel and recalls on a second kernel with the same `DATABASE_URL`;
  - a v1 SQLite project upgrades and keeps its memories.

### R4. Channel adapters marked by what's tested

- Contract tests for the six most used: Slack, Discord, Telegram, WhatsApp, Teams and email. A fake `fetch` checks each request against the service's documented API (URL, headers, body), and each inbound message is parsed from a real payload sample.
- **Docs:** a status per adapter, either **tested** or **experimental** (the rest: SMS, Matrix, Signal, IRC, RSS, push, voice).
- **Proof:** the tests, and the docs table.

### R5. The other-language SDKs, honestly

- **Now:** the docs and each SDK's README say **preview, not published**.
- **Then (decision 4):** Python and Go get tests that run in CI against a real core gateway, and are published by CI (PyPI and a Go module tag). Rust, Java, C# and Swift stay preview until someone needs them.
- **Proof:** the CI job: each SDK starts an intent and reads its answer from a kernel started in the job.

### R6. Schedules on several copies (after R2 and R3)

- Two copies of an agent app each run the scheduler, so a schedule fires twice. With Postgres, each firing takes a lease (one row per schedule and time) first; the copy that doesn't get it skips.
- **Proof:** two kernels on one database, a schedule every minute for 5 minutes, and 5 runs, not 10.

## Order

1. **R1** (small, contained).
2. **R2.**
3. **R3,** which starts with a one-page note on the copy-over before code, because it touches existing users' data.
4. **R4** and **R5**, which are independent of the rest.
5. **R6.**

Each part is a PR in `kernova`, released as a minor version of the packages it touches.

## Risks

- **R3 moves people's memories.** The copy runs once, keeps the SQLite file, and logs counts before and after. A failure leaves the old store in use, with the error shown at start.
- **R2 runs a step twice after a crash** (at least once). A step that charges a card or sends a message must be safe to repeat. The docs say so, and an approval step before such a step is the usual guard.
- **R1's reservation can refuse an intent that would have fitted.** The reservation is released as soon as the intent ends, and the error says how much was reserved.
- **CI minutes.** R3 and R5 add a Postgres service and a kernel in CI, a few minutes a run. GitHub Actions billing must be fixed first (runs aren't starting since 18 December).

## Cost

No servers or new services. Time on GitHub Actions. For R5, a PyPI account and its trusted publisher, set by the owner.

## Decisions for the owner

Approved on 21 December 2026: the recommended answer to each.

1. **R1 budgets:** reserve before and settle after, plus the tool loop check (recommended)? Or only the tool loop check, which allows a smaller overrun of one model call?
2. **R2 after a crash:** run the interrupted step again (recommended: at least once, as Temporal and Inngest do)? Or mark the run failed and let a person restart it?
3. **R3, the nine untested adapters:**
   - mark them experimental and test Redis, MongoDB and Qdrant in CI containers later (recommended);
   - test all that can run in a container now (Redis, MongoDB, Qdrant, Weaviate);
   - or remove them.
4. **R5 SDKs:** publish Python and Go after tests, keep the other four as preview (recommended)? Or mark all six preview with no publishing? Or remove them?
5. **Order:** as above (recommended), or R3 first because shared memory is what hosted agents need most?
