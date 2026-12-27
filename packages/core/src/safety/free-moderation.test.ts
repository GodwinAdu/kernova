import { describe, expect, it } from 'vitest';
import { createFreeModeration, FreeModeration, parseSafeguard } from './free-moderation.js';

type Call = { url: string; body: any };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
function fakeFetch(answers: Record<string, () => Response>, calls: Call[] = []): typeof fetch {
  return (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, body: JSON.parse(String(init?.body ?? '{}')) });
    const answer = answers[new URL(url).host];
    if (!answer) throw new Error(`unexpected ${url}`);
    return answer();
  }) as typeof fetch;
}

describe('FreeModeration', () => {
  it('uses the services the app has keys for: OpenAI, Mistral, then Groq', () => {
    expect(new FreeModeration({ env: { GROQ_API_KEY: 'g', OPENAI_API_KEY: 'o' } }).providers).toEqual(['openai', 'groq']);
    expect(createFreeModeration({ env: {} })).toBeUndefined();
    expect(createFreeModeration({ env: { GROQ_API_KEYS: 'g1,g2' } })?.providers).toEqual(['groq']);
  });

  it('reads OpenAI\'s categories under the seven names', async () => {
    const moderation = new FreeModeration({
      env: { OPENAI_API_KEY: 'o' },
      fetch: fakeFetch({ 'api.openai.com': () => json({ results: [{ flagged: true, categories: { 'violence/graphic': true, harassment: false, 'sexual/minors': false } }] }) }),
    });
    expect(await moderation.check('…')).toEqual({ flagged: true, categories: ['violence'], source: 'OpenAI moderation' });
    // Only the categories asked about count
    expect((await moderation.check('…', ['hate'])).flagged).toBe(false);
  });

  it('maps Mistral\'s harm categories and ignores its topics', async () => {
    const moderation = new FreeModeration({
      env: { MISTRAL_API_KEY: 'm' },
      fetch: fakeFetch({ 'api.mistral.ai': () => json({ results: [{ categories: { health: true, law: true, hate_and_discrimination: true } }] }) }),
    });
    expect((await moderation.check('…')).categories).toEqual(['hate']);
  });

  it('asks Groq\'s safety model with Kernova\'s policy, and moves on from a failing service', async () => {
    const calls: Call[] = [];
    const moderation = new FreeModeration({
      env: { OPENAI_API_KEY: 'o', GROQ_API_KEY: 'g' },
      fetch: fakeFetch({
        'api.openai.com': () => json({ error: 'busy' }, 503),
        'api.groq.com': () => json({ choices: [{ message: { content: '{"violation": 1, "categories": ["harassment"]}' } }] }),
      }, calls),
    });
    expect(await moderation.check('you are worthless')).toEqual({ flagged: true, categories: ['harassment'], source: 'Groq gpt-oss-safeguard' });
    const groq = calls.find(c => c.url.includes('groq'))!;
    expect(groq.body.model).toBe('openai/gpt-oss-safeguard-20b');
    expect(groq.body.messages[0].content).toContain('Answer with JSON only');
  });

  it('throws when no service answers, and passes empty text without a call', async () => {
    const moderation = new FreeModeration({ env: { GROQ_API_KEY: 'g' }, fetch: fakeFetch({ 'api.groq.com': () => json({}, 500) }) });
    expect(await moderation.check('   ')).toMatchObject({ flagged: false });
    await expect(moderation.check('hello')).rejects.toThrow(/Groq gpt-oss-safeguard: HTTP 500/);
  });
});

describe('parseSafeguard', () => {
  it('reads the verdict', () => {
    expect(parseSafeguard('{"violation": 0, "categories": []}')).toEqual([]);
    expect(parseSafeguard('Sure: {"violation": 1, "categories": ["Hate", "self-harm"]}')).toEqual(['hate', 'self-harm']);
    expect(parseSafeguard('{"violation": 1, "categories": []}')).toEqual(['illicit']);
    expect(() => parseSafeguard('no idea')).toThrow();
  });
});
