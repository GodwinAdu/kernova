/**
 * A free AI key for the new project. Kernova pays for no models and can't share keys of its own
 * (they'd be in every project's code, and run out at once), so the installer helps each developer
 * get their own: it opens the provider's key page, takes the key, checks it, and writes it to
 * .env.local, which .gitignore keeps out of Git. The key is never printed.
 */
import { spawn } from 'node:child_process';

export type KeyProvider = 'groq' | 'gemini';

export interface KeyProviderInfo {
  name: string;
  env: string;
  url: string;
  hint: string;
  /** What keys from this provider start with, to catch a paste of the wrong thing */
  prefix: string;
}

export const KEY_PROVIDERS: Record<KeyProvider, KeyProviderInfo> = {
  groq: {
    name: 'Groq',
    env: 'GROQ_API_KEY',
    url: 'https://console.groq.com/keys',
    hint: 'fast, with tools · free tier, no card',
    prefix: 'gsk_',
  },
  gemini: {
    name: 'Google Gemini',
    env: 'GEMINI_API_KEY',
    url: 'https://aistudio.google.com/apikey',
    hint: 'free tier, no card · Google may read free-tier prompts',
    prefix: 'AIza',
  },
};

/** Why a pasted key can't be right, or undefined */
export function keyProblem(provider: KeyProvider, key: string | undefined): string | undefined {
  const value = (key ?? '').trim();
  if (!value) return undefined; // Empty: skip
  if (/\s/.test(value)) return 'A key has no spaces: paste just the key';
  const { prefix, name } = KEY_PROVIDERS[provider];
  if (!value.startsWith(prefix)) return `${name} keys start with ${prefix}`;
  return undefined;
}

export type KeyCheck = 'ok' | 'rejected' | 'unreachable';

/** Asks the provider whether the key works: a list of models, which costs nothing */
export async function checkKey(provider: KeyProvider, key: string, fetchImpl: typeof fetch = fetch): Promise<KeyCheck> {
  const request: { url: string; headers: Record<string, string> } = provider === 'groq'
    ? { url: 'https://api.groq.com/openai/v1/models', headers: { Authorization: `Bearer ${key}` } }
    : { url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', headers: { 'x-goog-api-key': key } };
  try {
    const response = await fetchImpl(request.url, { headers: request.headers, signal: AbortSignal.timeout(10_000) });
    if (response.ok) return 'ok';
    return response.status === 400 || response.status === 401 || response.status === 403 ? 'rejected' : 'unreachable';
  } catch {
    return 'unreachable';
  }
}

/** The env file with `NAME=value` set: the commented `# NAME=` line filled in, or a line added */
export function setEnvKey(env: string, name: string, value: string): string {
  const line = `${name}=${value}`;
  const pattern = new RegExp(`^#?\\s*${name}=.*$`, 'm');
  if (pattern.test(env)) return env.replace(pattern, line);
  return `${env.replace(/\n*$/, '\n')}${line}\n`;
}

/** Opens a page in the default browser; false when there's none to open, or BROWSER=none */
export function openInBrowser(url: string): Promise<boolean> {
  if (process.env.BROWSER === 'none') return Promise.resolve(false);
  const [command, args] = process.platform === 'win32'
    ? ['explorer.exe', [url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  return new Promise((resolve) => {
    try {
      const child = spawn(command, args as string[], { stdio: 'ignore', detached: true });
      child.once('error', () => resolve(false));
      child.once('spawn', () => { child.unref(); resolve(true); });
    } catch {
      resolve(false);
    }
  });
}
