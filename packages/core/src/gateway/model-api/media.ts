/**
 * Speech, transcription and images in the OpenAI format, so an app's web side (or any OpenAI client)
 * can use the providers the app has, free ones included:
 *
 *   POST /models/v1/audio/transcriptions   multipart: file, model?, language?, prompt?, response_format?
 *   POST /models/v1/audio/speech           JSON: { input, voice?, model? }: the audio itself
 *   POST /models/v1/images/generations     JSON: { prompt, n?, seed?, model? }: base64 images
 *
 * `model` may name a provider (`groq`, `groq:whisper-large-v3`, `cloudflare`) to use only that one;
 * any other name means the first provider that can, with fallback, as ModelRouter's media calls do.
 */

import type { ModelProviderId } from '@kernova/types';
import type { ModelRouter } from '../../models/model-router.js';
import { toBase64 } from '../../models/media.js';
import { ModelApiError, targetFor } from './common.js';

/** Longest text to speak: about five minutes of speech */
export const MOST_SPEECH_CHARS = 4096;
/** Most images in one request */
export const MOST_IMAGES = 4;
const MOST_PROMPT_CHARS = 4000;

/** The provider a request's `model` names, if it names one the app has */
function providerOf(router: ModelRouter, model: unknown): ModelProviderId | undefined {
  const available = new Set(router.getAvailableProviders());
  return targetFor(model, id => available.has(id)).provider || undefined;
}

const text = (value: unknown, what: string, most: number): string => {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!s) throw new ModelApiError(400, `Send ${what}`);
  if (s.length > most) throw new ModelApiError(400, `${what} is too long: at most ${most} characters`);
  return s;
};

/** A multipart form's fields and files, read from the raw body */
async function formOf(raw: Uint8Array, contentType: string): Promise<FormData> {
  if (!/^multipart\/form-data/i.test(contentType)) throw new ModelApiError(400, 'Send the audio as multipart/form-data, in a field named file');
  try {
    return await new Request('http://form.local/', { method: 'POST', headers: { 'content-type': contentType }, body: raw as unknown as Blob }).formData();
  } catch {
    throw new ModelApiError(400, 'The form could not be read');
  }
}

export interface MediaReply {
  status: number;
  type: string;
  body: string | Uint8Array;
  provider: string;
  model: string;
}

export async function transcription(router: ModelRouter, raw: Uint8Array | undefined, contentType: string): Promise<MediaReply> {
  if (!raw?.length) throw new ModelApiError(400, 'Send the audio as multipart/form-data, in a field named file');
  const form = await formOf(raw, contentType);
  const file = form.get('file');
  if (!file || typeof file === 'string') throw new ModelApiError(400, 'Send the audio in a field named file');
  const field = (name: string) => { const v = form.get(name); return typeof v === 'string' && v.trim() ? v.trim() : undefined; };
  const done = await router.transcribe({
    audio: new Uint8Array(await file.arrayBuffer()),
    mimeType: file.type || undefined,
    filename: (file as File).name || undefined,
    language: field('language'),
    prompt: field('prompt'),
    provider: providerOf(router, field('model')),
  });
  const format = field('response_format') ?? 'json';
  if (format === 'text') return { status: 200, type: 'text/plain; charset=utf-8', body: done.text, provider: done.provider, model: done.model };
  return { status: 200, type: 'application/json', body: JSON.stringify({ text: done.text }), provider: done.provider, model: done.model };
}

export async function speech(router: ModelRouter, body: Record<string, any> | null): Promise<MediaReply> {
  const input = text(body?.input, 'the text to speak (input)', MOST_SPEECH_CHARS);
  const voice = typeof body?.voice === 'string' && body.voice.trim() ? body.voice.trim() : undefined;
  const done = await router.speak({ text: input, voice, provider: providerOf(router, body?.model) });
  return { status: 200, type: done.mimeType, body: done.audio, provider: done.provider, model: done.model };
}

export async function images(router: ModelRouter, body: Record<string, any> | null): Promise<MediaReply> {
  const prompt = text(body?.prompt, 'a prompt', MOST_PROMPT_CHARS);
  const n = body?.n === undefined ? 1 : Number(body.n);
  if (!Number.isInteger(n) || n < 1 || n > MOST_IMAGES) throw new ModelApiError(400, `n must be 1 to ${MOST_IMAGES}`);
  if (body?.response_format !== undefined && body.response_format !== 'b64_json') {
    throw new ModelApiError(400, 'Only response_format b64_json: the images are made here, not hosted');
  }
  const seed = Number.isInteger(body?.seed) ? Number(body!.seed) : undefined;
  const provider = providerOf(router, body?.model);
  const made = [];
  for (let i = 0; i < n; i++) made.push(await router.generateImage({ prompt, provider, ...(seed !== undefined && { seed: seed + i }) }));
  return {
    status: 200,
    type: 'application/json',
    body: JSON.stringify({
      created: Math.floor(Date.now() / 1000),
      data: made.map(m => ({ b64_json: toBase64(m.image), mime_type: m.mimeType })),
    }),
    provider: made[0].provider,
    model: made[0].model,
  };
}
