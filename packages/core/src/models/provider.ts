/**
 * Model Provider Interface
 * 
 * Pillar: Reasoning — "How should we think?"
 * 
 * This is the abstract contract that all model providers implement.
 * The runtime interacts with this interface — never directly with
 * provider-specific APIs.
 */

import type {
  CompletionRequest,
  CompletionResponse,
  ModelInfo,
  ModelProviderId,
  StreamChunk,
} from '@kernova/types';

/**
 * Abstract model provider interface.
 * Every provider (OpenAI, Anthropic, Ollama) implements this.
 */
export interface ModelProvider {
  /** Provider identifier */
  readonly id: ModelProviderId;

  /** Human-readable name */
  readonly name: string;

  /** Model used when a request doesn't name one */
  readonly defaultModel?: string;

  /** Whether this provider is currently available */
  isAvailable(): boolean;

  /**
   * Send a completion request to the model
   */
  complete(request: CompletionRequest): Promise<CompletionResponse>;

  /**
   * Stream a completion response token-by-token.
   * Returns an async generator yielding chunks.
   * Optional — if not implemented, ModelRouter will simulate with complete().
   */
  stream?(request: CompletionRequest): AsyncGenerator<StreamChunk>;

  /**
   * Generate embeddings for text (optional — not all providers support this)
   */
  embed?(text: string): Promise<number[]>;

  /**
   * Embed several texts, batched into as few requests as the API allows.
   * Returns one vector per text, in order.
   */
  embedMany?(texts: string[]): Promise<number[][]>;

  /**
   * The model embed() and embedMany() use. Vectors from different models can't be compared, so
   * the router records it with the vectors' first use (ModelRouter.embed)
   */
  embeddingModelName?(): string;

  /**
   * The models this provider offers, as its API reports them (with context window and
   * capabilities when the API includes them)
   */
  listModels?(): Promise<ModelInfo[]>;

  /** Whether transcribe(), speak() or generateImage() work here (default: when the method exists) */
  supports?(feature: MediaFeature): boolean;

  /** Speech to text */
  transcribe?(request: TranscriptionRequest): Promise<Transcription>;

  /** Text to speech */
  speak?(request: SpeechRequest): Promise<SpeechAudio>;

  /** An image from a text prompt */
  generateImage?(request: ImageRequest): Promise<GeneratedImage>;
}

export type MediaFeature = 'transcription' | 'speech' | 'images';

export interface TranscriptionRequest {
  /** The recording (flac, mp3, mp4, m4a, ogg, wav or webm) */
  audio: Uint8Array;
  /** Its type, e.g. audio/webm (default: from filename, else audio/wav) */
  mimeType?: string;
  /** Its file name, e.g. note.webm (some APIs use the extension to read it) */
  filename?: string;
  /** The language spoken (ISO-639-1, e.g. en), when known: faster and more accurate */
  language?: string;
  /** Words or spellings to expect */
  prompt?: string;
  /** Use this provider only (ModelRouter.transcribe) */
  provider?: ModelProviderId;
}

export interface Transcription {
  text: string;
  provider: ModelProviderId;
  model: string;
}

export interface SpeechRequest {
  text: string;
  /** The provider's voice name (default: its own default) */
  voice?: string;
  /** Use this provider only (ModelRouter.speak) */
  provider?: ModelProviderId;
}

export interface SpeechAudio {
  audio: Uint8Array;
  /** e.g. audio/wav or audio/mpeg */
  mimeType: string;
  provider: ModelProviderId;
  model: string;
}

export interface ImageRequest {
  prompt: string;
  /** Diffusion steps, where the model takes them (more is slower and better) */
  steps?: number;
  /** For a repeatable image */
  seed?: number;
  /** Use this provider only (ModelRouter.generateImage) */
  provider?: ModelProviderId;
}

export interface GeneratedImage {
  image: Uint8Array;
  /** e.g. image/jpeg or image/png */
  mimeType: string;
  provider: ModelProviderId;
  model: string;
}

/**
 * Provider registration entry
 */
export interface ProviderRegistration {
  provider: ModelProvider;
  priority: number;
}
