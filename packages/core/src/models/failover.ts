/**
 * Failover between models: why a model call failed, how long to avoid that model or provider,
 * and the error to report when every model in a chain failed.
 *
 * The rules follow what each failure means for the next request:
 * - a bad key or a used-up quota won't fix itself soon: the whole provider waits (minutes)
 * - a rate limit is per model: that model waits for Retry-After, or an escalating pause
 * - server errors, timeouts, and connection failures are usually brief: short pauses
 * - a request the model rejected (too long, unsupported option) says nothing about the next
 *   request, so nothing waits; the chain just moves on
 *
 * Inspired by FreeLLMAPI's failure classification (MIT, github.com/tashfeenahmed/freellmapi).
 */

export interface ModelTarget {
  provider: string;
  /** Empty means the provider's default model */
  model: string;
}

export type FailureKind =
  | 'auth'          // 401: bad or revoked key
  | 'forbidden'     // 403: this key can't use this model
  | 'quota'         // 402, or 429 for a used-up quota or billing limit
  | 'rate_limit'    // 429: too many requests for now
  | 'not_found'     // 404: no such model
  | 'request'       // 400/413/422: the model rejected this request
  | 'server'        // 5xx
  | 'timeout'       // the provider took too long
  | 'network'       // couldn't connect
  | 'unavailable'   // provider not registered or not set up
  | 'unknown';

export interface ModelFailure {
  kind: FailureKind;
  message: string;
  status?: number;
  retryAfterMs?: number;
}

/** What a failure pauses, and for how long (0: nothing) */
const POLICY: Record<FailureKind, { scope: 'provider' | 'model'; ms: number }> = {
  auth: { scope: 'provider', ms: 10 * 60_000 },
  forbidden: { scope: 'model', ms: 30 * 60_000 },
  quota: { scope: 'provider', ms: 60 * 60_000 },
  rate_limit: { scope: 'model', ms: 30_000 },
  not_found: { scope: 'model', ms: 30 * 60_000 },
  request: { scope: 'model', ms: 0 },
  server: { scope: 'provider', ms: 20_000 },
  timeout: { scope: 'model', ms: 30_000 },
  network: { scope: 'provider', ms: 15_000 },
  unavailable: { scope: 'provider', ms: 0 },
  unknown: { scope: 'model', ms: 0 },
};

/** Failures whose pause is short enough that a paused model is still worth a last-resort try */
const TRANSIENT = new Set<FailureKind>(['rate_limit', 'server', 'timeout', 'network']);

const MAX_RATE_LIMIT_PAUSE_MS = 10 * 60_000;
const MAX_QUOTA_PAUSE_MS = 24 * 60 * 60_000;

const QUOTA_PATTERN = /insufficient_quota|quota|billing|credit|exceeded your current|per day|daily limit|monthly limit|spend limit|payment/i;

/** Why a model call failed */
export function classifyModelError(error: unknown): ModelFailure {
  const err = error as { status?: unknown; retryAfterMs?: unknown; code?: unknown; name?: unknown; message?: unknown; cause?: unknown };
  const message = typeof err?.message === 'string' ? err.message : String(error);
  const status = typeof err?.status === 'number' ? err.status : statusInMessage(message);
  const retryAfterMs = typeof err?.retryAfterMs === 'number' ? err.retryAfterMs : undefined;
  const code = typeof err?.code === 'string' ? err.code : '';
  const base = { message, ...(status !== undefined && { status }), ...(retryAfterMs !== undefined && { retryAfterMs }) };

  if (status !== undefined) {
    if (status === 401) return { kind: 'auth', ...base };
    if (status === 403) return { kind: 'forbidden', ...base };
    if (status === 402) return { kind: 'quota', ...base };
    if (status === 429) return { kind: QUOTA_PATTERN.test(`${code} ${message}`) ? 'quota' : 'rate_limit', ...base };
    if (status === 404) return { kind: 'not_found', ...base };
    if (status === 408) return { kind: 'timeout', ...base };
    if (status >= 500) return { kind: 'server', ...base };
    if (status >= 400) return { kind: 'request', ...base };
  }

  const name = typeof err?.name === 'string' ? err.name : '';
  const cause = (err?.cause as { code?: unknown } | undefined)?.code;
  if (name === 'AbortError' || name === 'TimeoutError' || /timed? ?out|aborted/i.test(message)) {
    return { kind: 'timeout', ...base };
  }
  if (/fetch failed|ECONNREFUSED|ENOTFOUND|ECONNRESET|EAI_AGAIN|EHOSTUNREACH|socket hang up|network|couldn't connect|cannot connect/i.test(`${message} ${String(cause ?? '')}`)) {
    return { kind: 'network', ...base };
  }
  if (/not (registered|available|configured)|API key not configured|isn't set up/i.test(message)) {
    return { kind: 'unavailable', ...base };
  }
  return { kind: 'unknown', ...base };
}

/** "OpenAI API error (429): ..." → 429 */
function statusInMessage(message: string): number | undefined {
  const match = message.match(/\((\d{3})\)/);
  return match ? Number(match[1]) : undefined;
}

interface Pause {
  untilMs: number;
  kind: FailureKind;
  reason: string;
  /** Rate limits in a row, for the escalating pause */
  strikes: number;
}

/** Which models and providers are paused after failures, and until when */
export class CooldownTracker {
  private pauses = new Map<string, Pause>();

  constructor(private readonly now: () => number = Date.now) {}

  /** The pause covering this target (its model, or its whole provider), if any */
  pauseFor(target: ModelTarget): Pause | undefined {
    const time = this.now();
    let found: Pause | undefined;
    for (const key of [providerKey(target), modelKey(target)]) {
      const pause = this.pauses.get(key);
      if (!pause) continue;
      if (pause.untilMs <= time) continue;
      if (!found || pause.untilMs > found.untilMs) found = pause;
    }
    return found;
  }

  /** Records a failure and returns how long the target is paused (0: not paused) */
  record(target: ModelTarget, failure: ModelFailure): number {
    const policy = POLICY[failure.kind];
    if (policy.ms === 0) return 0;

    const key = policy.scope === 'provider' ? providerKey(target) : modelKey(target);
    const time = this.now();
    const previous = this.pauses.get(key);
    // A failure soon after the last pause ended counts as another strike
    const strikes = previous && time - previous.untilMs < 10 * 60_000 && previous.kind === failure.kind
      ? previous.strikes + 1
      : 1;

    let ms = policy.ms;
    if (failure.kind === 'rate_limit') {
      ms = failure.retryAfterMs ?? policy.ms * 2 ** (strikes - 1);
      ms = Math.min(ms, MAX_RATE_LIMIT_PAUSE_MS);
    } else if (failure.kind === 'quota' && failure.retryAfterMs !== undefined) {
      ms = Math.min(Math.max(ms, failure.retryAfterMs), MAX_QUOTA_PAUSE_MS);
    }

    this.pauses.set(key, { untilMs: time + ms, kind: failure.kind, reason: shorten(failure.message), strikes });
    return ms;
  }

  /** A target answered: lift its pauses */
  succeeded(target: ModelTarget): void {
    this.pauses.delete(modelKey(target));
    this.pauses.delete(providerKey(target));
  }

  /** Current pauses, for status pages and diagnostics */
  list(): Array<{ target: string; kind: FailureKind; reason: string; resumesInMs: number }> {
    const time = this.now();
    return [...this.pauses.entries()]
      .filter(([, pause]) => pause.untilMs > time)
      .map(([target, pause]) => ({ target, kind: pause.kind, reason: pause.reason, resumesInMs: pause.untilMs - time }));
  }

  clear(): void {
    this.pauses.clear();
  }

  /**
   * The order to try candidates in: those not paused first, in chain order; then, as a last
   * resort, those paused for a brief reason (soonest to resume first). Ones paused for lasting
   * reasons (bad key, used-up quota, missing model) are skipped and reported.
   */
  order<T extends ModelTarget>(candidates: T[]): { tryOrder: T[]; skipped: Array<{ target: T; pause: Pause }> } {
    const ready: T[] = [];
    const brief: Array<{ target: T; pause: Pause }> = [];
    const skipped: Array<{ target: T; pause: Pause }> = [];
    for (const target of candidates) {
      const pause = this.pauseFor(target);
      if (!pause) ready.push(target);
      else if (TRANSIENT.has(pause.kind)) brief.push({ target, pause });
      else skipped.push({ target, pause });
    }
    brief.sort((a, b) => a.pause.untilMs - b.pause.untilMs);
    return { tryOrder: [...ready, ...brief.map(b => b.target)], skipped };
  }
}

export interface FailoverAttempt extends ModelTarget {
  kind: FailureKind;
  message: string;
  /** HTTP status of the failure, when there was one */
  status?: number;
  /** Not tried: paused, or the provider isn't set up */
  skipped?: boolean;
  /** How long the target is paused after this failure */
  pausedForMs?: number;
}

/** Every model in the chain failed; `attempts` says what happened with each */
export class ModelFailoverError extends Error {
  readonly attempts: FailoverAttempt[];
  /** HTTP status of the last real failure, when there was one */
  readonly status?: number;

  constructor(attempts: FailoverAttempt[], status?: number) {
    super(describeExhaustion(attempts));
    this.name = 'ModelFailoverError';
    this.attempts = attempts;
    if (status !== undefined) this.status = status;
  }
}

/** "All 3 models failed. openai/gpt-5.2: rate limited (…); freellmapi/auto: couldn't connect (…). Try again in about 30s." */
export function describeExhaustion(attempts: FailoverAttempt[]): string {
  const lines = attempts.map(a => `${label(a)}: ${a.skipped ? `skipped, ${KIND_TEXT[a.kind]}` : KIND_TEXT[a.kind]} (${shorten(a.message, 160)})`);
  const waits = attempts.map(a => a.pausedForMs).filter((ms): ms is number => typeof ms === 'number' && ms > 0);
  const hint = waits.length ? ` Try again in about ${formatDuration(Math.min(...waits))}.` : '';
  const keyless = attempts.length > 0 && attempts.every(a => KEYLESS.has(a.provider)) ? ` ${KEYLESS_HINT}` : '';
  return `All ${attempts.length} models failed. ${lines.join('; ')}.${hint}${keyless}`;
}

/** Providers that answer with no key: a small allowance per internet address, or a queue */
const KEYLESS = new Set(['llm7', 'aihorde']);

/** What to do when only the keyless free models were there to try */
export const KEYLESS_HINT = 'Only the keyless free models were available, and they are shared and limited. For steady answers, add a free key to .env.local (GROQ_API_KEY or GEMINI_API_KEY): `kernova models free` lists them.';

const KIND_TEXT: Record<FailureKind, string> = {
  auth: 'API key rejected',
  forbidden: 'not allowed for this key',
  quota: 'quota or billing limit reached',
  rate_limit: 'rate limited',
  not_found: 'model not found',
  request: 'request rejected',
  server: 'provider error',
  timeout: 'timed out',
  network: "couldn't connect",
  unavailable: 'not set up',
  unknown: 'failed',
};

export function label(target: ModelTarget): string {
  return target.model ? `${target.provider}/${target.model}` : target.provider;
}

function providerKey(target: ModelTarget): string {
  return `${target.provider}/*`;
}

function modelKey(target: ModelTarget): string {
  return `${target.provider}/${target.model}`;
}

function shorten(text: string, max = 200): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function formatDuration(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  if (seconds < 90) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 90 ? `${minutes} min` : `${Math.round(minutes / 60)} h`;
}
