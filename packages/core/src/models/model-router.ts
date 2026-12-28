/**
 * Kernova Model Router
 * 
 * The intelligence layer that decides which model provider handles a request.
 * Supports:
 * - Default provider selection
 * - Failover chains: when a model fails (rate limit, outage, bad key, …) the next model in its
 *   chain answers, for complete() and stream() alike; failing models and providers are paused
 *   for a while according to why they failed (see failover.ts)
 * - Purpose-based routing (use different models for different tasks)
 * - Token tracking across all requests
 */

import type {
  CompletionRequest,
  CompletionResponse,
  KernovaEvent,
  ModelInfo,
  ModelProviderId,
  ModelRoutingConfig,
  ModelPurpose,
  TokenUsage,
  StreamChunk,
  KernovaId,
} from '@kernova/types';
import { AsyncLocalStorage } from 'node:async_hooks';
import type {
  GeneratedImage,
  ImageRequest,
  MediaFeature,
  ModelProvider,
  SpeechAudio,
  SpeechRequest,
  Transcription,
  TranscriptionRequest,
} from './provider.js';
import { EventBus } from '../events/event-bus.js';
import { generateId, now } from '../utils.js';
import { estimateCostUsd } from '../governance/budget-manager.js';
import {
  classifyModelError,
  CooldownTracker,
  label,
  ModelFailoverError,
  type FailoverAttempt,
  type FailureKind,
  type ModelTarget,
} from './failover.js';
import { FREE_PROVIDER, freeChain, needsOf, NoFreeModelError, parseFreeProfile, type FreeModel, type FreeProfile } from './free-catalog.js';
import { FreeModelList } from './free-list.js';
import { FreeUsageTracker } from './free-usage.js';
import { FreeScorer } from './free-scoring.js';
import { KeyPoolProvider } from './key-pool.js';
import { InMemoryEmbeddingChoiceStore, type EmbeddingChoiceStore } from './embedding-choice.js';
import { assembleStream, cacheKey, isCacheable, replayAsStream, ResponseCache, type ResponseCacheStats } from './response-cache.js';
import { responseHeaders } from './http.js';
import {
  BrokenToolCallError,
  couldStartLikeJsonCall,
  indexOfToolCallMarker,
  partialMarkerTail,
  rescueToolCalls,
  startsLikeJsonCall,
} from './tool-call-rescue.js';

/** A model to try; `free` when it came from a `free` target, so its free allowance is counted */
/** `standIn`: a free model answering for a paid one */
type Candidate = ModelTarget & { free?: FreeModel; promptTokens?: number; standIn?: boolean };

/** The conversation the model calls running now belong to (ModelRouter.inThread) */
const threadScope = new AsyncLocalStorage<string>();

/** How long a thread stays on the free model that last answered it */
const STICKY_MS = 30 * 60_000;
/** A free model paused this long by rate limits is checked early, every 30 seconds, up to 5 times */
const PROBE_AFTER_MS = 60_000;
const PROBE_EVERY_MS = 30_000;
const PROBE_TRIES = 5;

/** A ModelRouter.measureUsage() scope: its usage totals, and what it checks before each model call */
interface UsageScope {
  usage: TokenUsage;
  beforeCall?: (spent: TokenUsage) => void;
}
/** The measureUsage() scopes a model call is running in (outermost first) */
const usageScope = new AsyncLocalStorage<UsageScope[]>();

export interface MeasureUsageOptions {
  /** The totals to add to (the caller keeps them, even if `fn` throws). Default: new ones */
  usage?: TokenUsage;
  /**
   * Called before each model call in the scope with what it has used so far: throwing stops the
   * call (a budget, kernel.ts). Not called for embeddings
   */
  beforeCall?: (spent: TokenUsage) => void;
}

export interface ModelRouterConfig {
  routing: ModelRoutingConfig;
  providers: ModelProvider[];
  eventBus?: EventBus;
  /** Pause bookkeeping for failover (default: a new tracker; pass one to share or to test) */
  cooldowns?: CooldownTracker;
  /**
   * Counts free models' use against their free limits, so used-up ones are skipped (default: in
   * memory; the kernel keeps it in kernova.db)
   */
  freeUsage?: FreeUsageTracker;
  /** The free model list (default: the built-in one, never updated) */
  freeList?: FreeModelList;
  /** Free providers this app may use; restricted ones are left out in production unless named (default: all) */
  freeAllowed?: (provider: string) => boolean;
  /** Scores free models from their results, to choose among them (default: a new scorer) */
  freeScorer?: FreeScorer;
  /**
   * Check a free model early when rate limits have paused it for over a minute: a one-token
   * call every 30 seconds brings it back as soon as it answers (default: true)
   */
  recoveryChecks?: boolean;
  /** Random numbers for choosing among free models (tests) */
  random?: () => number;
  /**
   * Explore among free models: their reliability is sampled, so one that failed is tried again
   * now and then (default: true). False always orders them by their expected score
   */
  explore?: boolean;
  /** Which provider embeds, and where that choice is kept (ModelRouter.embed) */
  embedding?: EmbeddingConfig;
}

export interface EmbeddingConfig {
  /** Always embed with this provider (KERNOVA_EMBEDDING_PROVIDER). Default: the first one that can */
  provider?: ModelProviderId;
  /** Keeps the chosen model across restarts (default: in memory; the kernel keeps it in kernova.db) */
  store?: EmbeddingChoiceStore;
  /** Told when embeddings move to another model (default: console.warn) */
  onNotice?: (message: string) => void;
}

/**
 * Failures that mean a provider can't embed at all, so the next one is tried while choosing.
 * Others (rate limits, used-up quotas, outages) are waited out: another model's vectors wouldn't
 * match the ones already stored
 */
/** What each media call is, and the free keys that give it (ModelRouter.transcribe, speak, generateImage) */
const MEDIA: Record<MediaFeature, { method: 'transcribe' | 'speak' | 'generateImage'; doing: string; free: string }> = {
  transcription: {
    method: 'transcribe',
    doing: 'transcribe audio',
    free: 'a free Groq key (GROQ_API_KEY), or Cloudflare Workers AI (CLOUDFLARE_AI_API_TOKEN and CLOUDFLARE_ACCOUNT_ID)',
  },
  speech: { method: 'speak', doing: 'speak', free: 'a free Gemini key (GEMINI_API_KEY), or a Groq key (GROQ_API_KEY)' },
  images: { method: 'generateImage', doing: 'make images', free: 'Cloudflare Workers AI (CLOUDFLARE_AI_API_TOKEN and CLOUDFLARE_ACCOUNT_ID)' },
};

/** The free profile that fuses several models' answers (ModelRouter.fuse) */
const FUSION = 'fusion';
/** How many free models answer a fused request */
const FUSION_ANSWERS = 3;

const CANT_EMBED = new Set<FailureKind>(['auth', 'forbidden', 'not_found', 'request', 'unavailable', 'unknown']);

/** The judge's request: the conversation, then the answers to merge */
function judgeRequest(chain: CompletionRequest, answers: CompletionResponse[]): CompletionRequest {
  const listed = answers.map((a, i) => `<answer ${i + 1}>\n${a.content}\n</answer ${i + 1}>`).join('\n\n');
  return {
    ...chain,
    temperature: Math.min(chain.temperature ?? 0.2, 0.2),
    messages: [
      ...chain.messages,
      {
        role: 'user',
        content:
          `${answers.length} assistants answered the last message above, each on its own:\n\n${listed}\n\n` +
          'Write the single best answer to that message, as if answering it yourself: keep what is correct and useful ' +
          "in each, fix their mistakes, and leave out what is wrong. Don't mention the answers or that there were several.",
      },
    ],
  };
}

/** The fused answer, with every model's usage added up, and which models took part */
function withFusion(final: CompletionResponse, answers: CompletionResponse[], judge: CompletionResponse | undefined): CompletionResponse {
  const parts = judge ? [...answers, judge] : answers;
  const sum = (key: 'promptTokens' | 'completionTokens' | 'totalTokens') => parts.reduce((n, p) => n + (p.usage[key] ?? 0), 0);
  const cost = parts.reduce((n, p) => n + (p.usage.estimatedCostUsd ?? 0), 0);
  return {
    ...final,
    usage: { ...final.usage, promptTokens: sum('promptTokens'), completionTokens: sum('completionTokens'), totalTokens: sum('totalTokens'), estimatedCostUsd: cost },
    metadata: {
      ...final.metadata,
      fusion: { answers: answers.map(a => label(a)), ...(judge && { judge: label(judge) }) },
    },
  };
}

/** Any model without its own chain */
const ANY_MODEL = '*';

/** What the free models have done for an app (ModelRouter.freeReport) */
export interface FreeReport {
  /** The month counted, "YYYY-MM" (UTC) */
  month: string;
  /** Requests and tokens the free models served this month */
  requests: number;
  tokens: number;
  /** What those tokens would have cost on a paid model, in US dollars (estimate) */
  savedUsd: number;
  /** The paid price the estimate uses */
  costPerMillionTokens: number;
  /** Each free model this app can use */
  models: Array<{
    provider: string;
    model: string;
    name: string;
    tier: FreeModel['tier'];
    today: { requests: number; tokens: number };
    month: { requests: number; tokens: number };
    /** Its tightest limit used, 0 to 1 (null: no known limit) */
    usedFraction: number | null;
    /** The provider counts all its models together; today and month are the provider's */
    sharedLimits?: boolean;
    /** Skipped for now: it failed, was busy, or its free limit is used up. `until` is epoch ms */
    paused?: { reason: string; until: number };
  }>;
}

export class ModelRouter {
  private providers: Map<ModelProviderId, ModelProvider> = new Map();
  private routing: ModelRoutingConfig;
  private eventBus?: EventBus;

  /** Failover chains by "provider/model" ("provider/*" for any model of a provider, "*" for any) */
  private chains = new Map<string, ModelTarget[]>();

  /** Models and providers paused after failures */
  readonly cooldowns: CooldownTracker;

  /** Free models' use against their free limits */
  readonly freeUsage: FreeUsageTracker;
  readonly freeList: FreeModelList;
  private readonly freeAllowed: (provider: string) => boolean;

  /** Free models' scores, learned from their results */
  readonly freeScorer: FreeScorer;

  /** The free model each thread last got its answer from, and when */
  private readonly sticky = new Map<string, { provider: string; model: string; at: number }>();
  private readonly recoveryChecks: boolean;
  private readonly random?: () => number;
  private readonly explore: boolean;
  /** Early checks waiting to run, by "provider/model" */
  private readonly probes = new Map<string, ReturnType<typeof setTimeout>>();

  private readonly embedding: Required<Omit<EmbeddingConfig, 'provider'>> & Pick<EmbeddingConfig, 'provider'>;
  /** The provider that embeds for the rest of this process, once one has */
  private embedder?: ModelProvider;
  /** Advanced when failover chains change (setFallbacks), so the response cache doesn't reuse answers from the old ones */
  private chainsGeneration = 0;
  /** Answers kept for identical low-temperature requests (routing.cache), when on */
  private readonly responseCache?: ResponseCache;
  /** The first embedding while it chooses the provider: others wait for it, so only one is chosen */
  private choosingEmbedder?: Promise<unknown>;

  /** Cumulative token usage across all requests */
  private totalUsage: TokenUsage = {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    estimatedCostUsd: 0,
  };

  /** Total requests processed */
  private requestCount = 0;

  constructor(config: ModelRouterConfig) {
    this.routing = config.routing;
    this.eventBus = config.eventBus;
    this.cooldowns = config.cooldowns ?? new CooldownTracker();
    this.freeUsage = config.freeUsage ?? new FreeUsageTracker();
    this.freeList = config.freeList ?? new FreeModelList({ url: false });
    this.freeAllowed = config.freeAllowed ?? (() => true);
    this.freeScorer = config.freeScorer ?? new FreeScorer();
    this.recoveryChecks = config.recoveryChecks !== false;
    const cache = config.routing.cache;
    if (cache) this.responseCache = new ResponseCache(cache === true ? {} : cache);
    this.embedding = {
      provider: config.embedding?.provider,
      store: config.embedding?.store ?? new InMemoryEmbeddingChoiceStore(),
      onNotice: config.embedding?.onNotice ?? (message => console.warn(message)),
    };
    this.random = config.random;
    this.explore = config.explore !== false;

    for (const provider of config.providers) {
      this.providers.set(provider.id, provider);
    }

    if (config.routing.fallbacks?.length) this.setFallbacks(config.routing.default, config.routing.fallbacks);
    // The older single `fallback` backs up every model, as it always has
    if (config.routing.fallback) this.setFallbacks(ANY_MODEL, [config.routing.fallback]);
  }

  /**
   * Sets the models to try, in order, when `primary` fails. `primary` is a provider and model,
   * `{ provider, model: '*' }` for every model of a provider, or '*' for any model without its
   * own chain. An empty chain removes it.
   */
  setFallbacks(primary: ModelTarget | typeof ANY_MODEL, chain: ModelTarget[]): void {
    // Cached answers from the old chains aren't reused
    this.chainsGeneration++;
    const key = primary === ANY_MODEL ? ANY_MODEL : `${primary.provider}/${primary.model || this.defaultModelOf(primary.provider)}`;
    if (chain.length) this.chains.set(key, chain.map(t => ({ provider: t.provider, model: t.model })));
    else this.chains.delete(key);
  }

  /** The chain used when `primary` fails */
  getFallbacks(primary: ModelTarget): ModelTarget[] {
    const model = primary.model || this.defaultModelOf(primary.provider);
    return this.chains.get(`${primary.provider}/${model}`)
      ?? this.chains.get(`${primary.provider}/*`)
      ?? this.chains.get(ANY_MODEL)
      ?? [];
  }

  /**
   * Route a completion request to the appropriate provider. When the model fails, the next model
   * in its failover chain answers; with no chain, the model's own error is thrown as before.
   */
  async complete(
    request: CompletionRequest,
    purpose?: ModelPurpose,
  ): Promise<CompletionResponse> {
    purpose ??= request.metadata?.purpose as ModelPurpose | undefined;
    const key = this.responseCacheKey(request, purpose);
    if (key) {
      // A kept answer costs nothing, so no budget check either
      const kept = this.responseCache!.get(key);
      if (kept) return kept;
    }
    const response = await this.completeFromModels(request, purpose);
    if (key) this.responseCache!.set(key, response);
    return response;
  }

  /** Whether the request goes to free:fusion */
  private isFusion(request: CompletionRequest, purpose: ModelPurpose | undefined): boolean {
    const target = this.resolveTarget(purpose, request.provider);
    return target.provider === FREE_PROVIDER && (request.model || target.model) === FUSION;
  }

  /**
   * free:fusion: up to three free models, from different providers where possible, answer at
   * once, and a judge (the free chain) merges their answers into one. Better answers, for about
   * four times the quota and the time of the slowest. A request with tools isn't fused (tool calls
   * can't be merged): it goes to the free chain. With one answer there's nothing to merge; with
   * none, the free chain answers as usual
   */
  private async fuse(request: CompletionRequest, purpose: ModelPurpose | undefined): Promise<CompletionResponse> {
    const chain: CompletionRequest = { ...request, provider: FREE_PROVIDER, model: '' };
    if (request.tools?.length) return this.completeFromModels(chain, purpose);
    this.beforeCall();

    const attempts: FailoverAttempt[] = [];
    const usable = this.tryOrder(this.candidatesFor(chain, purpose), attempts);
    const picked = [
      ...usable.filter((t, i) => usable.findIndex(u => u.provider === t.provider) === i),
      ...usable.filter((t, i) => usable.findIndex(u => u.provider === t.provider) !== i),
    ].slice(0, FUSION_ANSWERS);
    const settled = await Promise.allSettled(picked.map(target => this.answerFrom(target, request, purpose)));
    const answers: CompletionResponse[] = [];
    settled.forEach((result, i) => {
      if (result.status === 'fulfilled') answers.push(result.value);
      else attempts.push(this.recordFailure(picked[i], result.reason));
    });
    if (!answers.length) return this.completeFromModels(chain, purpose);
    if (answers.length === 1) return withFusion(answers[0], answers, undefined);

    try {
      const judged = await this.completeFromModels(judgeRequest(chain, answers), purpose);
      return withFusion(judged, answers, judged);
    } catch {
      // No judge answered: the strongest answer stands
      return withFusion(answers[0], answers, undefined);
    }
  }

  /** One candidate's answer, counted and scored as in complete(), with no failover */
  private async answerFrom(target: Candidate, request: CompletionRequest, purpose: ModelPurpose | undefined): Promise<CompletionResponse> {
    const provider = this.requireProvider(target.provider);
    const answer = await this.countedFree(target, () => provider.complete(this.requestFor(request, target)));
    if (target.free) {
      this.freeUsage.recordTokens(target.free, answer.usage.totalTokens);
      answer.usage.estimatedCostUsd = 0;
    }
    const response = this.rescued(request, answer, true);
    this.freeAnswered(target, request, { latencyMs: answer.metadata.latencyMs, completionTokens: answer.usage.completionTokens });
    this.cooldowns.succeeded(target);
    this.trackUsage(response, purpose);
    return response;
  }

  /** The response cache's counts, when it is on (routing.cache) */
  responseCacheStats(): ResponseCacheStats | undefined {
    return this.responseCache?.stats();
  }

  /** The request's cache key, when the cache is on and the request may use it */
  private responseCacheKey(request: CompletionRequest, purpose: ModelPurpose | undefined): string | undefined {
    if (!this.responseCache || !isCacheable(request)) return undefined;
    const { cache: _cache, ...routing } = this.routing;
    // The key is made before the call, so an answer from an older chain is kept under the old generation
    return cacheKey(request, { purpose, routing, chains: this.chainsGeneration });
  }

  private async completeFromModels(request: CompletionRequest, purpose: ModelPurpose | undefined): Promise<CompletionResponse> {
    if (this.isFusion(request, purpose)) return this.fuse(request, purpose);
    this.beforeCall();
    const candidates = this.candidatesFor(request, purpose);

    // One model: no failover, and the same errors as always (a free model goes the long way, to
    // be counted and skipped when its allowance is used up)
    if (candidates.length === 1 && !candidates[0].free) {
      const [only] = candidates;
      const provider = this.requireProvider(only.provider);
      try {
        const response = this.rescued(request, await provider.complete(this.requestFor(request, only)), false);
        this.cooldowns.succeeded(only);
        this.trackUsage(response, purpose);
        return response;
      } catch (error) {
        this.recordFailure(only, error);
        throw error;
      }
    }

    const attempts: FailoverAttempt[] = [];
    for (const target of this.tryOrder(candidates, attempts)) {
      const provider = this.providers.get(target.provider)!;
      try {
        const answer = await this.countedFree(target, () => provider.complete(this.requestFor(request, target)));
        // Counted before the rescue: a broken answer used its tokens too
        if (target.free) {
          this.freeUsage.recordTokens(target.free, answer.usage.totalTokens);
          // A free tier's answer costs nothing: budgets count it as $0, not as an estimate
          answer.usage.estimatedCostUsd = 0;
        }
        const response = this.rescued(request, answer, true);
        this.freeAnswered(target, request, { latencyMs: answer.metadata.latencyMs, completionTokens: answer.usage.completionTokens });
        this.cooldowns.succeeded(target);
        this.trackUsage(response, purpose);
        if (attempts.length) {
          response.metadata.fallbacks = attempts.map(a => ({ provider: a.provider, model: a.model, reason: a.message }));
          this.emitFallback(attempts, target);
        }
        return response;
      } catch (error) {
        attempts.push(this.recordFailure(target, error));
      }
    }
    throw this.exhausted(attempts);
  }

  /**
   * Stream a completion response token-by-token.
   * If the provider doesn't support streaming, simulates with a single chunk.
   * Failover happens only before the first chunk: once text has been sent it can't be taken back,
   * so a failure after that is thrown.
   */
  async *stream(
    request: CompletionRequest,
    purpose?: ModelPurpose,
  ): AsyncGenerator<StreamChunk> {
    purpose ??= request.metadata?.purpose as ModelPurpose | undefined;
    const key = this.responseCacheKey(request, purpose);
    if (!key) {
      yield* this.streamFromModels(request, purpose);
      return;
    }
    const kept = this.responseCache!.get(key);
    if (kept) {
      yield* replayAsStream(kept);
      return;
    }
    const chunks: StreamChunk[] = [];
    for await (const chunk of this.streamFromModels(request, purpose)) {
      // A copy: the caller may change the chunk it gets
      chunks.push(structuredClone(chunk));
      yield chunk;
    }
    const response = assembleStream(chunks, request);
    if (response) this.responseCache!.set(key, response);
  }

  private async *streamFromModels(request: CompletionRequest, purpose: ModelPurpose | undefined): AsyncGenerator<StreamChunk> {
    if (this.isFusion(request, purpose)) {
      // The merged answer exists only once the judge is done, so it comes as one piece
      yield* replayAsStream(await this.fuse(request, purpose));
      return;
    }
    this.beforeCall();
    const candidates = this.candidatesFor(request, purpose);

    if (candidates.length === 1 && !candidates[0].free) {
      const [only] = candidates;
      const provider = this.providers.get(only.provider);
      if (!provider) throw new Error(`Model provider "${only.provider}" not registered.`);
      try {
        yield* this.rescuedStream(request, this.streamFrom(provider, this.requestFor(request, only), purpose), false);
        this.cooldowns.succeeded(only);
      } catch (error) {
        this.recordFailure(only, error);
        throw error;
      }
      return;
    }

    const attempts: FailoverAttempt[] = [];
    for (const target of this.tryOrder(candidates, attempts)) {
      const provider = this.providers.get(target.provider)!;
      let started = false;
      try {
        const from = this.streamFrom(provider, this.requestFor(request, target), purpose, Boolean(target.free));
        // Counted inside the rescue, so a broken answer's tokens are counted too
        const counted = target.free ? this.countedFreeStream(target, from, request) : from;
        for await (const chunk of this.rescuedStream(request, counted, true)) {
          if (!started) {
            started = true;
            if (attempts.length) this.emitFallback(attempts, target);
          }
          yield chunk;
        }
        this.cooldowns.succeeded(target);
        return;
      } catch (error) {
        const attempt = this.recordFailure(target, error);
        // Text already reached the caller: switching models now would mix two answers
        if (started) throw error;
        attempts.push(attempt);
      }
    }
    throw this.exhausted(attempts);
  }

  /**
   * A reply whose tool calls were written as text, with them as real tool calls
   * (tool-call-rescue.ts). Text that looks like a tool call but can't be read throws
   * BrokenToolCallError when `canFailOver`, so the next model answers; otherwise it's returned
   * as it came.
   */
  private rescued(request: CompletionRequest, response: CompletionResponse, canFailOver: boolean): CompletionResponse {
    if (!request.tools?.length || response.toolCalls?.length || !response.content) return response;
    const rescue = rescueToolCalls(response.content, request.tools.map(t => t.name));
    if (!rescue.detected) return response;
    if (!rescue.calls) {
      if (canFailOver) throw new BrokenToolCallError(response.provider, response.model, response.content);
      return response;
    }
    this.emitEvent('model.tool_calls_rescued', { provider: response.provider, model: response.model, calls: rescue.calls.length });
    return {
      ...response,
      content: rescue.cleanText,
      toolCalls: rescue.calls,
      metadata: { ...response.metadata, finishReason: 'tool_call' },
    };
  }

  /**
   * A stream whose tool calls were written as text, with them as real tool calls in the final
   * chunk. Text is passed on as it comes, except what could be a tool call: text from a marker
   * such as "<tool_call>" on, a possible marker's start at the end of a chunk, and, when the
   * answer opens with "{" or a ```json fence, the whole answer (it may be one JSON tool call).
   */
  private async *rescuedStream(request: CompletionRequest, chunks: AsyncGenerator<StreamChunk>, canFailOver: boolean): AsyncGenerator<StreamChunk> {
    if (!request.tools?.length) {
      yield* chunks;
      return;
    }
    const names = request.tools.map(t => t.name);
    let pending = '';
    let holding = false;
    let sentText = false;
    let opening: 'unknown' | 'prose' = 'unknown';
    let last: StreamChunk | undefined;
    const text = (content: string): StreamChunk => ({ content, done: false, provider: last?.provider, model: last?.model });

    for await (const chunk of chunks) {
      last = chunk;
      if (chunk.done) {
        if (pending && !chunk.toolCalls?.length) {
          const rescue = rescueToolCalls(pending, names);
          if (rescue.detected && rescue.calls) {
            if (rescue.cleanText) yield text(rescue.cleanText);
            this.emitEvent('model.tool_calls_rescued', { provider: chunk.provider, model: chunk.model, calls: rescue.calls.length });
            yield { ...chunk, content: chunk.content ?? '', toolCalls: rescue.calls, finishReason: 'tool_call' };
            return;
          }
          if (rescue.detected && canFailOver && !sentText) {
            throw new BrokenToolCallError(chunk.provider ?? '', chunk.model ?? '', pending);
          }
        }
        if (pending) yield text(pending);
        yield chunk;
        return;
      }

      // Reasoning goes on at once; only the answer's text is held
      if (chunk.reasoning) yield { ...chunk, content: '' };
      if (!chunk.content) continue;
      pending += chunk.content;
      if (holding) continue;

      if (!sentText && opening === 'unknown') {
        if (startsLikeJsonCall(pending)) {
          holding = true;
          continue;
        }
        if (couldStartLikeJsonCall(pending)) continue;
        opening = 'prose';
      }
      const at = indexOfToolCallMarker(pending);
      if (at !== -1) {
        if (at > 0) {
          yield text(pending.slice(0, at));
          sentText = true;
        }
        pending = pending.slice(at);
        holding = true;
        continue;
      }
      const keep = partialMarkerTail(pending);
      const out = pending.slice(0, pending.length - keep);
      if (out) {
        yield text(out);
        sentText = true;
      }
      pending = pending.slice(pending.length - keep);
    }
    // The stream ended without a final chunk: hand on what was held
    if (pending) yield text(pending);
  }

  /** One provider's stream, or its complete() reply as chunks when it can't stream */
  private async *streamFrom(
    provider: ModelProvider,
    fullRequest: CompletionRequest,
    purpose?: ModelPurpose,
    free = false,
  ): AsyncGenerator<StreamChunk> {
    if (provider.stream) {
      const started = Date.now();
      for await (const chunk of provider.stream(fullRequest)) {
        // Track usage from the final chunk before handing it on
        if (chunk.done) {
          if (free && chunk.usage) chunk.usage.estimatedCostUsd = 0;
          this.recordUsage(
            chunk.usage ?? { promptTokens: 0, completionTokens: 0, totalTokens: 0, ...(free && { estimatedCostUsd: 0 }) },
            chunk.provider ?? provider.id,
            chunk.model ?? fullRequest.model,
            purpose,
            Date.now() - started,
          );
        }
        yield chunk;
      }
      return;
    }

    // Fallback: simulate streaming with complete()
    const response = await provider.complete(fullRequest);
    if (free) response.usage.estimatedCostUsd = 0;
    this.trackUsage(response, purpose);

    if (response.reasoning) {
      yield { content: '', reasoning: response.reasoning, done: false, provider: response.provider, model: response.model };
    }

    // Yield content in chunks (simulate streaming)
    const words = response.content.split(' ');
    for (let i = 0; i < words.length; i++) {
      yield {
        content: (i > 0 ? ' ' : '') + words[i],
        done: false,
        provider: response.provider,
        model: response.model,
      };
    }

    // Final chunk with usage
    yield {
      content: '',
      done: true,
      provider: response.provider,
      model: response.model,
      finishReason: response.metadata.finishReason,
      usage: response.usage,
      toolCalls: response.toolCalls,
      ...(response.providerData && { providerData: response.providerData }),
    };
  }

  /**
   * The model the request asks for, then its failover chain (each model once). A `free` target
   * (`{ provider: 'free', model: 'fast' }`) stands for the free models this app has keys for that
   * can take the request, best first (free-catalog.ts).
   */
  private candidatesFor(request: CompletionRequest, purpose?: ModelPurpose): Candidate[] {
    const target = this.resolveTarget(purpose, request.provider);
    const primary = { provider: target.provider, model: request.model || target.model || this.defaultModelOf(target.provider) };
    const chain = request.fallbacks ?? this.getFallbacks(primary);
    const seen = new Set<string>();
    const candidates: Candidate[] = [];
    const wantsFree = [primary, ...chain].some(t => t.provider === FREE_PROVIDER);
    const needs = wantsFree ? needsOf(request) : undefined;
    const threadId = this.threadOf(request);
    const standIn = primary.provider !== FREE_PROVIDER;
    const expanded: Candidate[] = [primary, ...chain].flatMap(t => (t.provider === FREE_PROVIDER
      ? this.freeCandidates(t.model, needs!, threadId).map(c => ({ ...c, ...(standIn && { standIn }) }))
      : [t]));
    for (const t of expanded) {
      const resolved: Candidate = { ...t, provider: t.provider, model: t.model || this.defaultModelOf(t.provider) };
      const key = `${resolved.provider}/${resolved.model}`;
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push(resolved);
    }
    if (!candidates.length) {
      const setUp = [...new Set(this.freeList.models().map(m => m.provider))].filter(id => this.freeAllowed(id) && this.providers.get(id)?.isAvailable());
      // A profile's own needs (free:tools, free:vision) count too, so the message names them
      const profiles = [primary, ...chain].filter(t => t.provider === FREE_PROVIDER).map(t => parseFreeProfile(t.model));
      throw new NoFreeModelError({
        ...needs,
        ...(profiles.includes('tools') && { tools: true }),
        ...(profiles.includes('vision') && { vision: true }),
      }, setUp);
    }
    return candidates;
  }

  /**
   * What the free models have done for this app: each usable model's use today and this month,
   * and this month's total with what it would have cost on a paid model (about $3 per million
   * tokens, Kernova's usual estimate). For dashboards: `kernova models free`, Studio, `/free-models`.
   */
  freeReport(profile?: FreeProfile): FreeReport {
    const total = this.freeUsage.monthTotal();
    const available = (id: string) => this.freeAllowed(id) && Boolean(this.providers.get(id)?.isAvailable());
    const all = this.freeList.models();
    let usable = all.filter(m => available(m.provider));
    if (profile) {
      const chain = this.freeScorer.order(freeChain({ profile, models: all, available }), {
        profile,
        usedFraction: m => this.freeUsage.usedFraction(m, this.keysOf(m.provider)),
        sample: false,
      });
      const tried = new Set(chain.map(m => `${m.provider}/${m.model}`));
      usable = [...chain, ...usable.filter(m => !tried.has(`${m.provider}/${m.model}`))];
    }
    const models = usable
      .map(m => {
        const use = this.freeUsage.usage(m);
        const pause = this.cooldowns.pauseFor(m) ?? this.freeUsage.check(m, { keys: this.keysOf(m.provider) });
        return {
          provider: m.provider,
          model: m.model,
          name: m.name,
          tier: m.tier,
          today: use.day,
          month: use.month,
          usedFraction: this.freeUsage.usedFraction(m, this.keysOf(m.provider)),
          ...(m.limits.sharedAcrossModels && { sharedLimits: true }),
          ...(pause && { paused: { reason: pause.reason, until: pause.untilMs } }),
        };
      });
    return {
      month: total.month,
      requests: total.requests,
      tokens: total.tokens,
      savedUsd: Math.round(estimateCostUsd(total.tokens) * 100) / 100,
      costPerMillionTokens: estimateCostUsd(1_000_000),
      models,
    };
  }

  /** The free models for a profile ("", "smart", "fast", "tools") that this app can use */
  private freeCandidates(profileName: string, needs: ReturnType<typeof needsOf>, threadId?: string): Candidate[] {
    // free:fusion as a fallback, or for a request it doesn't fuse, is the smart chain
    const profile = parseFreeProfile(profileName === FUSION ? '' : profileName);
    if (!profile) throw new Error(`Unknown free model profile "${profileName}". Use free, free:smart, free:fast, free:tools, free:vision, or free:fusion.`);
    const fitting = freeChain({ profile, needs, models: this.freeList.models(), available: id => this.freeAllowed(id) && Boolean(this.providers.get(id)?.isAvailable()) });
    const ordered = this.freeScorer.order(fitting, {
      profile,
      usedFraction: m => this.freeUsage.usedFraction(m, this.keysOf(m.provider)),
      ...(this.random && { random: this.random }),
      sample: this.explore,
    });
    // A thread stays on the model that last answered it, unless that model is paused or used up
    const stuck = threadId ? this.sticky.get(threadId) : undefined;
    if (stuck && this.clockNow() - stuck.at < STICKY_MS) {
      const at = ordered.findIndex(m => m.provider === stuck.provider && m.model === stuck.model);
      if (at > 0 && !this.cooldowns.pauseFor(ordered[at]) && !this.freeUsage.check(ordered[at], { keys: this.keysOf(ordered[at].provider) })) {
        ordered.unshift(...ordered.splice(at, 1));
      }
    }
    return ordered.map(m => ({ provider: m.provider, model: m.model, free: m, promptTokens: needs.promptTokens }));
  }

  /** How many keys a provider takes turns with (KeyPoolProvider) */
  private keysOf(providerId: string): number {
    const provider = this.providers.get(providerId);
    return provider instanceof KeyPoolProvider ? provider.size : 1;
  }

  private clockNow(): number {
    return Date.now();
  }

  /** The thread a request belongs to: its metadata, or the inThread() scope it runs in */
  private threadOf(request: CompletionRequest): string | undefined {
    return request.metadata?.threadId ?? threadScope.getStore();
  }

  /**
   * Runs `fn` with every model call in it belonging to `threadId`, so a conversation on `free`
   * stays on one model (the kernel does this for each intent of a thread)
   */
  inThread<T>(threadId: string | undefined, fn: () => Promise<T>): Promise<T> {
    return threadId ? threadScope.run(threadId, fn) : fn();
  }

  /** A free model answered: its score learns, and the thread stays on it */
  private freeAnswered(target: Candidate, request: CompletionRequest, measure: { latencyMs?: number; completionTokens?: number }): void {
    if (!target.free) return;
    this.freeScorer.succeeded(target.free, measure);
    const threadId = this.threadOf(request);
    if (!threadId) return;
    this.sticky.delete(threadId);
    this.sticky.set(threadId, { provider: target.provider, model: target.model, at: this.clockNow() });
    // Forget the oldest threads past a thousand
    if (this.sticky.size > 1000) this.sticky.delete(this.sticky.keys().next().value!);
  }

  /** Stops early checks waiting to run */
  close(): void {
    this.freeList.close();
    // The embedding choice store stays usable: a stopped kernel can start again (it reopens itself)
    this.embedding.store.close?.();
    for (const timer of this.probes.values()) clearTimeout(timer);
    this.probes.clear();
  }

  /** Checks a free model paused by rate limits with a one-token call, and brings it back when it answers */
  private scheduleRecoveryCheck(target: Candidate, tries = 1): void {
    const free = target.free;
    if (!free || !this.recoveryChecks || tries > PROBE_TRIES) return;
    const key = `${target.provider}/${target.model}`;
    if (this.probes.has(key)) return;
    const timer = setTimeout(() => {
      this.probes.delete(key);
      void this.recoveryCheck(target, tries);
    }, PROBE_EVERY_MS);
    timer.unref?.();
    this.probes.set(key, timer);
  }

  private async recoveryCheck(target: Candidate, tries: number): Promise<void> {
    const free = target.free!;
    const provider = this.providers.get(target.provider);
    // Nothing to do when it isn't paused any more, or its allowance is used up anyway
    if (!provider?.isAvailable() || !this.cooldowns.pauseFor(target) || this.freeUsage.check(free, { keys: this.keysOf(target.provider) })) return;
    this.freeUsage.recordRequest(free);
    try {
      await responseHeaders.run(
        headers => this.freeUsage.learn(free, headers),
        () => provider.complete({ messages: [{ role: 'user', content: 'Reply with: ok' }], model: target.model, provider: target.provider, maxTokens: 1, temperature: 0 }),
      );
      this.cooldowns.succeeded(target);
      this.freeScorer.succeeded(free);
      this.emitEvent('model.recovered', { provider: target.provider, model: target.model, tries });
    } catch (error) {
      const failure = classifyModelError(error);
      const pausedForMs = this.cooldowns.record(target, failure);
      this.freeScorer.failed(free, failure.kind);
      if (failure.kind === 'rate_limit' && pausedForMs > PROBE_AFTER_MS) this.scheduleRecoveryCheck(target, tries + 1);
    }
  }

  /** Runs one call to a free model: counts the request and learns the provider's limit headers */
  private async countedFree<T>(target: Candidate, call: () => Promise<T>): Promise<T> {
    const free = target.free;
    if (!free) return call();
    this.freeUsage.recordRequest(free);
    return responseHeaders.run(headers => this.freeUsage.learn(free, headers), call);
  }

  /** A free model's stream, counted like countedFree(), with its tokens from the final chunk */
  private async *countedFreeStream(target: Candidate, chunks: AsyncGenerator<StreamChunk>, request: CompletionRequest): AsyncGenerator<StreamChunk> {
    const free = target.free!;
    const started = Date.now();
    this.freeUsage.recordRequest(free);
    const learn = (headers: Headers) => this.freeUsage.learn(free, headers);
    while (true) {
      // Each step runs where the headers listener can hear the provider's response
      const step = await responseHeaders.run(learn, () => chunks.next());
      if (step.done) return;
      if (step.value.done) {
        if (step.value.usage) this.freeUsage.recordTokens(free, step.value.usage.totalTokens);
        this.freeAnswered(target, request, { latencyMs: Date.now() - started, completionTokens: step.value.usage?.completionTokens });
      }
      yield step.value;
    }
  }

  /**
   * Candidates worth trying, in order. Providers that aren't registered or set up, and models
   * paused for lasting reasons, are recorded in `attempts` as skipped.
   */
  private tryOrder(candidates: Candidate[], attempts: FailoverAttempt[]): Candidate[] {
    const usable: Candidate[] = [];
    for (const target of candidates) {
      const provider = this.providers.get(target.provider);
      if (!provider || !provider.isAvailable()) {
        attempts.push({
          provider: target.provider,
          model: target.model,
          kind: 'unavailable',
          skipped: true,
          message: provider ? `${provider.name} isn't set up` : `provider "${target.provider}" isn't registered`,
        });
        continue;
      }
      if (target.free) {
        const keys = provider instanceof KeyPoolProvider ? provider.size : 1;
        const reached = this.freeUsage.check(target.free, { keys, promptTokens: target.promptTokens });
        if (reached) {
          attempts.push({
            provider: target.provider,
            model: target.model,
            kind: 'quota',
            skipped: true,
            message: reached.reason,
            pausedForMs: Math.max(0, reached.untilMs - Date.now()),
          });
          continue;
        }
      }
      usable.push(target);
    }
    const { tryOrder, skipped } = this.cooldowns.order(usable);
    for (const { target, pause } of skipped) {
      attempts.push({ provider: target.provider, model: target.model, kind: pause.kind, skipped: true, message: pause.reason, pausedForMs: Math.max(0, pause.untilMs - Date.now()) });
    }
    return tryOrder;
  }

  private recordFailure(target: Candidate, error: unknown): FailoverAttempt {
    const failure = classifyModelError(error);
    const pausedForMs = this.cooldowns.record(target, failure);
    if (target.free) {
      // A tool call that couldn't be read is the model's fault, though the request was fine
      this.freeScorer.failed(target.free, error instanceof BrokenToolCallError ? 'unknown' : failure.kind);
      if (failure.kind === 'rate_limit' && pausedForMs > PROBE_AFTER_MS) this.scheduleRecoveryCheck(target);
    }
    this.emitEvent('model.failed', {
      provider: target.provider,
      model: target.model,
      kind: failure.kind,
      status: failure.status,
      reason: failure.message,
      pausedForMs,
    }, 'warn');
    return {
      provider: target.provider,
      model: target.model,
      kind: failure.kind,
      message: failure.message,
      ...(failure.status !== undefined && { status: failure.status }),
      ...(pausedForMs > 0 && { pausedForMs }),
    };
  }

  private exhausted(attempts: FailoverAttempt[]): ModelFailoverError {
    const lastReal = [...attempts].reverse().find(a => !a.skipped);
    return new ModelFailoverError(attempts, lastReal?.status);
  }

  private emitFallback(attempts: FailoverAttempt[], answeredBy: ModelTarget): void {
    this.emitEvent('model.fallback', {
      primaryProvider: attempts[0]?.provider,
      fallbackProvider: answeredBy.provider,
      answeredBy: label(answeredBy),
      failed: attempts.map(a => ({ target: label(a), kind: a.kind, skipped: a.skipped === true })),
      reason: attempts[0]?.message,
    });
  }

  /** The request as sent to one candidate */
  private requestFor(request: CompletionRequest, target: Candidate): CompletionRequest {
    const { fallbacks: _fallbacks, ...rest } = request;
    // Reasoning settings were chosen for the paid model; a free one standing in for it may refuse them
    if (target.standIn) delete rest.reasoning;
    return { ...rest, provider: target.provider, model: target.model };
  }

  private requireProvider(id: ModelProviderId): ModelProvider {
    const provider = this.providers.get(id);
    if (!provider) {
      throw new Error(
        `Model provider "${id}" not registered. ` +
        `Available: ${Array.from(this.providers.keys()).join(', ')}`
      );
    }
    return provider;
  }

  private defaultModelOf(providerId: ModelProviderId): string {
    return this.providers.get(providerId)?.defaultModel ?? '';
  }

  /**
   * An embedding of `text`. One model makes all of an app's vectors, since vectors from
   * different models can't be compared: the first provider that embeds is kept for the rest of
   * the process, and recorded (kernova.db) so a restart keeps it. A busy provider is waited for,
   * not replaced; the next is tried only while choosing, when one can't embed at all.
   * KERNOVA_EMBEDDING_PROVIDER names the provider to use.
   */
  async embed(text: string): Promise<number[]> {
    const [vector] = await this.withEmbedder(async provider =>
      [provider.embed ? await provider.embed(text) : (await provider.embedMany!([text]))[0]]);
    return vector;
  }

  /**
   * Embed several texts with the app's embedding provider (embed()), batched where the provider
   * supports it. Returns one vector per text, in order.
   */
  async embedMany(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    return this.withEmbedder(async provider => {
      if (provider.embedMany) return provider.embedMany(texts);
      const vectors: number[][] = [];
      for (const text of texts) vectors.push(await provider.embed!(text));
      return vectors;
    });
  }

  /** The embedding model this app uses, once chosen (recorded across restarts) */
  embeddingChoice(): { provider: string; model: string; dimensions: number } | undefined {
    const saved = this.embedding.store.get();
    return saved && { provider: saved.provider, model: saved.model, dimensions: saved.dimensions };
  }

  private async withEmbedder(run: (provider: ModelProvider) => Promise<number[][]>): Promise<number[][]> {
    if (this.embedder) return run(this.embedder);
    if (this.choosingEmbedder) {
      // Another embedding is choosing: wait, then use its choice (or choose, if it failed)
      await this.choosingEmbedder.catch(() => undefined);
      return this.withEmbedder(run);
    }
    const choosing = this.chooseEmbedder(run);
    this.choosingEmbedder = choosing;
    try {
      return await choosing;
    } finally {
      if (this.choosingEmbedder === choosing) this.choosingEmbedder = undefined;
    }
  }

  private async chooseEmbedder(run: (provider: ModelProvider) => Promise<number[][]>): Promise<number[][]> {
    const candidates = this.embedderCandidates();
    let lastError: Error | undefined;
    for (const provider of candidates) {
      let vectors: number[][];
      try {
        vectors = await run(provider);
      } catch (error) {
        lastError = error as Error;
        if (candidates.length === 1 || !CANT_EMBED.has(classifyModelError(error).kind)) throw error;
        continue;
      }
      // Recorded before it is kept for the process: a choice that can't be recorded isn't kept
      this.keepEmbedder(provider, vectors[0]?.length ?? 0);
      return vectors;
    }
    throw lastError ?? new Error('No embedding-capable provider available.');
  }

  /**
   * The providers to choose the embedder from: the named one, the recorded one, or all that can
   * embed. The named and recorded ones are used even while unavailable (a stopped local server),
   * so an outage is waited for rather than replaced
   */
  private embedderCandidates(): ModelProvider[] {
    const embeds = (p: ModelProvider) => Boolean(p.embedMany || p.embed);
    const canEmbed = (p: ModelProvider) => p.isAvailable() && embeds(p);
    const named = this.embedding.provider;
    if (named) {
      const provider = this.providers.get(named);
      if (provider && embeds(provider)) return [provider];
      const can = [...this.providers.values()].filter(canEmbed).map(p => p.id);
      throw new Error(
        `KERNOVA_EMBEDDING_PROVIDER is "${named}", which isn't set up here or can't embed. ` +
        (can.length ? `Providers that can: ${can.join(', ')}.` : 'No provider here can embed.'),
      );
    }
    const saved = this.embedding.store.get();
    if (saved) {
      const provider = this.providers.get(saved.provider);
      if (provider && embeds(provider) && (provider.embeddingModelName?.() ?? '') === saved.model) return [provider];
    }
    return [...this.providers.values()].filter(canEmbed);
  }

  private keepEmbedder(provider: ModelProvider, dimensions: number): void {
    const model = provider.embeddingModelName?.() ?? '';
    const saved = this.embedding.store.get();
    if (saved && saved.provider === provider.id && saved.model === model) {
      this.embedder = provider;
      return;
    }
    this.embedding.store.set({ provider: provider.id, model, dimensions, chosenAt: new Date().toISOString() });
    this.embedder = provider;
    if (saved) {
      const before = saved.model ? `${saved.provider} (${saved.model})` : saved.provider;
      const after = model ? `${provider.id} (${model})` : provider.id;
      this.embedding.onNotice(
        `Embeddings now come from ${after}, not ${before} as before: memories saved earlier won't be found by meaning ` +
        `until they're saved again. To go back, set up ${saved.provider} again, or set KERNOVA_EMBEDDING_PROVIDER=${saved.provider}.`,
      );
    }
  }

  /**
   * Speech to text, with the first provider that transcribes (the default provider first). A
   * provider that fails is paused like a chat model, and the next one is tried
   */
  transcribe(request: TranscriptionRequest): Promise<Transcription> {
    return this.withMedia('transcription', request.provider, provider => provider.transcribe!(request));
  }

  /** Text to speech, with the first provider that speaks (as transcribe()) */
  speak(request: SpeechRequest): Promise<SpeechAudio> {
    return this.withMedia('speech', request.provider, provider => provider.speak!(request));
  }

  /** An image from a text prompt, with the first provider that makes images (as transcribe()) */
  generateImage(request: ImageRequest): Promise<GeneratedImage> {
    return this.withMedia('images', request.provider, provider => provider.generateImage!(request));
  }

  /** The providers here that can do `feature`, the default provider first */
  mediaProviders(feature: MediaFeature): ModelProvider[] {
    const { method } = MEDIA[feature];
    const first = this.routing.default?.provider;
    return [...this.providers.values()]
      .filter(p => typeof p[method] === 'function' && (p.supports?.(feature) ?? true) && p.isAvailable())
      .sort((a, b) => Number(b.id === first) - Number(a.id === first));
  }

  private async withMedia<T>(feature: MediaFeature, only: ModelProviderId | undefined, call: (provider: ModelProvider) => Promise<T>): Promise<T> {
    const { doing, free } = MEDIA[feature];
    let candidates = this.mediaProviders(feature);
    if (only) {
      candidates = candidates.filter(p => p.id === only);
      if (!candidates.length) throw new Error(`${only} can't ${doing} here: it isn't set up, or doesn't offer it.`);
    }
    if (!candidates.length) throw new Error(`No provider here can ${doing}. Free: ${free}.`);

    const attempts: FailoverAttempt[] = [];
    let lastStatus: number | undefined;
    for (const [index, provider] of candidates.entries()) {
      const target = { provider: provider.id, model: feature };
      const pause = this.cooldowns.pauseFor(target);
      // A paused provider is still tried when it is the last one left
      if (pause && index < candidates.length - 1) {
        attempts.push({ ...target, kind: pause.kind, message: pause.reason, skipped: true });
        continue;
      }
      try {
        const result = await call(provider);
        this.cooldowns.succeeded(target);
        return result;
      } catch (error) {
        const failure = classifyModelError(error);
        const pausedForMs = this.cooldowns.record(target, failure);
        attempts.push({ ...target, kind: failure.kind, message: failure.message, ...(failure.status !== undefined && { status: failure.status }), pausedForMs });
        lastStatus = failure.status ?? lastStatus;
        if (candidates.length === 1) throw error;
      }
    }
    throw new ModelFailoverError(attempts, lastStatus);
  }

  /**
   * The models a provider offers, as its API reports them. Without a provider, the models of
   * every available provider that can list them (providers whose listing fails are left out).
   */
  async listModels(provider?: ModelProviderId): Promise<ModelInfo[]> {
    if (provider) {
      const target = this.providers.get(provider);
      if (!target) {
        throw new Error(`Model provider "${provider}" not registered. Available: ${Array.from(this.providers.keys()).join(', ')}`);
      }
      if (!target.listModels) throw new Error(`${target.name} can't list its models.`);
      return target.listModels();
    }

    const listings = await Promise.allSettled(
      [...this.providers.values()]
        .filter(p => p.isAvailable() && p.listModels)
        .map(p => p.listModels!()),
    );
    return listings.flatMap(result => (result.status === 'fulfilled' ? result.value : []));
  }

  /**
   * Run `fn` and report the tokens used by every model call it makes, including
   * calls in nested async work. Concurrent scopes are counted separately; a scope
   * nested inside another counts toward both.
   */
  async measureUsage<T>(fn: () => Promise<T>, options: MeasureUsageOptions = {}): Promise<{ result: T; usage: TokenUsage }> {
    const usage: TokenUsage = options.usage ?? { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
    const scope: UsageScope = { usage, ...(options.beforeCall && { beforeCall: options.beforeCall }) };
    const result = await usageScope.run([...(usageScope.getStore() ?? []), scope], fn);
    return { result, usage };
  }

  /** Runs the checks of the scopes this call is in, outermost first: one may throw to stop it */
  private beforeCall(): void {
    for (const scope of usageScope.getStore() ?? []) scope.beforeCall?.(scope.usage);
  }

  /**
   * Register a new provider at runtime
   */
  registerProvider(provider: ModelProvider): void {
    this.providers.set(provider.id, provider);
  }

  /**
   * Get available providers
   */
  getAvailableProviders(): string[] {
    return Array.from(this.providers.entries())
      .filter(([_, p]) => p.isAvailable())
      .map(([id]) => id);
  }

  /**
   * Get cumulative usage statistics
   */
  getUsageStats(): { usage: TokenUsage; requestCount: number } {
    return {
      usage: { ...this.totalUsage },
      requestCount: this.requestCount,
    };
  }

  /** Resolve which provider/model to use */
  private resolveTarget(
    purpose?: ModelPurpose,
    provider?: ModelProviderId,
  ): { provider: ModelProviderId; model: string } {
    // A request that names a provider goes there (an empty model means that provider's default)
    if (provider) return { provider, model: '' };

    // Check purpose-specific override
    if (purpose && this.routing.overrides?.[purpose]) {
      return this.routing.overrides[purpose]!;
    }

    // Use default
    return this.routing.default;
  }

  /** Track token usage */
  private trackUsage(response: CompletionResponse, purpose?: ModelPurpose): void {
    this.recordUsage(response.usage, response.provider, response.model, purpose, response.metadata.latencyMs);
  }

  private recordUsage(
    usage: TokenUsage,
    provider: ModelProviderId,
    model: string,
    purpose?: ModelPurpose,
    latencyMs?: number,
  ): void {
    this.requestCount++;
    // The provider's figure, $0 for a free tier, or an estimate from its tokens
    const costUsd = usage.estimatedCostUsd ?? estimateCostUsd(usage.totalTokens);
    for (const totals of [this.totalUsage, ...(usageScope.getStore() ?? []).map(scope => scope.usage)]) {
      totals.promptTokens += usage.promptTokens;
      totals.completionTokens += usage.completionTokens;
      totals.totalTokens += usage.totalTokens;
      for (const key of ['cachedTokens', 'cacheWriteTokens', 'reasoningTokens'] as const) {
        if (usage[key]) totals[key] = (totals[key] ?? 0) + usage[key]!;
      }
      // Each call's own cost, so a budget over free and paid calls counts each one right
      totals.estimatedCostUsd = (totals.estimatedCostUsd ?? 0) + costUsd;
    }

    this.emitEvent('model.completed', {
      provider,
      model,
      purpose,
      tokens: usage.totalTokens,
      promptTokens: usage.promptTokens,
      completionTokens: usage.completionTokens,
      costUsd,
      latencyMs,
    });
  }

  /** Emit event through event bus */
  private emitEvent(eventType: string, data: Record<string, unknown>, severity: KernovaEvent['severity'] = 'info'): void {
    if (!this.eventBus) return;

    this.eventBus.publish({
      id: generateId('evt'),
      eventType,
      category: 'model',
      severity,
      timestamp: now(),
      subjectId: 'model-router',
      subjectType: 'model',
      actorId: 'model-router',
      correlationId: (data.intentId as string) || generateId('cor'),
      data,
      metadata: {
        schemaVersion: '1.0.0',
        source: 'model-router',
        environment: 'development',
      },
    });
  }
}
