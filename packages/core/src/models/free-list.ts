/**
 * Kernova's free model list, kept up to date without a release (F7 of docs/free-models-plan.md).
 *
 * Core ships with FREE_MODELS. Kernova Cloud serves a newer list as a signed file, free for
 * everyone; core checks it against the public keys below (Ed25519), so a list from anyone else, or
 * a changed one, is refused. A list is used only when it is newer than the one in use, and the
 * last good one is kept on disk, so a failed or bad fetch never takes free models away.
 *
 * Fetching starts the first time an app asks for a free model, then runs twice a day.
 */
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { FREE_MODELS, FREE_PROVIDERS, type FreeLimits, type FreeModel, type FreeReset } from './free-catalog.js';

/** Public keys that sign the hosted list, by key id (base64 SPKI DER) */
export const FREE_LIST_KEYS: Readonly<Record<string, string>> = {
  'kernova-2026-12': 'MCowBQYDK2VwAyEAl8biduCoMySPgD26+Rrr2GKVMd4JrHVKHtqeGYQmYII=',
};

/** Kernova Cloud's own address (www. redirects to it, which would cost every fetch a hop) */
export const FREE_LIST_URL = 'https://kernovacloud.com/api/free-models';
/** When FREE_MODELS was written: a hosted list must be newer to replace it */
export const BUILT_IN_ISSUED_AT = '2026-12-26T00:30:00.000Z';
/** The list format this version reads */
export const FREE_LIST_FORMAT = 1;

const TWELVE_HOURS = 12 * 60 * 60 * 1000;
const MAX_BYTES = 1_000_000;
const MAX_MODELS = 500;
/** A list dated further ahead than this is refused (a wrong clock when it was signed) */
const MAX_AHEAD_MS = 24 * 60 * 60 * 1000;

/** The file Kernova Cloud serves */
export interface SignedFreeList {
  keyId: string;
  /** The list as JSON, base64 */
  payload: string;
  /** Ed25519 signature of the payload's bytes, base64 */
  signature: string;
}

export interface FreeListPayload {
  format: number;
  /** When it was made (ISO 8601) */
  issuedAt: string;
  models: FreeModel[];
}

export interface OpenedFreeList {
  issuedAt: string;
  models: FreeModel[];
  /** Models of providers this version of core can't call, left out */
  skipped: number;
}

export class FreeListError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FreeListError';
  }
}

/** Signs a list (used by Kernova Cloud; the private key never leaves it) */
export function signFreeList(payload: FreeListPayload, privateKeyPem: string, keyId: string): SignedFreeList {
  const bytes = Buffer.from(JSON.stringify(payload), 'utf8');
  return {
    keyId,
    payload: bytes.toString('base64'),
    signature: sign(null, bytes, createPrivateKey(privateKeyPem)).toString('base64'),
  };
}

/** Checks a signed list and returns its models; throws FreeListError when anything is wrong */
export function openFreeList(file: unknown, keys: Readonly<Record<string, string>> = FREE_LIST_KEYS): OpenedFreeList {
  if (!isObject(file)) throw new FreeListError('not a signed list');
  const { keyId, payload, signature } = file;
  if (typeof keyId !== 'string' || typeof payload !== 'string' || typeof signature !== 'string') throw new FreeListError('not a signed list');
  const publicKey = Object.hasOwn(keys, keyId) ? keys[keyId] : undefined;
  if (!publicKey) throw new FreeListError(`unknown key "${keyId.slice(0, 40)}"`);
  if (payload.length > MAX_BYTES * 1.4) throw new FreeListError('too large');
  const bytes = Buffer.from(payload, 'base64');
  const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
  if (!verify(null, bytes, key, Buffer.from(signature, 'base64'))) throw new FreeListError('bad signature');

  let data: unknown;
  try {
    data = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new FreeListError('payload is not JSON');
  }
  if (!isObject(data)) throw new FreeListError('payload is not an object');
  if (data.format !== FREE_LIST_FORMAT) throw new FreeListError(`format ${String(data.format)} is not one this version reads`);
  const issuedAt = typeof data.issuedAt === 'string' ? Date.parse(data.issuedAt) : NaN;
  if (!Number.isFinite(issuedAt)) throw new FreeListError('issuedAt is not a date');
  if (!Array.isArray(data.models) || data.models.length > MAX_MODELS) throw new FreeListError(`models is a list of at most ${MAX_MODELS}`);

  const models: FreeModel[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  for (const [i, raw] of data.models.entries()) {
    // A provider added after this version is left out; the rest of the list still counts
    if (isObject(raw) && typeof raw.provider === 'string' && !Object.hasOwn(FREE_PROVIDERS, raw.provider)) {
      skipped++;
      continue;
    }
    const model = readModel(raw, i);
    const id = `${model.provider}/${model.model}`;
    if (seen.has(id)) throw new FreeListError(`models[${i}]: ${id} is listed twice`);
    seen.add(id);
    models.push(model);
  }
  if (!models.length) throw new FreeListError('no models this version can use');
  return { issuedAt: new Date(issuedAt).toISOString(), models, skipped };
}

const RESETS: readonly FreeReset[] = ['daily-utc', 'daily-pacific', 'daily', 'monthly', 'never'];
const LIMIT_NUMBERS = ['requestsPerMinute', 'requestsPerDay', 'requestsPerMonth', 'tokensPerMinute', 'tokensPerDay'] as const;

/** One model row, checked field by field; unknown fields are dropped */
function readModel(raw: unknown, i: number): FreeModel {
  const bad = (what: string): never => {
    throw new FreeListError(`models[${i}]: ${what}`);
  };
  if (!isObject(raw)) return bad('not an object');
  const text = (name: string, max = 200): string => {
    const v = raw[name];
    return typeof v === 'string' && v.length > 0 && v.length <= max ? v : bad(`${name} is text of 1 to ${max} characters`);
  };
  const int = (v: unknown, name: string, max: number): number =>
    Number.isInteger(v) && (v as number) >= 1 && (v as number) <= max ? (v as number) : bad(`${name} is a whole number from 1 to ${max}`);
  const bool = (name: string): boolean => (typeof raw[name] === 'boolean' ? (raw[name] as boolean) : bad(`${name} is true or false`));

  const source = text('source', 500);
  if (!/^https:\/\//.test(source)) bad('source is an https address');
  const checkedOn = text('checkedOn', 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(checkedOn)) bad('checkedOn is YYYY-MM-DD');
  const tier = raw.tier === 'free' || raw.tier === 'trial' || raw.tier === 'keyless' ? raw.tier : bad('tier is free, trial or keyless');

  const l = raw.limits;
  if (!isObject(l)) return bad('limits is an object');
  const reset = RESETS.includes(l.reset as FreeReset) ? (l.reset as FreeReset) : bad(`limits.reset is one of ${RESETS.join(', ')}`);
  const limits: FreeLimits = { reset };
  for (const name of LIMIT_NUMBERS) if (l[name] !== undefined) limits[name] = int(l[name], `limits.${name}`, 1_000_000_000);
  if (l.unitsPerDay !== undefined) {
    const u = l.unitsPerDay;
    if (!isObject(u) || typeof u.unit !== 'string' || !u.unit || u.unit.length > 50) bad('limits.unitsPerDay is { amount, unit }');
    limits.unitsPerDay = { amount: int((u as Record<string, unknown>).amount, 'limits.unitsPerDay.amount', 1_000_000_000), unit: (u as Record<string, unknown>).unit as string };
  }
  if (l.sharedAcrossModels !== undefined) {
    if (typeof l.sharedAcrossModels !== 'boolean') bad('limits.sharedAcrossModels is true or false');
    limits.sharedAcrossModels = l.sharedAcrossModels as boolean;
  }

  const model: FreeModel = {
    provider: text('provider', 50),
    model: text('model'),
    name: text('name'),
    qualityRank: int(raw.qualityRank, 'qualityRank', 100),
    speedRank: int(raw.speedRank, 'speedRank', 100),
    contextTokens: int(raw.contextTokens, 'contextTokens', 100_000_000),
    tools: bool('tools'),
    vision: bool('vision'),
    tier,
    limits,
    checkedOn,
    source,
    limitsChecked: bool('limitsChecked'),
  };
  if (raw.notes !== undefined) model.notes = text('notes', 500);
  return model;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export type FreeListSource = 'built-in' | 'saved' | 'hosted';

export interface FreeModelListOptions {
  /** Where to fetch the signed list; false never fetches (default: FREE_LIST_URL) */
  url?: string | false;
  /** The last good list is kept here and read at start */
  cachePath?: string;
  keys?: Readonly<Record<string, string>>;
  fetch?: typeof fetch;
  /** Between fetches (default: 12 hours, give or take a tenth) */
  intervalMs?: number;
  /** From the first free request to the first fetch (default: 5 seconds) */
  firstDelayMs?: number;
  now?: () => number;
  /** Called when a newer list is put in use */
  onUpdate?: (info: FreeListInfo) => void;
  /** Called when a fetched or saved list is refused (it is never used) */
  onRefused?: (reason: string) => void;
}

export interface FreeListInfo {
  source: FreeListSource;
  issuedAt: string;
  models: number;
}

/** The free model list in use: the built-in one, or a newer signed one from Kernova Cloud */
export class FreeModelList {
  private current: readonly FreeModel[] = FREE_MODELS;
  private issuedAt = BUILT_IN_ISSUED_AT;
  private source: FreeListSource = 'built-in';
  private etag?: string;
  private timer?: ReturnType<typeof setTimeout>;
  private started = false;
  private readonly options: FreeModelListOptions;

  constructor(options: FreeModelListOptions = {}) {
    this.options = options;
    if (options.cachePath) {
      try {
        this.apply(JSON.parse(readFileSync(options.cachePath, 'utf8')), 'saved');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') options.onRefused?.(`saved list: ${(error as Error).message}`);
      }
    }
  }

  /** The models to choose from. The first call starts the twice-daily updates */
  models(): readonly FreeModel[] {
    this.start();
    return this.current;
  }

  info(): FreeListInfo {
    return { source: this.source, issuedAt: this.issuedAt, models: this.current.length };
  }

  /**
   * Puts a signed list in use when it is newer than the one in use; returns whether it did.
   * Throws FreeListError when the list is bad, and nothing changes.
   */
  apply(file: unknown, source: Exclude<FreeListSource, 'built-in'> = 'hosted'): boolean {
    const opened = openFreeList(file, this.options.keys);
    const at = Date.parse(opened.issuedAt);
    if (at > this.now() + MAX_AHEAD_MS) throw new FreeListError('issuedAt is in the future');
    if (at <= Date.parse(this.issuedAt)) return false;
    this.current = Object.freeze(opened.models);
    this.issuedAt = opened.issuedAt;
    this.source = source;
    if (source === 'hosted') this.save(file);
    this.options.onUpdate?.(this.info());
    return true;
  }

  /** Fetches the hosted list once. A failed fetch or a bad list keeps the list in use */
  async update(): Promise<'updated' | 'unchanged' | 'failed'> {
    const url = this.options.url === undefined ? FREE_LIST_URL : this.options.url;
    if (!url) return 'unchanged';
    try {
      const res = await (this.options.fetch ?? fetch)(url, {
        headers: { accept: 'application/json', ...(this.etag && { 'if-none-match': this.etag }) },
        signal: AbortSignal.timeout(15_000),
      });
      if (res.status === 304) return 'unchanged';
      if (!res.ok) return 'failed';
      const text = await res.text();
      if (text.length > MAX_BYTES * 1.5) throw new FreeListError('too large');
      const changed = this.apply(JSON.parse(text), 'hosted');
      this.etag = res.headers.get('etag') ?? undefined;
      return changed ? 'updated' : 'unchanged';
    } catch (error) {
      if (error instanceof FreeListError || error instanceof SyntaxError) this.options.onRefused?.(`hosted list: ${error.message}`);
      return 'failed';
    }
  }

  /** Starts the twice-daily updates (models() does this on its first call) */
  start(): void {
    if (this.started || this.options.url === false) return;
    this.started = true;
    this.schedule(this.options.firstDelayMs ?? 5_000);
  }

  close(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.started = false;
  }

  private schedule(delay: number): void {
    this.timer = setTimeout(() => {
      void this.update().finally(() => {
        if (!this.started) return;
        const every = this.options.intervalMs ?? TWELVE_HOURS;
        this.schedule(every * (0.9 + Math.random() * 0.2));
      });
    }, delay);
    this.timer.unref?.();
  }

  private save(file: unknown): void {
    const path = this.options.cachePath;
    if (!path) return;
    try {
      mkdirSync(dirname(path), { recursive: true });
      const temp = `${path}.${process.pid}.tmp`;
      writeFileSync(temp, JSON.stringify(file));
      renameSync(temp, path);
    } catch {
      // Not saved: the list is still used until the app stops
    }
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }
}
