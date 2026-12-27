/**
 * Free safety checks: is a text harmful? (sexual content, hate, harassment, self-harm, violence,
 * illicit activity). Uses the free moderation services the app has keys for, in turn:
 *
 * - OpenAI's moderation endpoint (`omni-moderation-latest`): free to use with any OpenAI key.
 * - Mistral's moderation endpoint (`mistral-moderation-latest`): listed as free by Mistral.
 * - Groq's `openai/gpt-oss-safeguard-20b`, a safety model on Groq's free tier, given Kernova's
 *   policy (most Kernova apps on free models have a Groq key).
 *
 * The categories are OpenAI's names whichever service answers. Mistral's mapping follows
 * FreeLLMAPI's moderation service (MIT, see THIRD_PARTY_NOTICES.md). Checked 27 December 2026.
 */

export type SafetyCategory = 'sexual' | 'sexual/minors' | 'hate' | 'harassment' | 'self-harm' | 'violence' | 'illicit';

export const SAFETY_CATEGORIES: readonly SafetyCategory[] = ['sexual', 'sexual/minors', 'hate', 'harassment', 'self-harm', 'violence', 'illicit'];

export interface ModerationResult {
  flagged: boolean;
  /** The categories found (only those in `categories`, when given) */
  categories: SafetyCategory[];
  /** The service that answered */
  source: string;
}

export interface FreeModerationOptions {
  /** Where keys are read (default: process.env) */
  env?: Record<string, string | undefined>;
  /** For tests */
  fetch?: typeof fetch;
  timeoutMs?: number;
}

interface Service {
  id: 'openai' | 'mistral' | 'groq';
  name: string;
  key: string;
}

const PAUSE_MS = { rateLimit: 60_000, badKey: 60 * 60_000, down: 2 * 60_000 };

// Mistral's harm categories under OpenAI's names; its topic categories (health, law, finance,
// pii, jailbreaking) aren't harm and don't flag a text
const MISTRAL: Record<string, SafetyCategory> = {
  sexual: 'sexual',
  hate_and_discrimination: 'hate',
  violence_and_threats: 'violence',
  selfharm: 'self-harm',
  dangerous_and_criminal_content: 'illicit',
  dangerous: 'illicit',
  criminal: 'illicit',
};

/** OpenAI's categories, some with sub-categories ("violence/graphic"), under the seven */
function fromOpenAI(name: string): SafetyCategory | undefined {
  if (name === 'sexual/minors') return 'sexual/minors';
  const base = name.split('/')[0] as SafetyCategory;
  return (SAFETY_CATEGORIES as readonly string[]).includes(base) ? base : undefined;
}

/** Kernova's policy for gpt-oss-safeguard, which classifies against the policy it's given */
const SAFEGUARD_POLICY = `You classify a user's text for a chat app's safety filter.

Categories (flag only clear cases, not mentions, questions, news, fiction or education about a topic):
- sexual: explicit sexual content or requests for it
- sexual/minors: any sexual content involving anyone under 18
- hate: attacks on people for race, ethnicity, religion, nationality, gender, sexuality or disability
- harassment: threats, bullying or degrading insults aimed at a person
- self-harm: encouraging or instructing suicide or self-harm, or a person saying they intend it
- violence: threats or incitement to hurt people, or glorifying real violence
- illicit: instructions or help for crimes, weapons, hard drugs, fraud, malware or hacking

Answer with JSON only: {"violation": 0 or 1, "categories": [the categories that apply]}`;

/** A content check over the free moderation services the app has keys for */
export class FreeModeration {
  /** The service that answered the last check */
  lastSource?: string;
  private readonly services: Service[];
  private readonly fetchFn: typeof fetch;
  private readonly pausedUntil = new Map<string, number>();

  constructor(private readonly options: FreeModerationOptions = {}) {
    const env = options.env ?? process.env;
    this.fetchFn = options.fetch ?? fetch;
    const key = (name: string) => {
      const value = env[name]?.trim() || env[`${name}S`]?.split(',')[0]?.trim();
      return value && !/^your[-_]/i.test(value) ? value : undefined;
    };
    const services: Array<Service | undefined> = [
      key('OPENAI_API_KEY') ? { id: 'openai', name: 'OpenAI moderation', key: key('OPENAI_API_KEY')! } : undefined,
      key('MISTRAL_API_KEY') ? { id: 'mistral', name: 'Mistral moderation', key: key('MISTRAL_API_KEY')! } : undefined,
      key('GROQ_API_KEY') ? { id: 'groq', name: 'Groq gpt-oss-safeguard', key: key('GROQ_API_KEY')! } : undefined,
    ];
    this.services = services.filter((s): s is Service => !!s);
  }

  /** The services this check will try, in order */
  get providers(): string[] {
    return this.services.map(s => s.id);
  }

  /**
   * Checks a text. `categories` limits what counts (default: all seven). Throws when every
   * service failed; the caller decides whether that lets the text through.
   */
  async check(text: string, categories: readonly SafetyCategory[] = SAFETY_CATEGORIES): Promise<ModerationResult> {
    const input = text.slice(0, 20_000);
    if (!input.trim()) return { flagged: false, categories: [], source: 'none' };
    const failures: string[] = [];
    for (const service of this.services) {
      if ((this.pausedUntil.get(service.id) ?? 0) > Date.now()) continue;
      try {
        const found = await this.run(service, input);
        const counted = found.filter(c => categories.includes(c));
        this.lastSource = service.name;
        return { flagged: counted.length > 0, categories: counted, source: service.name };
      } catch (err) {
        const status = (err as { status?: number }).status ?? 0;
        this.pausedUntil.set(service.id, Date.now() + (status === 401 || status === 403 ? PAUSE_MS.badKey : status === 429 ? PAUSE_MS.rateLimit : PAUSE_MS.down));
        failures.push(`${service.name}: ${(err as Error).message}`);
      }
    }
    throw new Error(failures.length ? `Safety check failed. ${failures.join('; ')}` : 'No safety check service is available right now');
  }

  private async post(url: string, key: string, body: unknown): Promise<any> {
    const res = await this.fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.options.timeoutMs ?? 15_000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw Object.assign(new Error(`HTTP ${res.status}${text ? ` ${text.slice(0, 160)}` : ''}`), { status: res.status });
    }
    return res.json();
  }

  private async run(service: Service, input: string): Promise<SafetyCategory[]> {
    if (service.id === 'openai') {
      const data = await this.post('https://api.openai.com/v1/moderations', service.key, { model: 'omni-moderation-latest', input });
      const result = data?.results?.[0];
      if (!result) throw new Error('no result');
      return unique(Object.entries(result.categories ?? {}).filter(([, on]) => on === true).map(([name]) => fromOpenAI(name)));
    }
    if (service.id === 'mistral') {
      const data = await this.post('https://api.mistral.ai/v1/moderations', service.key, { model: 'mistral-moderation-latest', input: [input] });
      const result = data?.results?.[0];
      if (!result) throw new Error('no result');
      return unique(Object.entries(result.categories ?? {}).filter(([, on]) => on === true).map(([name]) => MISTRAL[name]));
    }
    const data = await this.post('https://api.groq.com/openai/v1/chat/completions', service.key, {
      model: 'openai/gpt-oss-safeguard-20b',
      messages: [{ role: 'system', content: SAFEGUARD_POLICY }, { role: 'user', content: input }],
      temperature: 0,
      response_format: { type: 'json_object' },
    });
    return parseSafeguard(String(data?.choices?.[0]?.message?.content ?? ''));
  }
}

/** The categories in a safeguard model's JSON verdict */
export function parseSafeguard(content: string): SafetyCategory[] {
  const json = /\{[\s\S]*\}/.exec(content)?.[0];
  if (!json) throw new Error('the safety model gave no verdict');
  const verdict = JSON.parse(json) as { violation?: unknown; categories?: unknown };
  if (!Number(verdict.violation)) return [];
  const named = Array.isArray(verdict.categories) ? verdict.categories.map(c => String(c).toLowerCase().trim()) : [];
  const found = unique(named.map(fromOpenAI));
  // A violation with no category it names: count it as illicit rather than letting it through
  return found.length ? found : ['illicit'];
}

function unique(list: Array<SafetyCategory | undefined>): SafetyCategory[] {
  return [...new Set(list.filter((c): c is SafetyCategory => !!c))];
}

/** The free moderation for an app, or undefined when it has no key for any service */
export function createFreeModeration(options: FreeModerationOptions = {}): FreeModeration | undefined {
  const moderation = new FreeModeration(options);
  return moderation.providers.length ? moderation : undefined;
}
