/**
 * Talking to Kernova Cloud's API (version 1) with an API key: the one `kernova login` saved, or
 * $KERNOVA_CLOUD_TOKEN (for CI, where nothing is saved). $KERNOVA_CLOUD_URL points at another Cloud.
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const DEFAULT_CLOUD_URL = 'https://www.kernovacloud.com';

/** Kernova Cloud's address before 1.6.0: it still answers, and logins saved with it are moved to the new one */
export const LEGACY_CLOUD_URL = 'https://kernova-cloud.vercel.app';
const isLegacy = (url: unknown) => typeof url === 'string' && url.replace(/\/+$/, '') === LEGACY_CLOUD_URL;

/** A note when $KERNOVA_CLOUD_URL still has the old address, else null */
export function legacyCloudUrlNote(env: NodeJS.ProcessEnv = process.env): string | null {
  if (!isLegacy(env.KERNOVA_CLOUD_URL)) return null;
  return `KERNOVA_CLOUD_URL has Kernova Cloud's old address (${LEGACY_CLOUD_URL}). It still works, but the address is now ${DEFAULT_CLOUD_URL}: remove KERNOVA_CLOUD_URL, or change it.`;
}

export interface CloudSession {
  apiKey: string;
  cloudUrl: string;
}

export interface Credentials extends CloudSession {
  createdAt: string;
}

/** Where `kernova login` keeps the key: ~/.kernova/credentials.json, readable only by you */
export function credentialsFile(): string {
  return join(process.env.KERNOVA_HOME || join(homedir(), '.kernova'), 'credentials.json');
}

export function getCredentials(): Credentials | null {
  const file = credentialsFile();
  if (!existsSync(file)) return null;
  let credentials: Credentials;
  try {
    credentials = JSON.parse(readFileSync(file, 'utf-8')) as Credentials;
  } catch {
    return null;
  }
  // The same Cloud, account and key at its new address: no new login needed
  if (isLegacy(credentials?.cloudUrl)) {
    credentials = { ...credentials, cloudUrl: DEFAULT_CLOUD_URL };
    try { saveCredentials(credentials); } catch { /* read-only: moved again next time */ }
  }
  return credentials;
}

export function saveCredentials(credentials: Credentials): void {
  const file = credentialsFile();
  mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify(credentials, null, 2), { mode: 0o600 });
  // A file from before this was made readable by others; mode only applies to new files
  try { chmodSync(file, 0o600); } catch { /* Windows: the user's profile folder is private already */ }
}

/** A refusal or failure from Cloud, with its status (0 when Cloud couldn't be reached) */
export class CloudError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'CloudError';
  }
}

/** The key to use: $KERNOVA_CLOUD_TOKEN first, else the saved login; null when there's neither */
export function cloudSession(env: NodeJS.ProcessEnv = process.env): CloudSession | null {
  const token = env.KERNOVA_CLOUD_TOKEN?.trim();
  const saved = getCredentials();
  const cloudUrl = (env.KERNOVA_CLOUD_URL || saved?.cloudUrl || DEFAULT_CLOUD_URL).replace(/\/+$/, '');
  if (token) return { apiKey: token, cloudUrl };
  return saved ? { apiKey: saved.apiKey, cloudUrl } : null;
}

/** The session, or a clear way to get one */
export function requireSession(): CloudSession {
  const session = cloudSession();
  if (!session) throw new CloudError(401, 'Not logged in. Run "kernova login", or set KERNOVA_CLOUD_TOKEN to an API key.');
  return session;
}

/** One API request: the answer's JSON, or a CloudError with Cloud's own reason */
export async function cloudRequest<T>(
  session: CloudSession,
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${session.cloudUrl}/api/v1${path}`, {
      method: init.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${session.apiKey}`,
        ...(init.body !== undefined && { 'Content-Type': 'application/json' }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal,
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new CloudError(0, `Can't reach Kernova Cloud at ${session.cloudUrl}. Check your connection.`);
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    const reason = body.error ?? `HTTP ${res.status}`;
    throw new CloudError(res.status, res.status === 401 ? `${reason}. The key is missing, wrong, deleted or expired: run "kernova login" again.` : reason);
  }
  return body as T;
}

/** A path segment, safe in a URL */
export const seg = (value: string) => encodeURIComponent(value);
