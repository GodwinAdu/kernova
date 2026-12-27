/**
 * Choosing among free models (F3 of docs/free-models-plan.md).
 *
 * Each free model gets a score in [0, 1] from three things, weighted by the profile:
 * - reliability: learned from its answers and failures. It's drawn from a Beta distribution
 *   (Thompson sampling), so a model that failed a few times still gets tried now and then and
 *   can win its place back. Old results count for less as time passes.
 * - speed: measured tokens per second once it has answered, until then its speed rank
 * - strength: its quality rank among the models being compared
 * Two guards then lower it: as the model nears its tightest free limit (headroom), and while it
 * keeps returning rate limits (a penalty that wears off).
 *
 * Degraded mode: when most recent calls failed, across at least two providers, choosing stops
 * exploring (reliability is its expected value, and weighs most), and providers that answered
 * lately go first.
 *
 * The scoring is FreeLLMAPI's (scoring.ts, MIT, Copyright (c) 2026 Tashfeen Ahmed,
 * github.com/tashfeenahmed/freellmapi; see THIRD_PARTY_NOTICES.md), with one change: a model
 * not seen yet starts as mostly reliable (Beta(4, 1)) rather than a coin toss (Beta(1, 1)), so
 * a new app starts with the strongest models rather than a random one.
 */

import type { FailureKind } from './failover.js';
import type { FreeModel, FreeProfile } from './free-catalog.js';

export interface ScoreWeights {
  reliability: number;
  speed: number;
  strength: number;
}

/** FreeLLMAPI's presets: smart = "smartest", fast = "fastest", tools = "balanced" */
export const PROFILE_WEIGHTS: Record<FreeProfile, ScoreWeights> = {
  smart: { reliability: 0.35, speed: 0.1, strength: 0.55 },
  fast: { reliability: 0.35, speed: 0.55, strength: 0.1 },
  tools: { reliability: 0.5, speed: 0.25, strength: 0.25 },
  vision: { reliability: 0.35, speed: 0.1, strength: 0.55 },
};
/** In degraded mode: "reliable" */
export const DEGRADED_WEIGHTS: ScoreWeights = { reliability: 0.7, speed: 0.15, strength: 0.15 };

/** A model not seen yet: about 80% reliable */
const PRIOR_SUCCESS = 4;
const PRIOR_FAILURE = 1;
/** Results lose half their weight every 30 minutes */
const HALF_LIFE_MS = 30 * 60_000;

/** Tokens a second at which throughput scores about 0.63 */
const SPEED_SCALE_TOK_S = 60;

/** Headroom: the score starts to fall when 20% of the tightest limit is left, down to 10% of it */
const HEADROOM_RAMP_START = 0.2;
const HEADROOM_FLOOR = 0.1;

/** Rate-limit penalty: up to 10, each 429 adds 2, one wears off a minute; at most 60% off */
const MAX_PENALTY = 10;
const PENALTY_PER_RATE_LIMIT = 2;
const PENALTY_DECAY_PER_MS = 1 / 60_000;
const RATE_LIMIT_MAX_DAMP = 0.6;

/** Degraded mode looks at the last two minutes: 6+ calls, 60%+ failed, 2+ providers failing */
const DEGRADED_WINDOW_MS = 2 * 60_000;
const DEGRADED_MIN_CALLS = 6;
const DEGRADED_FAILURE_RATE = 0.6;

interface ModelStats {
  successes: number;
  failures: number;
  updatedAt: number;
  penalty: number;
  penaltyAt: number;
  /** Measured throughput, a moving average (0: not measured yet) */
  tokensPerSecond: number;
}

export interface ScoreOptions {
  profile?: FreeProfile;
  /** How much of its tightest limit each model has used (0..1), or null when unknown */
  usedFraction?: (model: FreeModel) => number | null;
  /** Random numbers for sampling (tests); default Math.random */
  random?: () => number;
}

export interface FreeScorerOptions {
  now?: () => number;
}

/** What a model's score is made of (for `kernova models free` and tests) */
export interface ScoreParts {
  reliability: number;
  speed: number;
  strength: number;
  headroom: number;
  rateLimit: number;
  score: number;
}

export class FreeScorer {
  private readonly stats = new Map<string, ModelStats>();
  private readonly recent: Array<{ at: number; provider: string; ok: boolean }> = [];
  private readonly clock: () => number;

  constructor(options: FreeScorerOptions = {}) {
    this.clock = options.now ?? Date.now;
  }

  /** A model answered: `latencyMs` and `completionTokens` measure its speed */
  succeeded(model: Pick<FreeModel, 'provider' | 'model'>, measure: { latencyMs?: number; completionTokens?: number } = {}): void {
    const stats = this.decayed(model);
    stats.successes += 1;
    if (measure.latencyMs && measure.latencyMs > 0 && measure.completionTokens && measure.completionTokens > 0) {
      const tps = measure.completionTokens / (measure.latencyMs / 1000);
      stats.tokensPerSecond = stats.tokensPerSecond ? stats.tokensPerSecond * 0.7 + tps * 0.3 : tps;
    }
    this.note(model.provider, true);
  }

  /** A model failed. Requests it rejected (bad input) say nothing about it and aren't counted */
  failed(model: Pick<FreeModel, 'provider' | 'model'>, kind: FailureKind): void {
    if (kind === 'request') return;
    const stats = this.decayed(model);
    stats.failures += 1;
    if (kind === 'rate_limit') {
      stats.penalty = Math.min(MAX_PENALTY, this.penaltyNow(stats) + PENALTY_PER_RATE_LIMIT);
      stats.penaltyAt = this.clock();
    }
    this.note(model.provider, false);
  }

  /** Most recent calls are failing, across providers: choose by reliability, explore no more */
  degraded(): boolean {
    const since = this.clock() - DEGRADED_WINDOW_MS;
    const calls = this.recent.filter(r => r.at >= since);
    if (calls.length < DEGRADED_MIN_CALLS) return false;
    const failures = calls.filter(r => !r.ok);
    const failingProviders = new Set(failures.map(r => r.provider));
    return failures.length / calls.length >= DEGRADED_FAILURE_RATE && failingProviders.size >= 2;
  }

  /** Providers that answered in the last two minutes */
  answering(): Set<string> {
    const since = this.clock() - DEGRADED_WINDOW_MS;
    return new Set(this.recent.filter(r => r.at >= since && r.ok).map(r => r.provider));
  }

  /** The parts of each model's score, compared with the others in `models` */
  parts(models: readonly FreeModel[], options: ScoreOptions & { sample?: boolean } = {}): ScoreParts[] {
    const degraded = this.degraded();
    const weights = degraded ? DEGRADED_WEIGHTS : PROFILE_WEIGHTS[options.profile ?? 'smart'];
    const sample = options.sample !== false && !degraded;
    const random = options.random ?? Math.random;
    const ranks = models.map(m => m.qualityRank);
    const best = Math.min(...ranks);
    const worst = Math.max(...ranks);
    return models.map(m => {
      const stats = this.peek(m);
      const alpha = stats.successes + PRIOR_SUCCESS;
      const beta = stats.failures + PRIOR_FAILURE;
      const reliability = sample ? sampleBeta(alpha, beta, random) : alpha / (alpha + beta);
      const speed = stats.tokensPerSecond > 0
        ? 1 - Math.exp(-stats.tokensPerSecond / SPEED_SCALE_TOK_S)
        // Until measured: rank 1 → 0.9, each rank lower 0.15 less
        : Math.max(0.2, 0.9 - (m.speedRank - 1) * 0.15);
      const strength = worst > best ? (worst - m.qualityRank) / (worst - best) : 1;
      const headroom = headroomFactor(options.usedFraction?.(m) ?? null);
      const rateLimit = 1 - (this.penaltyNow(stats) / MAX_PENALTY) * RATE_LIMIT_MAX_DAMP;
      const total = weights.reliability + weights.speed + weights.strength;
      const base = (weights.reliability * reliability + weights.speed * speed + weights.strength * strength) / total;
      return { reliability, speed, strength, headroom, rateLimit, score: base * headroom * rateLimit };
    });
  }

  /**
   * `models` best first: lasting free tiers before trials, then by score. In degraded mode,
   * providers that answered lately come first.
   */
  order(models: readonly FreeModel[], options: ScoreOptions & { sample?: boolean } = {}): FreeModel[] {
    if (models.length < 2) return [...models];
    const scores = this.parts(models, options).map(p => p.score);
    const answering = this.degraded() ? this.answering() : undefined;
    return models
      .map((m, i) => ({ m, score: scores[i], up: answering ? answering.has(m.provider) : true }))
      .sort((a, b) =>
        (a.m.tier === b.m.tier ? 0 : a.m.tier === 'free' ? -1 : 1)
        || Number(b.up) - Number(a.up)
        || b.score - a.score)
      .map(x => x.m);
  }

  private key(model: Pick<FreeModel, 'provider' | 'model'>): string {
    return `${model.provider}/${model.model}`;
  }

  /** The model's stats with old results worn down to now (stored) */
  private decayed(model: Pick<FreeModel, 'provider' | 'model'>): ModelStats {
    const stats = this.peek(model);
    this.stats.set(this.key(model), stats);
    return stats;
  }

  /** The model's stats with old results worn down to now (not stored) */
  private peek(model: Pick<FreeModel, 'provider' | 'model'>): ModelStats {
    const now = this.clock();
    const found = this.stats.get(this.key(model));
    if (!found) return { successes: 0, failures: 0, updatedAt: now, penalty: 0, penaltyAt: now, tokensPerSecond: 0 };
    const factor = 0.5 ** ((now - found.updatedAt) / HALF_LIFE_MS);
    return { ...found, successes: found.successes * factor, failures: found.failures * factor, updatedAt: now };
  }

  private penaltyNow(stats: ModelStats): number {
    return Math.max(0, stats.penalty - (this.clock() - stats.penaltyAt) * PENALTY_DECAY_PER_MS);
  }

  private note(provider: string, ok: boolean): void {
    const now = this.clock();
    this.recent.push({ at: now, provider, ok });
    const since = now - DEGRADED_WINDOW_MS;
    while (this.recent.length && (this.recent[0].at < since || this.recent.length > 500)) this.recent.shift();
  }
}

/** 1 while more than 20% of the tightest limit is left, then down to 0.1 as it runs out */
export function headroomFactor(usedFraction: number | null): number {
  if (usedFraction === null || !Number.isFinite(usedFraction)) return 1;
  const remaining = Math.max(0, Math.min(1, 1 - usedFraction));
  if (remaining >= HEADROOM_RAMP_START) return 1;
  return HEADROOM_FLOOR + (1 - HEADROOM_FLOOR) * (remaining / HEADROOM_RAMP_START);
}

// Beta sampling from two Gamma draws (Marsaglia & Tsang)

function randomNormal(random: () => number): number {
  const u1 = random() || Number.EPSILON;
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * random());
}

function sampleGamma(shape: number, random: () => number): number {
  if (shape < 1) return sampleGamma(shape + 1, random) * Math.pow(random() || Number.EPSILON, 1 / shape);
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (let tries = 0; tries < 1000; tries++) {
    let x: number;
    let v: number;
    do {
      x = randomNormal(random);
      v = 1 + c * x;
    } while (v <= 0);
    v = v ** 3;
    const u = random();
    if (u < 1 - 0.0331 * x ** 4) return d * v;
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
  return shape;
}

export function sampleBeta(alpha: number, beta: number, random: () => number = Math.random): number {
  const x = sampleGamma(alpha, random);
  const y = sampleGamma(beta, random);
  const sum = x + y;
  return sum > 0 ? x / sum : 0.5;
}
