/**
 * Who a request comes from, and which conversations it may use.
 *
 * Without `auth` in kernova.config.ts the server is single-tenant, as before: one optional
 * KERNOVA_API_KEY guards everything, and a request may name its user in the body.
 *
 * With `auth`, every request is identified before it runs:
 * - a token `auth.authenticate` accepts → that user; their threads are theirs alone
 * - KERNOVA_API_KEY → your own server (for example a web app's backend); it may act for the user
 *   it names in `user`, and may use admin routes
 * - anything else → 401, unless `auth.required` is false (then: anonymous, who share the
 *   threads that have no owner)
 */

import type { IncomingMessage } from 'node:http';
import type { AuthConfig, AuthUser } from '../types/config.js';

export type Caller =
  /** No `auth` configured: single-tenant, as before */
  | { kind: 'open' }
  /** KERNOVA_API_KEY: one of your own servers */
  | { kind: 'service' }
  | { kind: 'user'; user: AuthUser }
  | { kind: 'anonymous' };

export type Identified = { caller: Caller } | { status: 401; message: string };

function bearer(req: IncomingMessage): string | undefined {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return undefined;
  return header.startsWith('Bearer ') ? header.slice(7).trim() || undefined : undefined;
}

/** Who sent the request */
export async function identify(req: IncomingMessage, auth: AuthConfig | undefined, apiKey: string | undefined): Promise<Identified> {
  if (!auth) return { caller: { kind: 'open' } };
  const token = bearer(req);
  if (apiKey && token === apiKey) return { caller: { kind: 'service' } };

  let user: AuthUser | null | undefined = null;
  if (token) {
    try {
      user = await auth.authenticate({ token, headers: req.headers, clientIp: req.socket.remoteAddress });
    } catch {
      user = null;
    }
  }
  if (user && typeof user.id === 'string' && user.id) return { caller: { kind: 'user', user } };
  if (auth.required === false) return { caller: { kind: 'anonymous' } };
  return { status: 401, message: token ? 'Your session is invalid or has expired. Sign in again.' : 'Sign in required.' };
}

/** The user an agent runs for: the signed-in user, or (open server, or your own server) the one named in the body */
export function actingUser(caller: Caller, bodyUser: unknown): AuthUser | undefined {
  if (caller.kind === 'user') return caller.user;
  if (caller.kind === 'anonymous') return undefined;
  const id = typeof bodyUser === 'string' ? bodyUser : (bodyUser as { id?: unknown } | undefined)?.id;
  return typeof id === 'string' && id ? { ...(typeof bodyUser === 'object' ? bodyUser as object : {}), id } : undefined;
}

/**
 * Whose threads this request works with: undefined means no scoping (single-tenant, or your own
 * server acting for nobody in particular); null means the threads with no owner (anonymous).
 */
export function threadOwner(caller: Caller, bodyUser: unknown): string | null | undefined {
  switch (caller.kind) {
    case 'open': return undefined;
    case 'user': return caller.user.id;
    case 'anonymous': return null;
    case 'service': return actingUser(caller, bodyUser)?.id;
  }
}

/** Whether a request with this owner scope may use a thread (a thread that doesn't exist yet is fine) */
export function mayUseThread(thread: { ownerId?: string | null } | null | undefined, owner: string | null | undefined): boolean {
  if (owner === undefined || !thread) return true;
  return (thread.ownerId ?? null) === owner;
}

/**
 * Admin routes (memory, tasks, approvals, logs, metrics, teams, intents) when `auth` is on: your
 * own servers only, with KERNOVA_API_KEY. They aren't per user (memory holds every user's), so
 * signed-in users never get them
 */
export function mayUseAdmin(caller: Caller, _apiKey?: string): boolean {
  return caller.kind === 'open' || caller.kind === 'service';
}
