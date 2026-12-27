import { describe, expect, it } from 'vitest';
import { checkKey, keyProblem, setEnvKey } from './free-key.js';

const reply = (status: number) => (async () => new Response('{}', { status })) as unknown as typeof fetch;

describe('free key', () => {
  it('catches a paste that is not a key, and lets an empty answer skip', () => {
    expect(keyProblem('groq', '')).toBeUndefined();
    expect(keyProblem('groq', 'gsk_abc123')).toBeUndefined();
    expect(keyProblem('groq', 'sk-proj-abc')).toBe('Groq keys start with gsk_');
    expect(keyProblem('gemini', 'AIzaSyAbc')).toBeUndefined();
    expect(keyProblem('gemini', 'gsk_abc')).toBe('Google Gemini keys start with AIza');
    expect(keyProblem('groq', 'gsk_abc def')).toBe('A key has no spaces: paste just the key');
  });

  it("fills in the env file's commented line, or adds one", () => {
    const env = '# AI models\n# GROQ_API_KEY=\n# GEMINI_API_KEY=\n';
    expect(setEnvKey(env, 'GROQ_API_KEY', 'gsk_x')).toBe('# AI models\nGROQ_API_KEY=gsk_x\n# GEMINI_API_KEY=\n');
    expect(setEnvKey('A=1', 'GEMINI_API_KEY', 'AIza_y')).toBe('A=1\nGEMINI_API_KEY=AIza_y\n');
  });

  it('asks the provider whether the key works', async () => {
    expect(await checkKey('groq', 'gsk_x', reply(200))).toBe('ok');
    expect(await checkKey('groq', 'gsk_x', reply(401))).toBe('rejected');
    expect(await checkKey('gemini', 'AIza_x', reply(400))).toBe('rejected');
    expect(await checkKey('gemini', 'AIza_x', reply(503))).toBe('unreachable');
    expect(await checkKey('groq', 'gsk_x', (async () => { throw new Error('offline'); }) as unknown as typeof fetch)).toBe('unreachable');
  });
});
