import { afterEach, describe, expect, it } from 'vitest';
import { fakeServer, type FakeServer } from '../__tests__/fake-server.js';
import { OpenAICompatibleProvider } from './openai-compatible-provider.js';
import { GeminiProvider } from './gemini-provider.js';
import { VertexAIProvider } from './vertex-provider.js';
import { CloudflareAIProvider } from './cloudflare-provider.js';
import { KeyPoolProvider } from './key-pool.js';
import { ModelRouter } from './model-router.js';
import { createProviderFromConfig, PROVIDER_CATALOG } from './adapter-registry.js';
import type { ModelProvider } from './provider.js';

const servers: FakeServer[] = [];
afterEach(async () => {
  while (servers.length) await servers.pop()!.close();
});
async function serve(...args: Parameters<typeof fakeServer>) {
  const server = await fakeServer(...args);
  servers.push(server);
  return server;
}

const bytes = (text: string) => new TextEncoder().encode(text);

describe('OpenAI-style audio', () => {
  it('transcribes through /audio/transcriptions as a multipart upload', async () => {
    const api = await serve(() => ({ body: { text: '  hello there \n' } }));
    const groq = new OpenAICompatibleProvider({ id: 'groq', name: 'Groq', baseUrl: api.url, apiKey: 'k', transcriptionModel: 'whisper-large-v3-turbo' });
    const out = await groq.transcribe({ audio: bytes('RIFFfake'), filename: 'note.webm', language: 'en' });
    expect(out).toEqual({ text: 'hello there', provider: 'groq', model: 'whisper-large-v3-turbo' });
    const req = api.requests[0];
    expect(req.url).toBe('/audio/transcriptions');
    expect(req.headers.authorization).toBe('Bearer k');
    expect(req.headers['content-type']).toMatch(/^multipart\/form-data; boundary=/);
    expect(req.body).toContain('filename="note.webm"');
    expect(req.body).toContain('Content-Type: audio/webm');
    expect(req.body).toMatch(/name="model"\r\n\r\nwhisper-large-v3-turbo/);
    expect(req.body).toMatch(/name="language"\r\n\r\nen/);
  });

  it('speaks through /audio/speech, as WAV', async () => {
    const api = await serve(() => ({ headers: { 'content-type': 'audio/wav' }, body: bytes('RIFF....WAVE') }));
    const groq = new OpenAICompatibleProvider({ id: 'groq', name: 'Groq', baseUrl: api.url, apiKey: 'k', speechModel: 'canopylabs/orpheus-v1-english', speechVoice: 'troy' });
    const out = await groq.speak({ text: 'Hi' });
    expect(out.mimeType).toBe('audio/wav');
    expect(new TextDecoder().decode(out.audio)).toBe('RIFF....WAVE');
    expect(api.requests[0].url).toBe('/audio/speech');
    expect(api.requests[0].json).toEqual({ model: 'canopylabs/orpheus-v1-english', input: 'Hi', voice: 'troy', response_format: 'wav' });
  });

  it("offers neither without a model, so the router doesn't pick it", () => {
    const plain = new OpenAICompatibleProvider({ id: 'x', name: 'X', baseUrl: 'http://127.0.0.1:1', apiKey: 'k' });
    expect(plain.supports('transcription')).toBe(false);
    expect(plain.supports('speech')).toBe(false);
  });
});

describe('Gemini speech', () => {
  it('speaks through the Interactions API and returns its WAV', async () => {
    const wav = Buffer.from('RIFF0000WAVEfmt ').toString('base64');
    const api = await serve(() => ({
      body: { steps: [{ type: 'user_input' }, { type: 'model_output', content: [{ type: 'audio', data: wav, mime_type: 'audio/wav' }] }] },
    }));
    const gemini = new GeminiProvider({ apiKey: 'gk', baseUrl: api.url });
    const out = await gemini.speak({ text: 'Have a wonderful day!' });
    expect(out).toMatchObject({ mimeType: 'audio/wav', provider: 'gemini', model: 'gemini-3.8-flash-tts' });
    expect(new TextDecoder().decode(out.audio)).toBe('RIFF0000WAVEfmt ');
    const req = api.requests[0];
    expect(req.url).toBe('/interactions');
    expect(req.headers['x-goog-api-key']).toBe('gk');
    expect(req.json).toEqual({
      model: 'gemini-3.8-flash-tts',
      input: [{ type: 'user_input', content: [{ type: 'text', text: 'Have a wonderful day!' }] }],
      response_format: { type: 'audio' },
      generation_config: { speech_config: [{ voice: 'Kore' }] },
    });
  });

  it('says so when the answer has no audio', async () => {
    const api = await serve(() => ({ body: { steps: [] } }));
    await expect(new GeminiProvider({ apiKey: 'gk', baseUrl: api.url }).speak({ text: 'x' })).rejects.toThrow(/no audio/);
  });

  it("isn't offered on Vertex AI", () => {
    const vertex = new VertexAIProvider({ accessToken: 't', project: 'p' } as never);
    expect(vertex.supports('speech')).toBe(false);
  });
});

describe('Cloudflare Workers AI', () => {
  it('transcribes and makes images through /ai/run/{model}', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).toString('base64');
    const api = await serve(req => ({
      body: req.url.includes('whisper')
        ? { result: { text: ' Akwaaba ' }, success: true, errors: [], messages: [] }
        : { result: { image: png }, success: true, errors: [], messages: [] },
    }));
    const cf = new CloudflareAIProvider({ id: 'cloudflare', name: 'Cloudflare Workers AI', baseUrl: `${api.url}/accounts/a/ai/v1`, apiKey: 'cf' });
    expect(cf.supports('transcription')).toBe(true);
    expect(cf.supports('images')).toBe(true);
    expect(cf.supports('speech')).toBe(false);

    await expect(cf.transcribe({ audio: bytes('abc'), language: 'en', prompt: 'Kernova' }))
      .resolves.toEqual({ text: 'Akwaaba', provider: 'cloudflare', model: '@cf/openai/whisper-large-v3-turbo' });
    expect(api.requests[0].url).toBe('/accounts/a/ai/run/@cf/openai/whisper-large-v3-turbo');
    expect(api.requests[0].json).toEqual({ audio: Buffer.from('abc').toString('base64'), language: 'en', initial_prompt: 'Kernova' });

    const image = await cf.generateImage({ prompt: 'a kente pattern', steps: 20, seed: 7 });
    expect(image).toMatchObject({ mimeType: 'image/png', provider: 'cloudflare', model: '@cf/black-forest-labs/flux-1-schnell' });
    expect([...image.image]).toEqual([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    expect(api.requests[1].url).toBe('/accounts/a/ai/run/@cf/black-forest-labs/flux-1-schnell');
    expect(api.requests[1].json).toEqual({ prompt: 'a kente pattern', steps: 8, seed: 7 });
  });

  it("reports Cloudflare's errors", async () => {
    const api = await serve(() => ({ body: { result: null, success: false, errors: [{ message: 'neurons used up' }] } }));
    const cf = new CloudflareAIProvider({ id: 'cloudflare', name: 'Cloudflare', baseUrl: `${api.url}/ai/v1`, apiKey: 'cf' });
    await expect(cf.generateImage({ prompt: 'x' })).rejects.toThrow(/neurons used up/);
  });
});

describe('the catalog', () => {
  it('gives Groq Whisper and Orpheus, and Cloudflare its own provider class', () => {
    const groq = createProviderFromConfig({ ...PROVIDER_CATALOG.groq, id: 'groq', apiKey: 'k' });
    expect(groq.supports?.('transcription')).toBe(true);
    expect(groq.supports?.('speech')).toBe(true);
    const cf = createProviderFromConfig({ ...PROVIDER_CATALOG.cloudflare, id: 'cloudflare', apiKey: 'k' });
    expect(cf).toBeInstanceOf(CloudflareAIProvider);
    expect(groq.supports?.('images')).toBe(false);
  });

  it('a key pool passes media calls through', () => {
    const member = (key: string) => new OpenAICompatibleProvider({ id: 'groq', name: 'Groq', baseUrl: 'http://127.0.0.1:1', apiKey: key, transcriptionModel: 'w' });
    const pool = new KeyPoolProvider([member('a'), member('b')]);
    expect(pool.supports('transcription')).toBe(true);
    expect(pool.supports('images')).toBe(false);
  });
});

/** A provider that can only transcribe, answering `text` or failing with `error` */
function transcriber(id: string, text: string, error?: Error): ModelProvider & { calls: number } {
  const p = {
    id, name: id, calls: 0,
    isAvailable: () => true,
    complete: async () => { throw new Error('not used'); },
    transcribe: async () => { p.calls++; if (error) throw error; return { text, provider: id, model: 'w' }; },
  };
  return p;
}

describe('ModelRouter media calls', () => {
  const audio = { audio: bytes('x') };
  const router = (providers: ModelProvider[], first = providers[0].id) =>
    new ModelRouter({ routing: { default: { provider: first, model: '' } }, providers, recoveryChecks: false });

  it('starts with the default provider, and moves on when one fails', async () => {
    const busy = transcriber('groq', 'from groq', Object.assign(new Error('rate limited (429)'), { status: 429 }));
    const cf = transcriber('cloudflare', 'from cloudflare');
    const r = router([cf, busy], 'groq');
    await expect(r.transcribe(audio)).resolves.toMatchObject({ text: 'from cloudflare' });
    expect(busy.calls).toBe(1);
    // groq is paused now, so the next call goes straight to cloudflare
    await r.transcribe(audio);
    expect(busy.calls).toBe(1);
    expect(cf.calls).toBe(2);
  });

  it('uses only the provider asked for', async () => {
    const a = transcriber('groq', 'a');
    const b = transcriber('cloudflare', 'b');
    await expect(router([a, b]).transcribe({ ...audio, provider: 'cloudflare' })).resolves.toMatchObject({ text: 'b' });
    await expect(router([a, b]).transcribe({ ...audio, provider: 'openai' })).rejects.toThrow(/openai can't transcribe audio here/);
  });

  it('names the free keys when nothing here can do it', async () => {
    const r = router([transcriber('groq', 'a')]);
    await expect(r.generateImage({ prompt: 'x' })).rejects.toThrow(/No provider here can make images\. Free: Cloudflare Workers AI/);
    await expect(r.speak({ text: 'x' })).rejects.toThrow(/Free: a free Gemini key/);
  });

  it('says what each provider did when all fail', async () => {
    const a = transcriber('groq', 'a', Object.assign(new Error('bad key (401)'), { status: 401 }));
    const b = transcriber('cloudflare', 'b', Object.assign(new Error('down (503)'), { status: 503 }));
    await expect(router([a, b]).transcribe(audio)).rejects.toThrow(/All 2 models failed\. groq\/transcription: API key rejected.*cloudflare\/transcription: provider error/);
  });
});
