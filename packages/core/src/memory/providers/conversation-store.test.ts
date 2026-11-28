/**
 * Thread owners in the SQLite conversation store: databases from before owners existed are
 * upgraded in place, and listing by owner returns only that owner's threads.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { SqliteConversationStore } from './conversation-store.js';

const dir = mkdtempSync(join(tmpdir(), 'kernova-conv-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('SqliteConversationStore owners', () => {
  it('adds owners to a database created before threads had them, keeping its threads', async () => {
    const path = join(dir, 'old.db');
    const old = new Database(path);
    old.exec(`
      CREATE TABLE chat_threads (id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT 'New Chat', agent_name TEXT NOT NULL DEFAULT 'assistant',
        message_count INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
      CREATE TABLE chat_messages (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL,
        metadata TEXT DEFAULT '{}', created_at TEXT NOT NULL DEFAULT (datetime('now')));
      INSERT INTO chat_threads (id, title) VALUES ('legacy', 'From before sign-in');
    `);
    old.close();

    const store = new SqliteConversationStore(path);
    await store.initialize();
    expect(await store.getThread('legacy')).toMatchObject({ id: 'legacy', ownerId: null });
    await store.close();
  });

  it('lists threads by owner', async () => {
    const store = new SqliteConversationStore(join(dir, 'owners.db'));
    await store.initialize();
    await store.addMessage('a1', 'user', 'alice one', undefined, 'alice');
    await store.addMessage('b1', 'user', 'bob one', undefined, 'bob');
    await store.createThread('a2', 'alice two', 'assistant', 'alice');
    await store.addMessage('n1', 'user', 'nobody');

    expect((await store.listThreads(50, 'alice')).map(t => t.id).sort()).toEqual(['a1', 'a2']);
    expect((await store.listThreads(50, null)).map(t => t.id)).toEqual(['n1']);
    expect(await store.listThreads(50)).toHaveLength(4);
    // A later message doesn't change who owns the thread
    await store.addMessage('a1', 'assistant', 'reply', undefined, 'bob');
    expect((await store.getThread('a1'))?.ownerId).toBe('alice');
    await store.close();
  });
});
