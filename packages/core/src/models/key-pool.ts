/**
 * Several API keys for one provider (`GROQ_API_KEYS=key1,key2`): requests take turns between the
 * keys, and a key that's rate-limited, out of quota, or refused rests while the others answer.
 *
 * The keys must be the developer's own (for example one per project or team member, where the
 * provider allows that). Spreading one person's use over borrowed or bought keys breaks most
 * providers' terms.
 */

import type { CompletionRequest, CompletionResponse, ModelInfo, StreamChunk } from '@kernova/types';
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
import { classifyModelError, type FailureKind } from './failover.js';

/** Failures that belong to the key, so another key may still work */
const KEY_FAILURES = new Set<FailureKind>(['auth', 'forbidden', 'quota', 'rate_limit']);

/** How long a key rests after each kind of failure (a provider's Retry-After wins for rate limits) */
const REST_MS: Partial<Record<FailureKind, number>> = {
  auth: 10 * 60_000,
  forbidden: 30 * 60_000,
  quota: 60 * 60_000,
  rate_limit: 30_000,
};

/** One provider per key; they must be the same provider with different keys */
export class KeyPoolProvider implements ModelProvider {
  readonly id: string;
  readonly name: string;
  readonly defaultModel?: string;
  private next = 0;
  private readonly restingUntil: number[];

  constructor(private readonly members: ModelProvider[], private readonly now: () => number = Date.now) {
    if (!members.length) throw new Error('KeyPoolProvider needs at least one provider');
    this.id = members[0].id;
    this.name = members[0].name;
    this.defaultModel = members[0].defaultModel;
    this.restingUntil = members.map(() => 0);
  }

  /** How many keys the pool has */
  get size(): number {
    return this.members.length;
  }

  isAvailable(): boolean {
    return this.members.some(m => m.isAvailable());
  }

  complete(request: CompletionRequest): Promise<CompletionResponse> {
    return this.withKey(member => member.complete(request));
  }

  async *stream(request: CompletionRequest): AsyncGenerator<StreamChunk> {
    let lastError: unknown;
    for (const index of this.order()) {
      const member = this.members[index];
      let started = false;
      try {
        const chunks = member.stream ? member.stream(request) : this.simulated(member, request);
        for await (const chunk of chunks) {
          started = true;
          yield chunk;
        }
        return;
      } catch (error) {
        // Text already reached the caller: another key would start a second answer
        if (started || !this.rest(index, error)) throw error;
        lastError = error;
      }
    }
    throw lastError;
  }

  supports(feature: MediaFeature): boolean {
    const member = this.members[0];
    const method = feature === 'transcription' ? member.transcribe : feature === 'speech' ? member.speak : member.generateImage;
    return typeof method === 'function' && (member.supports?.(feature) ?? true);
  }

  transcribe(request: TranscriptionRequest): Promise<Transcription> {
    return this.withKey(member => {
      if (!member.transcribe) throw new Error(`${this.name} can't transcribe.`);
      return member.transcribe(request);
    });
  }

  speak(request: SpeechRequest): Promise<SpeechAudio> {
    return this.withKey(member => {
      if (!member.speak) throw new Error(`${this.name} can't speak.`);
      return member.speak(request);
    });
  }

  generateImage(request: ImageRequest): Promise<GeneratedImage> {
    return this.withKey(member => {
      if (!member.generateImage) throw new Error(`${this.name} can't make images.`);
      return member.generateImage(request);
    });
  }

  embeddingModelName(): string {
    return this.members[0].embeddingModelName?.() ?? '';
  }

  embed(text: string): Promise<number[]> {
    return this.withKey(member => {
      if (!member.embed) throw new Error(`${this.name} can't embed.`);
      return member.embed(text);
    });
  }

  embedMany(texts: string[]): Promise<number[][]> {
    return this.withKey(async member => {
      if (member.embedMany) return member.embedMany(texts);
      if (!member.embed) throw new Error(`${this.name} can't embed.`);
      const vectors: number[][] = [];
      for (const text of texts) vectors.push(await member.embed(text));
      return vectors;
    });
  }

  listModels(): Promise<ModelInfo[]> {
    return this.withKey(member => {
      if (!member.listModels) throw new Error(`${this.name} can't list its models.`);
      return member.listModels();
    });
  }

  /** Runs `fn` with each key in turn until one isn't refused for a reason that belongs to the key */
  private async withKey<T>(fn: (member: ModelProvider) => Promise<T>): Promise<T> {
    let lastError: unknown;
    for (const index of this.order()) {
      try {
        return await fn(this.members[index]);
      } catch (error) {
        if (!this.rest(index, error)) throw error;
        lastError = error;
      }
    }
    throw lastError;
  }

  /**
   * The keys to try: from the next one in turn, rested keys first; keys still resting go last,
   * so a request is still tried when every key is resting
   */
  private order(): number[] {
    const start = this.next;
    this.next = (this.next + 1) % this.members.length;
    const all = this.members.map((_, i) => (start + i) % this.members.length)
      .filter(i => this.members[i].isAvailable());
    const at = this.now();
    return [...all.filter(i => this.restingUntil[i] <= at), ...all.filter(i => this.restingUntil[i] > at)];
  }

  /** Rests the key when the failure is the key's; returns whether another key is worth trying */
  private rest(index: number, error: unknown): boolean {
    const failure = classifyModelError(error);
    if (!KEY_FAILURES.has(failure.kind)) return false;
    const ms = failure.kind === 'rate_limit' && failure.retryAfterMs ? failure.retryAfterMs : REST_MS[failure.kind] ?? 0;
    this.restingUntil[index] = this.now() + ms;
    return true;
  }

  private async *simulated(member: ModelProvider, request: CompletionRequest): AsyncGenerator<StreamChunk> {
    const response = await member.complete(request);
    yield {
      content: response.content,
      done: true,
      provider: response.provider,
      model: response.model,
      finishReason: response.metadata.finishReason,
      usage: response.usage,
      toolCalls: response.toolCalls,
    };
  }
}

/** The environment variable that lists several keys: GROQ_API_KEY → GROQ_API_KEYS */
export function keysEnvName(apiKeyEnv: string): string {
  return `${apiKeyEnv}S`;
}

/** The keys in a comma-separated list, trimmed, each once */
export function parseKeys(value: string | undefined): string[] {
  return [...new Set((value ?? '').split(',').map(k => k.trim()).filter(Boolean))];
}
