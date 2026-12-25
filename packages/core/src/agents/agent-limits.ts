/**
 * An agent's limits: how long one intent may take in it (`config.timeoutMs`), and how often a
 * model call that failed for a passing reason is tried again (`config.retries`).
 *
 * A retry happens only after the model router has already tried every model in the chain, and
 * only when every failure was one that passes (rate limit, server error, timeout, network). Bad
 * keys, used-up quotas and rejected requests are not retried: trying again gives the same answer.
 * Tool calls are never repeated.
 */
import { classifyModelError, ModelFailoverError, type FailureKind } from '../models/failover.js';
import { BudgetExceededError } from '../governance/budget-manager.js';

/** One intent's longest time in an agent, unless the agent sets its own */
export const DEFAULT_AGENT_TIMEOUT_MS = 120_000;
/** Attempts of a model call, counting the first (so one retry), unless the agent sets its own */
export const DEFAULT_MODEL_ATTEMPTS = 2;
/** Wait before the first retry; it doubles for each one after */
export const DEFAULT_RETRY_BACKOFF_MS = 1_000;
/** The longest wait between two attempts */
const MAX_BACKOFF_MS = 30_000;

const PASSING = new Set<FailureKind>(['rate_limit', 'server', 'timeout', 'network']);

export interface RetryPolicy {
  maxAttempts: number;
  backoffMs: number;
}

/** The agent's retry policy with the defaults filled in, and bad values made safe */
export function retryPolicy(retries: Partial<RetryPolicy> | undefined): RetryPolicy {
  const attempts = retries?.maxAttempts;
  const backoff = retries?.backoffMs;
  return {
    maxAttempts: Number.isInteger(attempts) && (attempts as number) >= 1 ? (attempts as number) : DEFAULT_MODEL_ATTEMPTS,
    backoffMs: typeof backoff === 'number' && backoff >= 0 ? backoff : DEFAULT_RETRY_BACKOFF_MS,
  };
}

/** The agent's timeout with the default filled in: 0 means none */
export function agentTimeoutMs(timeoutMs: number | undefined): number {
  if (timeoutMs === undefined) return DEFAULT_AGENT_TIMEOUT_MS;
  return Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 0;
}

/** A streamed reply failed after some of it was already sent: trying again would send it twice */
export class StreamInterruptedError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = 'StreamInterruptedError';
  }
}

/** Whether trying the same model call again later could work */
export function isPassingModelFailure(error: unknown): boolean {
  if (error instanceof StreamInterruptedError) return false;
  // A budget stop doesn't pass with a pause: the limit is still there
  if (error instanceof BudgetExceededError) return false;
  if (error instanceof ModelFailoverError) {
    return error.attempts.length > 0 && error.attempts.every(a => PASSING.has(a.kind));
  }
  return PASSING.has(classifyModelError(error).kind);
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * Runs a model call, and again after a pause while it fails for a passing reason, up to the
 * policy's attempts. Any other failure, or the last one, is thrown as it is.
 */
export async function withModelRetries<T>(
  call: () => Promise<T>,
  policy: RetryPolicy,
  onRetry?: (attempt: number, error: unknown, waitMs: number) => void,
  wait: (ms: number) => Promise<void> = sleep,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await call();
    } catch (error) {
      if (attempt >= policy.maxAttempts || !isPassingModelFailure(error)) throw error;
      const waitMs = Math.min(policy.backoffMs * 2 ** (attempt - 1), MAX_BACKOFF_MS);
      onRetry?.(attempt, error, waitMs);
      await wait(waitMs);
    }
  }
}

/** An intent took longer than its agent allows */
export class AgentTimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(agentName: string, timeoutMs: number) {
    super(`Agent "${agentName}" timed out after ${timeoutMs} ms`);
    this.name = 'AgentTimeoutError';
    this.timeoutMs = timeoutMs;
  }
}

/** The work's result, or an AgentTimeoutError once `timeoutMs` passes (0: no limit) */
export async function withAgentTimeout<T>(work: Promise<T>, timeoutMs: number, agentName: string): Promise<T> {
  if (timeoutMs <= 0) return work;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new AgentTimeoutError(agentName, timeoutMs)), timeoutMs);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
