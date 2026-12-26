/**
 * Which model made the app's stored vectors.
 *
 * Vectors from different embedding models can't be compared: a search embedded with one model
 * finds nothing useful among vectors made by another, even when their sizes match. The router
 * records the model the first time it embeds, and keeps using it after a restart, so a free tier
 * that is busy for a while doesn't quietly move the app's memory onto another model.
 */

import Database from 'better-sqlite3';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export interface EmbeddingChoice {
  provider: string;
  /** The provider's embedding model ('' when it doesn't say) */
  model: string;
  /** Size of its vectors */
  dimensions: number;
  /** ISO time it was chosen */
  chosenAt: string;
}

export interface EmbeddingChoiceStore {
  get(): EmbeddingChoice | undefined;
  set(choice: EmbeddingChoice): void;
  close?(): void;
}

export class InMemoryEmbeddingChoiceStore implements EmbeddingChoiceStore {
  private choice?: EmbeddingChoice;

  get(): EmbeddingChoice | undefined {
    return this.choice;
  }

  set(choice: EmbeddingChoice): void {
    this.choice = { ...choice };
  }
}

/**
 * Kept in the kernel's kernova.db, next to the memories. Opened when first used, and again after
 * close(), so a kernel that stops and starts again in the same process keeps working
 */
export class SqliteEmbeddingChoiceStore implements EmbeddingChoiceStore {
  private opened?: Database.Database;

  constructor(private readonly path: string) {}

  private get db(): Database.Database {
    if (this.opened) return this.opened;
    const dir = dirname(this.path);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const db = new Database(this.path);
    db.pragma('journal_mode = WAL');
    db.exec(`
      CREATE TABLE IF NOT EXISTS embedding_choice (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        dimensions INTEGER NOT NULL,
        chosen_at TEXT NOT NULL
      );
    `);
    this.opened = db;
    return db;
  }

  get(): EmbeddingChoice | undefined {
    const row = this.db.prepare('SELECT provider, model, dimensions, chosen_at FROM embedding_choice WHERE id = 1').get() as
      | { provider: string; model: string; dimensions: number; chosen_at: string }
      | undefined;
    return row ? { provider: row.provider, model: row.model, dimensions: row.dimensions, chosenAt: row.chosen_at } : undefined;
  }

  set(choice: EmbeddingChoice): void {
    this.db.prepare(`
      INSERT INTO embedding_choice (id, provider, model, dimensions, chosen_at) VALUES (1, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET provider = excluded.provider, model = excluded.model,
        dimensions = excluded.dimensions, chosen_at = excluded.chosen_at
    `).run(choice.provider, choice.model, choice.dimensions, choice.chosenAt);
  }

  close(): void {
    this.opened?.close();
    this.opened = undefined;
  }
}
