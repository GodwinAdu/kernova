/**
 * Cloudflare Workers AI: chat and embeddings through its OpenAI-compatible endpoints, and
 * transcription and images through its own /ai/run/{model} API (inside the free 10,000
 * neurons a day)
 */

import { OpenAICompatibleProvider, type OpenAICompatibleConfig } from './openai-compatible-provider.js';
import type { GeneratedImage, ImageRequest, MediaFeature, Transcription, TranscriptionRequest } from './provider.js';
import { apiError, fetchWithRetry } from './http.js';
import { fromBase64, imageTypeOf, toBase64 } from './media.js';

export const CLOUDFLARE_TRANSCRIPTION_MODEL = '@cf/openai/whisper-large-v3-turbo';
export const CLOUDFLARE_IMAGE_MODEL = '@cf/black-forest-labs/flux-1-schnell';

export interface CloudflareAIConfig extends OpenAICompatibleConfig {
  /** Model for transcribe() (default: @cf/openai/whisper-large-v3-turbo) */
  transcriptionModel?: string;
  /** Model for generateImage() (default: @cf/black-forest-labs/flux-1-schnell) */
  imageModel?: string;
}

export class CloudflareAIProvider extends OpenAICompatibleProvider {
  private readonly imageModel: string;

  constructor(config: CloudflareAIConfig) {
    super({ ...config, transcriptionModel: config.transcriptionModel || CLOUDFLARE_TRANSCRIPTION_MODEL });
    this.imageModel = config.imageModel || CLOUDFLARE_IMAGE_MODEL;
  }

  override supports(feature: MediaFeature): boolean {
    return feature === 'transcription' || feature === 'images';
  }

  /** .../ai/v1 (OpenAI-compatible) → .../ai/run/{model} */
  private runUrl(model: string): string {
    return `${this.baseUrl.replace(/\/v1\/?$/, '/run')}/${model}`;
  }

  private async run<T>(model: string, body: Record<string, unknown>, label: string): Promise<T> {
    if (!this.isAvailable()) throw new Error(this.unavailableMessage());
    const response = await fetchWithRetry(this.runUrl(model), {
      method: 'POST',
      headers: await this.requestHeaders(),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    }, this.maxRetries);
    if (!response.ok) throw await apiError(`${this.name} ${label} error`, response);
    const data = await response.json() as { result?: T; success?: boolean; errors?: Array<{ message?: string }> };
    if (data.success === false || !data.result) {
      throw new Error(`${this.name} ${label} error: ${data.errors?.map(e => e.message).join('; ') || 'no result'}`);
    }
    return data.result;
  }

  override async transcribe(request: TranscriptionRequest): Promise<Transcription> {
    const model = this.transcriptionModel!;
    const result = await this.run<{ text?: string }>(model, {
      audio: toBase64(request.audio),
      ...(request.language && { language: request.language }),
      ...(request.prompt && { initial_prompt: request.prompt }),
    }, 'transcription');
    return { text: (result.text ?? '').trim(), provider: this.id, model };
  }

  async generateImage(request: ImageRequest): Promise<GeneratedImage> {
    const model = this.imageModel;
    const result = await this.run<{ image?: string }>(model, {
      prompt: request.prompt,
      ...(request.steps !== undefined && { steps: Math.min(Math.max(1, Math.round(request.steps)), 8) }),
      ...(request.seed !== undefined && { seed: request.seed }),
    }, 'image');
    if (!result.image) throw new Error(`${this.name} image error: the answer had no image`);
    const image = fromBase64(result.image);
    return { image, mimeType: imageTypeOf(image), provider: this.id, model };
  }
}
