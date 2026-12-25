/**
 * Where workflow runs are kept, so a run survives a restart (R2 of docs/runtime-plan.md). The whole
 * run is saved as JSON after each top-level step and each change of status; `metadata.nextStep` is
 * the top-level step it carries on from.
 */
import Database from 'better-sqlite3';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { WorkflowInstance } from '@kernova/types';

export interface WorkflowRunStore {
  save(run: WorkflowInstance): void;
  load(id: string): WorkflowInstance | undefined;
  /** Runs that were running or waiting for an approval: the ones to carry on */
  unfinished(): WorkflowInstance[];
  /** Forgets finished runs last changed before this time (ISO) */
  prune(before: string): void;
  close(): void;
}

/** Statuses of a run that hasn't finished */
export const UNFINISHED = ['running', 'waiting_approval', 'paused', 'compensating'] as const;

export class InMemoryWorkflowRunStore implements WorkflowRunStore {
  private readonly runs = new Map<string, string>();

  save(run: WorkflowInstance): void {
    this.runs.set(run.id, JSON.stringify(run));
  }

  load(id: string): WorkflowInstance | undefined {
    const json = this.runs.get(id);
    return json ? (JSON.parse(json) as WorkflowInstance) : undefined;
  }

  unfinished(): WorkflowInstance[] {
    return [...this.runs.values()].map(json => JSON.parse(json) as WorkflowInstance).filter(run => (UNFINISHED as readonly string[]).includes(run.workflowStatus));
  }

  prune(before: string): void {
    for (const [id, json] of this.runs) {
      const run = JSON.parse(json) as WorkflowInstance;
      if (!(UNFINISHED as readonly string[]).includes(run.workflowStatus) && run.updatedAt < before) this.runs.delete(id);
    }
  }

  close(): void {}
}

/** Runs in SQLite (the kernel's kernova.db, table workflow_runs). After close(), saving does nothing */
export class SqliteWorkflowRunStore implements WorkflowRunStore {
  private readonly db: Database.Database;
  private closed = false;

  constructor(path: string) {
    const dir = dirname(path);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    this.db = new Database(path);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workflow_runs (
        id TEXT PRIMARY KEY,
        definition_id TEXT NOT NULL,
        status TEXT NOT NULL,
        data TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_workflow_runs_status ON workflow_runs(status);
    `);
  }

  save(run: WorkflowInstance): void {
    if (this.closed) return;
    this.db
      .prepare('INSERT OR REPLACE INTO workflow_runs (id, definition_id, status, data, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(run.id, run.definitionId, run.workflowStatus, JSON.stringify(run), run.updatedAt);
  }

  load(id: string): WorkflowInstance | undefined {
    if (this.closed) return undefined;
    const row = this.db.prepare('SELECT data FROM workflow_runs WHERE id = ?').get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as WorkflowInstance) : undefined;
  }

  unfinished(): WorkflowInstance[] {
    if (this.closed) return [];
    const rows = this.db
      .prepare(`SELECT data FROM workflow_runs WHERE status IN (${UNFINISHED.map(() => '?').join(', ')}) ORDER BY updated_at`)
      .all(...UNFINISHED) as { data: string }[];
    return rows.map(row => JSON.parse(row.data) as WorkflowInstance);
  }

  prune(before: string): void {
    if (this.closed) return;
    this.db
      .prepare(`DELETE FROM workflow_runs WHERE status NOT IN (${UNFINISHED.map(() => '?').join(', ')}) AND updated_at < ?`)
      .run(...UNFINISHED, before);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }
}
