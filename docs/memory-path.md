# One memory path: the copy-over note (R3)

Part R3 of [the runtime plan](runtime-plan.md). Written 21 December 2026. Status: **all three questions answered as recommended (21 December 2026): per-user memories, old memories to `shared` (option a), privacy fix first (kernova PR #18, release 2.4.1).**

## Where memories go today

| Path | Turned on by | Writes to | Kept per user? |
|---|---|---|---|
| Kernel memory (v1) | always | `kernova-data/kernova.db`, table `memories` | Yes: an `owner` column |
| Framework memory provider (v1) | `memory.provider: "postgres"` (or `"memory"`, a custom one) | Postgres table `agent_memories` | No |
| Memory engine v2 | `memory.version: 2`, or a `memory/index.ts` file | Postgres or `kernova-data/memory.db`, table `kernova_memories` | Not used: everything goes to namespace `default` |

What uses which:
- An agent's `remember` and `recall` use **kernel memory**, with the user as owner.
- The SDK's `app.remember()` and `app.recall()` also use **kernel memory**.
- The framework server's auto-recall, auto-save, built-in memory tool and `/memory` routes try **v2 first, then the provider, then kernel memory**.

The templates set no memory config. So a new app uses kernel memory, and the other two only start when a setting asks for them.

## A privacy bug found while mapping this

The framework server never says whose memories it wants:
- Auto-recall asks kernel memory for the last 50 long-term memories of **every** user. The provider and v2 paths do the same.
- Auto-save, the memory tool and `POST /memory` store memories with no user.
- `GET /memory/search` and `DELETE /memory/:id` work on everyone's memories.

**Result:** in an app with more than one user, a fact one user told the agent ("my name is Ama", "my email is …") can be put into another user's prompt as "things I remember about you". This also happens for memories that agents saved with the right owner: kernel memory keeps the owner, but the server's recall doesn't filter by it.

R3 fixes this as part of the one path. That is why this note needs your answers before code.

## The one path

1. **One engine, owned by the kernel.**
   - Memory v2 (`MemoryEngine` in `core/src/memory/v2`) is created by the kernel. It uses Postgres (with pgvector) when `DATABASE_URL` (or `memory.url`) is set, otherwise SQLite at `kernova-data/memory.db`, and memory only when `ephemeral`.
   - It is opened in `kernel.start()` and closed in `stop()`.
   - Every Kernova Cloud app has a pgvector database, so all copies of a hosted app share memory.
2. **Everyone uses it.**
   - Agents' `remember`/`recall`, the SDK, and the framework's auto-recall, auto-save, memory tool and `/memory` routes all go through it.
   - The framework's three-way fallback code goes.
   - `kernel.memoryEngine` keeps its methods for one release, forwarding to v2, so existing code keeps working.
3. **Memories belong to a user.**
   - The namespace is the user's id: the signed-in user, or the SDK's `owner`.
   - Requests with no user use namespace `default`.
   - Recall, save, search and delete only touch the caller's namespace, plus `shared`, which is your question 2 below.
4. **Old settings keep working for one release, with a warning.**
   - `memory.provider` and `memory.version` print what to set instead.
   - Custom adapters passed as `memory.adapter` keep working.
5. **Drivers are optional.**
   - `pg` and `better-sqlite3` become optional peer dependencies of the memory code.
   - If one is missing, the error says which package to install.

## Copying old memories over

This runs once, on the first start after the upgrade:

| From | To namespace |
|---|---|
| `kernova.db` `memories`, owner is a user id | that user's id |
| `kernova.db` `memories`, owner `system` (auto-save, memory tool, `POST /memory`) | see question 2 |
| Postgres `agent_memories` (no owner column) | see question 2 |
| `kernova_memories` (already v2, namespace `default`) | see question 2: stays where it is, or moves to `shared` |

How the copy works:
- Embeddings are copied when their size matches. Otherwise they are made again in the background, and text search works in the meantime.
- Ids are kept, so the copy can safely run twice.
- A row in `kernova_memory_migrations` marks the copy as done.
- **The old tables are left in place for one release, not deleted.** You can go back to the previous version without losing anything.
- The start log says what was copied, for example "Memory: copied 214 memories (198 to 3 users, 16 shared)".

## Proof (from the plan)

These run in CI against a real Postgres with pgvector:
- An agent remembers something on one kernel and recalls it on a second kernel with the same `DATABASE_URL`.
- A v1 SQLite project upgrades and keeps its memories.
- **New:** user A's memories are never recalled for user B.

## Questions for the owner

1. **Memories belong to a user** (namespace = user id; recall, search and delete only see the caller's own). *Recommended: yes.* Without it, the privacy bug above stays.
2. **Old memories that have no user** (from auto-save, the memory tool, `POST /memory`, `agent_memories`, v2 `default`): where do they go?
   - **(a) Recommended:** copy them to namespace `shared`, and keep recalling `shared` for everyone, as today. New memories are saved per user only, so the leak stops growing. The start log says how many shared memories there are, and `memory.shared: false` stops recalling them.
   - (b) Copy them to `shared`, but don't recall them unless the app sets `memory.shared: true`. Safer, but a single-user app (like a personal assistant) forgets its old facts until the setting is added.
   - (c) Don't copy them. Simplest; they are lost to the agent.
3. **Should the privacy fix ship first, on its own?** *Recommended: yes.* That means a small release with recall and `/memory` filtered by user before the rest of R3, which is larger.
