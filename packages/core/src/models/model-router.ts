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
  ModelInfo,
  ModelProviderId,
  ModelRoutingConfig,
  ModelPurpose,
  TokenUsage,
  StreamChunk,
  KernovaId,
} from '@kernova/types';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { ModelProvider } from './provider.js';
import { EventBus } from '../events/event-bus.js';
import { generateId, now } from '../utils.js';
import {
  classifyModelError,
  CooldownTracker,
  label,
  ModelFailoverError,
  type FailoverAttempt,
  type ModelTarget,
} from './failover.js';
import { FREE_PROVIDER, freeChain, needsOf, NoFreeModelError, parseFreeProfile, FREE_MODELS, type FreeModel } from './free-catalog.js';
import { FreeUsageTracker } from './free-usage.js';
import { KeyPoolProvider } from './key-pool.js';
import { responseHeaders } from './http.js';

/** A model to try; `free` when it came from a `free` target, so its free allowance is counted */
type Candidate = ModelTarget & { free?: FreeModel; promptTokens?: number };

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
}

/** Any model without its own chain */
const ANY_MODEL = '*';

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
    this.beforeCall();
    const candidates = this.candidatesFor(request, purpose);

    // One model: no failover, and the same errors as always (a free model goes the long way, to
    // be counted and skipped when its allowance is used up)
    if (candidates.length === 1 && !candidates[0].free) {
      const [only] = candidates;
      const provider = this.requireProvider(only.provider);
      try {
        const response = await provider.complete(this.requestFor(request, only));
        this.cooldowns.succeeded(only);
        this.trackUsage(response, purpose);
        return response;
      } catch (error) {
        this.cooldowns.record(only, classifyModelError(error));
        throw error;
      }
    }

    const attempts: FailoverAttempt[] = [];
    for (const target of this.tryOrder(candidates, attempts)) {
      const provider = this.providers.get(target.provider)!;
      try {
        const response = await this.countedFree(target, () => provider.complete(this.requestFor(request, target)));
        if (target.free) this.freeUsage.recordTokens(target.free, response.usage.totalTokens);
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
    this.beforeCall();
    const candidates = this.candidatesFor(request, purpose);

    if (candidates.length === 1 && !candidates[0].free) {
      const [only] = candidates;
      const provider = this.providers.get(only.provider);
      if (!provider) throw new Error(`Model provider "${only.provider}" not registered.`);
      try {
        yield* this.streamFrom(provider, this.requestFor(request, only), purpose);
        this.cooldowns.succeeded(only);
      } catch (error) {
        this.cooldowns.record(only, classifyModelError(error));
        throw error;
      }
      return;
    }

    const attempts: FailoverAttempt[] = [];
    for (const target of this.tryOrder(candidates, attempts)) {
      const provider = this.providers.get(target.provider)!;
      let started = false;
      try {
        const chunks = this.streamFrom(provider, this.requestFor(request, target), purpose);
        for await (const chunk of target.free ? this.countedFreeStream(target, chunks) : chunks) {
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

  /** One provider's stream, or its complete() reply as chunks when it can't stream */
  private async *streamFrom(
    provider: ModelProvider,
    fullRequest: CompletionRequest,
    purpose?: ModelPurpose,
  ): AsyncGenerator<StreamChunk> {
    if (provider.stream) {
      for await (const chunk of provider.stream(fullRequest)) {
        // Track usage from the final chunk before handing it on
        if (chunk.done) {
          this.recordUsage(
            chunk.usage ?? { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
            chunk.provider ?? provider.id,
            chunk.model ?? fullRequest.model,
            purpose,
          );
        }
        yield chunk;
      }
      return;
    }

    // Fallback: simulate streaming with complete()
    const response = await provider.complete(fullRequest);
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
    const expanded: Candidate[] = [primary, ...chain].flatMap(t => (t.provider === FREE_PROVIDER ? this.freeCandidates(t.model, needs!) : [t]));
    for (const t of expanded) {
      const resolved: Candidate = { ...t, provider: t.provider, model: t.model || this.defaultModelOf(t.provider) };
      const key = `${resolved.provider}/${resolved.model}`;
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push(resolved);
    }
    if (!candidates.length) {
      const setUp = [...new Set(FREE_MODELS.map(m => m.provider))].filter(id => this.providers.get(id)?.isAvailable());
      throw new NoFreeModelError(needs ?? {}, setUp);
    }
    return candidates;
  }

  /** The free models for a profile ("", "smart", "fast", "tools") that this app can use */
  private freeCandidates(profileName: string, needs: ReturnType<typeof needsOf>): Candidate[] {
    const profile = parseFreeProfile(profileName);
    if (!profile) throw new Error(`Unknown free model profile "${profileName}". Use free, free:smart, free:fast, or free:tools.`);
    return freeChain({ profile, needs, available: id => Boolean(this.providers.get(id)?.isAvailable()) })
      .map(m => ({ provider: m.provider, model: m.model, free: m, promptTokens: needs.promptTokens }));
  }

  /** Runs one call to a free model: counts the request and learns the provider's limit headers */
  private async countedFree<T>(target: Candidate, call: () => Promise<T>): Promise<T> {
    const free = target.free;
    if (!free) return call();
    this.freeUsage.recordRequest(free);
    return responseHeaders.run(headers => this.freeUsage.learn(free, headers), call);
  }

  /** A free model's stream, counted like countedFree(), with its tokens from the final chunk */
  private async *countedFreeStream(target: Candidate, chunks: AsyncGenerator<StreamChunk>): AsyncGenerator<StreamChunk> {
    const free = target.free!;
    this.freeUsage.recordRequest(free);
    const learn = (headers: Headers) => this.freeUsage.learn(free, headers);
    while (true) {
      // Each step runs where the headers listener can hear the provider's response
      const step = await responseHeaders.run(learn, () => chunks.next());
      if (step.done) return;
      if (step.value.done && step.value.usage) this.freeUsage.recordTokens(free, step.value.usage.totalTokens);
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

  private recordFailure(target: ModelTarget, error: unknown): FailoverAttempt {
    const failure = classifyModelError(error);
    const pausedForMs = this.cooldowns.record(target, failure);
    this.emitEvent('model.failed', {
      provider: target.provider,
      model: target.model,
      kind: failure.kind,
      status: failure.status,
      reason: failure.message,
      pausedForMs,
    });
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
  private requestFor(request: CompletionRequest, target: ModelTarget): CompletionRequest {
    const { fallbacks: _fallbacks, ...rest } = request;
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
   * Generate embeddings using available provider
   */
  async embed(text: string): Promise<number[]> {
    // Try each provider that can embed; some implement embed() but don't support it
    let lastError: Error | undefined;
    for (const provider of this.providers.values()) {
      if (!provider.embed || !provider.isAvailable()) continue;
      try {
        return await provider.embed(text);
      } catch (error) {
        lastError = error as Error;
      }
    }

    throw lastError ?? new Error('No embedding-capable provider available.');
  }

  /**
   * Embed several texts with the first provider that can, batched where the provider supports it.
   * Returns one vector per text, in order.
   */
  async embedMany(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    let lastError: Error | undefined;
    for (const provider of this.providers.values()) {
      if (!provider.isAvailable() || (!provider.embedMany && !provider.embed)) continue;
      try {
        if (provider.embedMany) return await provider.embedMany(texts);
        const vectors: number[][] = [];
        for (const text of texts) vectors.push(await provider.embed!(text));
        return vectors;
      } catch (error) {
        lastError = error as Error;
      }
    }

    throw lastError ?? new Error('No embedding-capable provider available.');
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
    for (const totals of [this.totalUsage, ...(usageScope.getStore() ?? []).map(scope => scope.usage)]) {
      totals.promptTokens += usage.promptTokens;
      totals.completionTokens += usage.completionTokens;
      totals.totalTokens += usage.totalTokens;
      for (const key of ['cachedTokens', 'cacheWriteTokens', 'reasoningTokens'] as const) {
        if (usage[key]) totals[key] = (totals[key] ?? 0) + usage[key]!;
      }
      if (usage.estimatedCostUsd) {
        totals.estimatedCostUsd = (totals.estimatedCostUsd || 0) + usage.estimatedCostUsd;
      }
    }

    this.emitEvent('model.completed', {
      provider,
      model,
      purpose,
      tokens: usage.totalTokens,
      latencyMs,
    });
  }

  /** Emit event through event bus */
  private emitEvent(eventType: string, data: Record<string, unknown>): void {
    if (!this.eventBus) return;

    this.eventBus.publish({
      id: generateId('evt'),
      eventType,
      category: 'model',
      severity: 'info',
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
