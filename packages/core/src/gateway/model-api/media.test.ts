import { afterEach, describe, expect, it } from 'vitest';
import { KernovaKernel } from '../../kernel.js';
import type { ImageRequest, ModelProvider, SpeechRequest, TranscriptionRequest } from '../../models/provider.js';

/** A provider that transcribes, speaks and draws, and keeps what it was asked */
function mediaProvider(id = 'media', can: { speech?: boolean } = {}) {
  const asked: { transcribe: TranscriptionRequest[]; speak: SpeechRequest[]; images: ImageRequest[] } = { transcribe: [], speak: [], images: [] };
  const p: ModelProvider & { asked: typeof asked } = {
    asked,
    id,
    name: id,
    defaultModel: `${id}-1`,
    isAvailable: () => true,
    supports: feature => feature !== 'speech' || can.speech !== false,
    async complete(req) {
      return { content: 'ok', model: req.model, provider: id, usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }, metadata: { latencyMs: 1, finishReason: 'stop' } };
    },
    async *stream() { yield { content: '', done: true }; },
    async transcribe(req) {
      asked.transcribe.push(req);
      return { text: `heard ${req.audio.length} bytes`, provider: id, model: 'whisper' };
    },
    async speak(req) {
      asked.speak.push(req);
      return { audio: new Uint8Array([82, 73, 70, 70]), mimeType: 'audio/wav', provider: id, model: 'voice' };
    },
    async generateImage(req) {
      asked.images.push(req);
      return { image: new Uint8Array([0xff, 0xd8, 0xff, 0x01]), mimeType: 'image/jpeg', provider: id, model: 'painter' };
    },
  };
  return p;
}

const kernels: KernovaKernel[] = [];
afterEach(async () => {
  while (kernels.length) await kernels.pop()!.stop();
});

async function start(providers: ModelProvider[], models: unknown = true) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const kernel = new KernovaKernel({ environment: 'production', ephemeral: true, providers, gateway: { port, auth: { tokens: ['t'] }, models: models as never } });
  kernels.push(kernel);
  await kernel.start();
  await kernel.gateway.start();
  const url = (path: string) => `http://127.0.0.1:${port}/models${path}`;
  const auth = { Authorization: 'Bearer t' };
  const json = (path: string, body: unknown) =>
    fetch(url(path), { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { url, auth, json };
}

describe('model API: speech, transcription and images', () => {
  it('transcribes a multipart upload, keeping its bytes, type and fields', async () => {
    const p = mediaProvider();
    const { url, auth } = await start([p]);
    const form = new FormData();
    const audio = new Uint8Array(3000).map((_, i) => i % 256);
    form.append('file', new Blob([audio], { type: 'audio/webm' }), 'note.webm');
    form.append('model', 'whisper-1');
    form.append('language', 'en');
    const res = await fetch(url('/v1/audio/transcriptions'), { method: 'POST', headers: auth, body: form });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: 'heard 3000 bytes' });
    const got = p.asked.transcribe[0];
    expect([...got.audio]).toEqual([...audio]);
    expect(got).toMatchObject({ mimeType: 'audio/webm', filename: 'note.webm', language: 'en' });
    // whisper-1 is a client's own name: any provider that can
    expect(got.provider).toBeUndefined();

    const text = new FormData();
    text.append('file', new Blob([new Uint8Array([1, 2])], { type: 'audio/wav' }), 'a.wav');
    text.append('response_format', 'text');
    const plain = await fetch(url('/v1/audio/transcriptions'), { method: 'POST', headers: auth, body: text });
    expect(await plain.text()).toBe('heard 2 bytes');
  });

  it('refuses a transcription without a file, and JSON instead of a form', async () => {
    const { url, auth, json } = await start([mediaProvider()]);
    const res = await fetch(url('/v1/audio/transcriptions'), { method: 'POST', headers: auth, body: new FormData() });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toMatch(/field named file/);
    expect((await json('/v1/audio/transcriptions', { file: 'x' })).status).toBe(400);
  });

  it('speaks, as audio, with the voice asked for', async () => {
    const p = mediaProvider();
    const { json } = await start([p]);
    const res = await json('/v1/audio/speech', { input: 'Akwaaba!', voice: 'Arista-PlayAI', model: 'tts-1' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('audio/wav');
    expect(res.headers.get('x-kernova-provider')).toBe('media');
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([82, 73, 70, 70]);
    expect(p.asked.speak[0]).toMatchObject({ text: 'Akwaaba!', voice: 'Arista-PlayAI' });
    expect((await json('/v1/audio/speech', { input: '  ' })).status).toBe(400);
    expect((await json('/v1/audio/speech', { input: 'x'.repeat(4097) })).status).toBe(400);
  });

  it('makes images as base64, one call each, with seeds in turn', async () => {
    const p = mediaProvider();
    const { json } = await start([p]);
    const res = await json('/v1/images/generations', { prompt: 'A lion in kente', n: 2, seed: 7 });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toEqual([{ b64_json: '/9j/AQ==', mime_type: 'image/jpeg' }, { b64_json: '/9j/AQ==', mime_type: 'image/jpeg' }]);
    expect(p.asked.images.map(r => r.seed)).toEqual([7, 8]);
    expect((await json('/v1/images/generations', { prompt: 'x', n: 5 })).status).toBe(400);
    expect((await json('/v1/images/generations', { prompt: 'x', response_format: 'url' })).status).toBe(400);
  });

  it('uses only the provider a model names, and says 501 when nothing here can', async () => {
    const a = mediaProvider('a');
    const b = mediaProvider('b');
    const { json } = await start([a, b]);
    expect((await json('/v1/images/generations', { prompt: 'x', model: 'b' })).headers.get('x-kernova-provider')).toBe('b');
    expect(a.asked.images).toHaveLength(0);

    const mute = mediaProvider('mute', { speech: false });
    const other = await start([mute]);
    const res = await other.json('/v1/audio/speech', { input: 'hello' });
    expect(res.status).toBe(501);
    expect((await res.json()).error.message).toMatch(/No provider here can speak/);
  });

  it('takes model API bodies over the gateway’s 1 MB, up to its own limit', async () => {
    const p = mediaProvider();
    const { url, auth } = await start([p], { maxBodyBytes: 3 * 1024 * 1024 });
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(2 * 1024 * 1024)], { type: 'audio/wav' }), 'long.wav');
    const res = await fetch(url('/v1/audio/transcriptions'), { method: 'POST', headers: auth, body: form });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: `heard ${2 * 1024 * 1024} bytes` });
  });
});
