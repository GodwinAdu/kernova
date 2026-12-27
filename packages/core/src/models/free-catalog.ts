/**
 * Kernova's list of free models, and the chain `model: 'free'` builds from it.
 *
 * Kernova pays for no models: `free` uses the free tiers of the providers whose keys the app has
 * (the developer's own keys, from each provider's sign-up page). The chain tries the best model
 * first and falls back through the rest when one is rate-limited, out of quota, or down.
 *
 * Every entry says when its limits were checked and on which page. Providers change free tiers
 * often (GitHub Models closed in July 2026; Mistral's free mode no longer covers the API), so an
 * entry whose limits couldn't be read on the provider's own pages has `limitsChecked: false`.
 *
 * Profiles:
 * - `free` or `free:smart`: the strongest model first
 * - `free:fast`: the fastest model first
 * - `free:tools`: only models that can call tools
 * - `free:vision`: only models that can see images, strongest first (for agents that read photos,
 *   receipts or screenshots, also when the image comes as a link or through a tool)
 * Whatever the profile, a request is only sent to models that can take it: tool calls go to
 * models that can call tools, images to models that can see, long prompts to models with room.
 *
 * Ranks and the idea of a ranked free pool follow FreeLLMAPI (MIT,
 * github.com/tashfeenahmed/freellmapi); the list itself is Kernova's own.
 */

import type { CompletionRequest } from '@kernova/types';
import type { ModelTarget } from './failover.js';

/** The provider ID that stands for the free chain: `{ provider: 'free', model: 'fast' }` */
export const FREE_PROVIDER = 'free';

export type FreeProfile = 'smart' | 'fast' | 'tools' | 'vision';
export const FREE_PROFILES: readonly FreeProfile[] = ['smart', 'fast', 'tools', 'vision'];

/** When a free allowance starts again */
export type FreeReset =
  | 'daily-utc'        // 00:00 UTC
  | 'daily-pacific'    // midnight Pacific time
  | 'daily'            // daily, the provider doesn't say when
  | 'monthly'
  | 'never';           // a one-time trial

export interface FreeLimits {
  requestsPerMinute?: number;
  requestsPerDay?: number;
  requestsPerMonth?: number;
  tokensPerMinute?: number;
  tokensPerDay?: number;
  /** Provider-specific units per day (Cloudflare's neurons) */
  unitsPerDay?: { amount: number; unit: string };
  reset: FreeReset;
  /** Limits are shared by every free model of the provider (OpenRouter's daily free requests) */
  sharedAcrossModels?: boolean;
}

export interface FreeModel {
  provider: string;
  model: string;
  name: string;
  /** 1 is the strongest */
  qualityRank: number;
  /** 1 is the fastest */
  speedRank: number;
  contextTokens: number;
  /** Calls tools. False also when the provider's pages don't say */
  tools: boolean;
  /** Takes images */
  vision: boolean;
  /**
   * 'trial': free credits that run out (Cerebras' 30-day credits, Cohere's trial keys).
   * 'keyless': answers with no key at all (LLM7, AI Horde): weakest and least private, tried last
   */
  tier: 'free' | 'trial' | 'keyless';
  limits: FreeLimits;
  /** When the limits were checked (YYYY-MM-DD) */
  checkedOn: string;
  /** The provider's page the limits come from */
  source: string;
  /** False when the provider's public pages don't give the numbers */
  limitsChecked: boolean;
  notes?: string;
}

/** How to get a key for each provider in the list */
export interface FreeProviderInfo {
  provider: string;
  name: string;
  /** Environment variables that set it up */
  env: string[];
  signupUrl: string;
  /** What a developer should know before using it */
  terms?: string;
  /** Works with no key: env lists the optional key that raises its limits */
  keyless?: boolean;
  /**
   * Off in production unless the app names it (KERNOVA_FREE_ALLOW=llm7,aihorde): its terms don't
   * clearly allow production use, or strangers can read the prompts (decision 5 of the plan)
   */
  restricted?: boolean;
  /**
   * An unofficial gateway that resells other providers' models (decision 2): off everywhere, even
   * while developing, until the app names it in KERNOVA_FREE_ALLOW
   */
  unofficial?: boolean;
}

export const FREE_PROVIDERS: Record<string, FreeProviderInfo> = {
  groq: {
    provider: 'groq',
    name: 'Groq',
    env: ['GROQ_API_KEY'],
    signupUrl: 'https://console.groq.com/keys',
  },
  cloudflare: {
    provider: 'cloudflare',
    name: 'Cloudflare Workers AI',
    env: ['CLOUDFLARE_AI_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'],
    signupUrl: 'https://dash.cloudflare.com/profile/api-tokens',
  },
  gemini: {
    provider: 'gemini',
    name: 'Google Gemini',
    env: ['GEMINI_API_KEY'],
    signupUrl: 'https://aistudio.google.com/apikey',
    terms: 'On the free tier Google may use prompts to improve its products, and people may read them. Don\'t send private data.',
  },
  openrouter: {
    provider: 'openrouter',
    name: 'OpenRouter',
    env: ['OPENROUTER_API_KEY'],
    signupUrl: 'https://openrouter.ai/keys',
    terms: 'Free models allow 50 requests a day per account (1000 after buying 10 credits). Some free models\' hosts may log prompts.',
  },
  cerebras: {
    provider: 'cerebras',
    name: 'Cerebras',
    env: ['CEREBRAS_API_KEY'],
    signupUrl: 'https://cloud.cerebras.ai',
    terms: 'A trial: $5 of credits that end after 30 days.',
  },
  cohere: {
    provider: 'cohere',
    name: 'Cohere',
    env: ['COHERE_API_KEY'],
    signupUrl: 'https://dashboard.cohere.com/api-keys',
    terms: 'Trial keys: 1,000 calls a month, for trying things out rather than production.',
  },
  zai: {
    provider: 'zai',
    name: 'Z.ai',
    env: ['ZAI_API_KEY'],
    signupUrl: 'https://z.ai/manage-apikey/apikey-list',
    terms: 'GLM-4.7-Flash, GLM-4.5-Flash and GLM-4.6V-Flash are free. Z.ai publishes no free limits: they show in its console.',
  },
  sambanova: {
    provider: 'sambanova',
    name: 'SambaNova',
    env: ['SAMBANOVA_API_KEY'],
    signupUrl: 'https://cloud.sambanova.ai/apis',
    restricted: true,
    terms: 'Free while no payment method is linked: 20 requests a minute and 20 a day per model. SambaNova says its models are for evaluation and should not be used in production, so they are off in production unless the app names them (KERNOVA_FREE_ALLOW=sambanova).',
  },
  // Unofficial gateways: off until the app names them (KERNOVA_FREE_ALLOW=electronhub)
  electronhub: {
    provider: 'electronhub',
    name: 'ElectronHub (unofficial)',
    env: ['ELECTRONHUB_API_KEY'],
    signupUrl: 'https://playground.electronhub.ai/dashboard/api-keys',
    unofficial: true,
    terms: 'An unofficial gateway: it resells other providers\' models, sees every prompt, and can change or stop without notice. Free plan: 5 requests a minute, 50 a day, and a monthly token budget. Off until named in KERNOVA_FREE_ALLOW=electronhub.',
  },
  // Keyless: used when the app has no key for them, while developing only unless the app names them
  llm7: {
    provider: 'llm7',
    name: 'LLM7',
    env: ['LLM7_API_KEY'],
    signupUrl: 'https://token.llm7.io',
    keyless: true,
    restricted: true,
    terms: 'Keyless: a few requests a minute and a small daily allowance per address. LLM7 publishes no terms for it, so it is off in production unless the app names it (KERNOVA_FREE_ALLOW=llm7).',
  },
  aihorde: {
    provider: 'aihorde',
    name: 'AI Horde',
    env: ['AI_HORDE_API_KEY'],
    signupUrl: 'https://aihorde.net/register',
    keyless: true,
    restricted: true,
    terms: 'Volunteers run the models on their own machines, so strangers may read the prompts. Small models, short answers, and a queue. Off in production unless the app names it (KERNOVA_FREE_ALLOW=aihorde).',
  },
};

const CHECKED = '2026-12-25';
const GROQ_LIMITS = 'https://console.groq.com/docs/rate-limits';
const GROQ_FREE: FreeLimits = { requestsPerMinute: 10, requestsPerDay: 100, tokensPerMinute: 8000, tokensPerDay: 200_000, reset: 'daily' };
const CLOUDFLARE_FREE: FreeLimits = {
  requestsPerMinute: 300,
  unitsPerDay: { amount: 10_000, unit: 'neurons' },
  reset: 'daily-utc',
  sharedAcrossModels: true,
};
const OPENROUTER_FREE: FreeLimits = { requestsPerMinute: 20, requestsPerDay: 50, reset: 'daily', sharedAcrossModels: true };
const OPENROUTER_SOURCE = 'https://openrouter.ai/docs/api-reference/limits';

const KEYLESS_CHECKED = '2026-12-26';
const ZAI_SOURCE = 'https://docs.z.ai/guides/overview/pricing';
/** Z.ai publishes no free limits (its console shows them): only the reset is assumed */
const ZAI_FREE: FreeLimits = { reset: 'daily' };
const SAMBANOVA_SOURCE = 'https://docs.sambanova.ai/docs/en/models/rate-limits';
const ELECTRONHUB_SOURCE = 'https://docs.electronhub.ai/getting-started/rate-limits';
/** Per account across its free models, plus a monthly token budget it doesn't state */
const ELECTRONHUB_FREE: FreeLimits = { requestsPerMinute: 5, requestsPerDay: 50, reset: 'daily', sharedAcrossModels: true };
const SAMBANOVA_FREE: FreeLimits = { requestsPerMinute: 20, requestsPerDay: 20, tokensPerDay: 200_000, reset: 'daily' };
/** LLM7 publishes no limits: a few a minute, and a daily allowance (seen: 429 with Retry-After) */
const LLM7_FREE: FreeLimits = { reset: 'daily', sharedAcrossModels: true };
const LLM7_SOURCE = 'https://api.llm7.io/v1/models';
/** AI Horde has no fixed limits: anonymous requests wait at the back of each model's queue */
const AIHORDE_FREE: FreeLimits = { reset: 'daily' };
const AIHORDE_SOURCE = 'https://oai.aihorde.net/v1/models';

/** The free models, strongest and fastest ranks per model. Order doesn't matter */
export const FREE_MODELS: readonly FreeModel[] = [
  // Groq: free plan, per organization
  {
    provider: 'groq', model: 'openai/gpt-oss-120b', name: 'GPT-OSS 120B (Groq)',
    qualityRank: 2, speedRank: 1, contextTokens: 131_072, tools: true, vision: false, tier: 'free',
    limits: GROQ_FREE, checkedOn: CHECKED, source: GROQ_LIMITS, limitsChecked: true,
  },
  {
    provider: 'groq', model: 'qwen/qwen3.8-27b', name: 'Qwen 3.8 27B (Groq)',
    qualityRank: 3, speedRank: 1, contextTokens: 131_072, tools: false, vision: false, tier: 'free',
    limits: GROQ_FREE, checkedOn: CHECKED, source: GROQ_LIMITS, limitsChecked: true,
  },
  {
    provider: 'groq', model: 'openai/gpt-oss-20b', name: 'GPT-OSS 20B (Groq)',
    qualityRank: 5, speedRank: 1, contextTokens: 131_072, tools: true, vision: false, tier: 'free',
    limits: GROQ_FREE, checkedOn: CHECKED, source: GROQ_LIMITS, limitsChecked: true,
  },

  // Cloudflare Workers AI: 10,000 neurons a day on the free plan, shared by all models
  {
    provider: 'cloudflare', model: '@cf/openai/gpt-oss-120b', name: 'GPT-OSS 120B (Cloudflare)',
    qualityRank: 2, speedRank: 3, contextTokens: 128_000, tools: true, vision: false, tier: 'free',
    limits: CLOUDFLARE_FREE, checkedOn: CHECKED, source: 'https://developers.cloudflare.com/workers-ai/platform/pricing/', limitsChecked: true,
  },
  {
    provider: 'cloudflare', model: '@cf/google/gemma-4-26b-a4b-it', name: 'Gemma 4 26B (Cloudflare)',
    qualityRank: 4, speedRank: 3, contextTokens: 256_000, tools: true, vision: true, tier: 'free',
    limits: CLOUDFLARE_FREE, checkedOn: CHECKED, source: 'https://developers.cloudflare.com/workers-ai/platform/pricing/', limitsChecked: true,
  },

  // Google Gemini: the free tier's per-model limits are shown only in AI Studio
  {
    provider: 'gemini', model: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite',
    qualityRank: 3, speedRank: 2, contextTokens: 1_000_000, tools: true, vision: true, tier: 'free',
    limits: { reset: 'daily-pacific' }, checkedOn: CHECKED, source: 'https://aistudio.google.com/docs/rate-limits', limitsChecked: false,
    notes: 'Limits are per Google Cloud project; see aistudio.google.com/rate-limit',
  },

  // OpenRouter: ":free" models share 50 requests a day per account
  {
    provider: 'openrouter', model: 'z-ai/glm-5.3:free', name: 'GLM-5.3 (OpenRouter free)',
    qualityRank: 1, speedRank: 4, contextTokens: 1_000_000, tools: false, vision: false, tier: 'free',
    limits: OPENROUTER_FREE, checkedOn: CHECKED, source: OPENROUTER_SOURCE, limitsChecked: true,
  },
  {
    provider: 'openrouter', model: 'nvidia/nemotron-3-ultra-550b-a55b:free', name: 'Nemotron 3 Ultra (OpenRouter free)',
    qualityRank: 1, speedRank: 4, contextTokens: 1_000_000, tools: false, vision: false, tier: 'free',
    limits: OPENROUTER_FREE, checkedOn: CHECKED, source: OPENROUTER_SOURCE, limitsChecked: true,
  },
  {
    provider: 'openrouter', model: 'google/gemma-4-31b-it:free', name: 'Gemma 4 31B (OpenRouter free)',
    qualityRank: 4, speedRank: 4, contextTokens: 262_144, tools: false, vision: true, tier: 'free',
    limits: OPENROUTER_FREE, checkedOn: CHECKED, source: OPENROUTER_SOURCE, limitsChecked: true,
  },

  // Trials: free credits that run out
  {
    provider: 'cerebras', model: 'qwen-3.8-27b', name: 'Qwen 3.8 27B (Cerebras trial)',
    qualityRank: 3, speedRank: 1, contextTokens: 65_536, tools: true, vision: true, tier: 'trial',
    limits: { requestsPerMinute: 300, tokensPerMinute: 750_000, reset: 'never' },
    checkedOn: CHECKED, source: 'https://inference-docs.cerebras.ai/support/rate-limits', limitsChecked: true,
    notes: '$5 of credits that end 30 days after sign-up',
  },
  {
    provider: 'cerebras', model: 'gpt-oss-120b', name: 'GPT-OSS 120B (Cerebras trial)',
    qualityRank: 2, speedRank: 1, contextTokens: 65_536, tools: false, vision: false, tier: 'trial',
    limits: { requestsPerMinute: 5, tokensPerMinute: 90_000, tokensPerDay: 1_000_000, reset: 'never' },
    checkedOn: CHECKED, source: 'https://inference-docs.cerebras.ai/support/rate-limits', limitsChecked: true,
    notes: '$5 of credits that end 30 days after sign-up',
  },
  {
    provider: 'cohere', model: 'command-a-03-2025', name: 'Command A (Cohere trial)',
    qualityRank: 4, speedRank: 4, contextTokens: 128_000, tools: true, vision: false, tier: 'trial',
    limits: { requestsPerMinute: 20, requestsPerMonth: 1000, reset: 'monthly', sharedAcrossModels: true },
    checkedOn: CHECKED, source: 'https://docs.cohere.com/docs/rate-limits', limitsChecked: true,
  },
  // Z.ai: its free Flash models (pricing page, 2026-12-26). Limits aren't published
  {
    provider: 'zai', model: 'glm-4.7-flash', name: 'GLM-4.7 Flash (Z.ai)',
    qualityRank: 3, speedRank: 3, contextTokens: 128_000, tools: true, vision: false, tier: 'free',
    limits: ZAI_FREE, checkedOn: KEYLESS_CHECKED, source: ZAI_SOURCE, limitsChecked: false,
  },
  {
    provider: 'zai', model: 'glm-4.5-flash', name: 'GLM-4.5 Flash (Z.ai)',
    qualityRank: 5, speedRank: 3, contextTokens: 128_000, tools: true, vision: false, tier: 'free',
    limits: ZAI_FREE, checkedOn: KEYLESS_CHECKED, source: ZAI_SOURCE, limitsChecked: false,
  },
  {
    provider: 'zai', model: 'glm-4.6v-flash', name: 'GLM-4.6V Flash (Z.ai)',
    qualityRank: 5, speedRank: 3, contextTokens: 64_000, tools: false, vision: true, tier: 'free',
    limits: ZAI_FREE, checkedOn: KEYLESS_CHECKED, source: ZAI_SOURCE, limitsChecked: false,
  },
  // SambaNova: the two models of its free tier (rate-limits page, 2026-12-26)
  {
    provider: 'sambanova', model: 'gpt-oss-120b', name: 'GPT-OSS 120B (SambaNova)',
    qualityRank: 2, speedRank: 1, contextTokens: 128_000, tools: true, vision: false, tier: 'free',
    limits: SAMBANOVA_FREE, checkedOn: KEYLESS_CHECKED, source: SAMBANOVA_SOURCE, limitsChecked: true,
  },
  {
    provider: 'sambanova', model: 'gemma-4-31B-it', name: 'Gemma 4 31B (SambaNova)',
    qualityRank: 4, speedRank: 2, contextTokens: 128_000, tools: true, vision: false, tier: 'free',
    limits: SAMBANOVA_FREE, checkedOn: KEYLESS_CHECKED, source: SAMBANOVA_SOURCE, limitsChecked: true,
  },
  // ElectronHub (unofficial): open-weight models of its free list (its /v1/models, 2026-12-26)
  {
    provider: 'electronhub', model: 'gpt-oss-120b:free', name: 'GPT-OSS 120B (ElectronHub)',
    qualityRank: 2, speedRank: 3, contextTokens: 64_000, tools: true, vision: false, tier: 'free',
    limits: ELECTRONHUB_FREE, checkedOn: KEYLESS_CHECKED, source: ELECTRONHUB_SOURCE, limitsChecked: true,
    notes: 'Unofficial gateway: off until named in KERNOVA_FREE_ALLOW.',
  },
  {
    provider: 'electronhub', model: 'deepseek-v4-flash:free', name: 'DeepSeek V4 Flash (ElectronHub)',
    qualityRank: 2, speedRank: 3, contextTokens: 64_000, tools: true, vision: false, tier: 'free',
    limits: ELECTRONHUB_FREE, checkedOn: KEYLESS_CHECKED, source: ELECTRONHUB_SOURCE, limitsChecked: true,
    notes: 'Unofficial gateway: off until named in KERNOVA_FREE_ALLOW.',
  },
  {
    provider: 'electronhub', model: 'glm-4.7-flash:free', name: 'GLM-4.7 Flash (ElectronHub)',
    qualityRank: 3, speedRank: 3, contextTokens: 64_000, tools: true, vision: false, tier: 'free',
    limits: ELECTRONHUB_FREE, checkedOn: KEYLESS_CHECKED, source: ELECTRONHUB_SOURCE, limitsChecked: true,
    notes: 'Unofficial gateway: off until named in KERNOVA_FREE_ALLOW.',
  },
  {
    provider: 'electronhub', model: 'qwen3.8-27b:free', name: 'Qwen 3.8 27B (ElectronHub)',
    qualityRank: 3, speedRank: 3, contextTokens: 64_000, tools: true, vision: true, tier: 'free',
    limits: ELECTRONHUB_FREE, checkedOn: KEYLESS_CHECKED, source: ELECTRONHUB_SOURCE, limitsChecked: true,
    notes: 'Unofficial gateway: off until named in KERNOVA_FREE_ALLOW.',
  },
  {
    provider: 'electronhub', model: 'gemma-4-31b-it:free', name: 'Gemma 4 31B (ElectronHub)',
    qualityRank: 4, speedRank: 3, contextTokens: 64_000, tools: true, vision: true, tier: 'free',
    limits: ELECTRONHUB_FREE, checkedOn: KEYLESS_CHECKED, source: ELECTRONHUB_SOURCE, limitsChecked: true,
    notes: 'Unofficial gateway: off until named in KERNOVA_FREE_ALLOW.',
  },
  // Keyless (checked 2026-12-26 on each provider's model list, with a request each): LLM7's
  // "turbo" models, the ones it doesn't bill; AI Horde's models with the most volunteer workers
  {
    provider: 'llm7', model: 'gpt-oss:20b', name: 'GPT-OSS 20B (LLM7, keyless)',
    qualityRank: 5, speedRank: 2, contextTokens: 128_000, tools: true, vision: false, tier: 'keyless',
    limits: LLM7_FREE, checkedOn: KEYLESS_CHECKED, source: LLM7_SOURCE, limitsChecked: false,
  },
  {
    provider: 'llm7', model: 'gemma4:31b', name: 'Gemma 4 31B (LLM7, keyless)',
    qualityRank: 4, speedRank: 3, contextTokens: 256_000, tools: true, vision: false, tier: 'keyless',
    limits: LLM7_FREE, checkedOn: KEYLESS_CHECKED, source: LLM7_SOURCE, limitsChecked: false,
  },
  {
    provider: 'llm7', model: 'mistral-Nemo-Instruct-2407', name: 'Mistral Nemo (LLM7, keyless)',
    qualityRank: 7, speedRank: 2, contextTokens: 128_000, tools: false, vision: false, tier: 'keyless',
    limits: LLM7_FREE, checkedOn: KEYLESS_CHECKED, source: LLM7_SOURCE, limitsChecked: false,
  },
  {
    provider: 'aihorde', model: 'koboldcpp/gemma-4-E4B-it', name: 'Gemma 4 E4B (AI Horde, keyless)',
    qualityRank: 8, speedRank: 6, contextTokens: 16_384, tools: false, vision: false, tier: 'keyless',
    limits: AIHORDE_FREE, checkedOn: KEYLESS_CHECKED, source: AIHORDE_SOURCE, limitsChecked: false,
    notes: 'Run by volunteers: strangers may read prompts. Answers of at most a few hundred tokens.',
  },
  {
    provider: 'aihorde', model: 'koboldcpp/Llama-3.2-3B-Instruct', name: 'Llama 3.2 3B (AI Horde, keyless)',
    qualityRank: 9, speedRank: 6, contextTokens: 12_288, tools: false, vision: false, tier: 'keyless',
    limits: AIHORDE_FREE, checkedOn: KEYLESS_CHECKED, source: AIHORDE_SOURCE, limitsChecked: false,
    notes: 'Run by volunteers: strangers may read prompts. Answers of at most a few hundred tokens.',
  },
];

/** What a request needs from a model */
export interface FreeNeeds {
  tools?: boolean;
  vision?: boolean;
  /** Rough size of the prompt in tokens */
  promptTokens?: number;
}

/** What a request needs: tools, image input, and room for its prompt */
export function needsOf(request: Pick<CompletionRequest, 'messages' | 'tools'>): FreeNeeds {
  let chars = 0;
  let vision = false;
  for (const message of request.messages) {
    chars += message.content?.length ?? 0;
    for (const part of message.parts ?? []) {
      if (part.type === 'text') chars += part.text.length;
      else if (part.type === 'image') vision = true;
    }
  }
  // About 4 characters a token, plus the tool definitions
  const toolChars = request.tools?.length ? JSON.stringify(request.tools).length : 0;
  return {
    tools: Boolean(request.tools?.length),
    vision,
    promptTokens: Math.ceil((chars + toolChars) / 4),
  };
}

/** "free" → smart, "free:fast" → fast; undefined for anything that isn't a profile */
export function parseFreeProfile(model: string | undefined): FreeProfile | undefined {
  const name = (model ?? '').trim().toLowerCase();
  if (name === '' || name === 'auto' || name === 'free') return 'smart';
  return (FREE_PROFILES as readonly string[]).includes(name) ? name as FreeProfile : undefined;
}

export interface FreeChainOptions {
  profile?: FreeProfile;
  /** Providers the app has set up; models of other providers are left out */
  available?: (provider: string) => boolean;
  needs?: FreeNeeds;
  /** The list to choose from (default: FREE_MODELS) */
  models?: readonly FreeModel[];
}

/** Lasting free tiers first, then trials, then keyless providers */
const TIER_ORDER: Record<FreeModel['tier'], number> = { free: 0, trial: 1, keyless: 2 };

/** Whether `model` can take a request with these needs */
export function fits(model: FreeModel, needs: FreeNeeds = {}): boolean {
  if (needs.tools && !model.tools) return false;
  if (needs.vision && !model.vision) return false;
  // Leave a tenth of the window for the answer
  if (needs.promptTokens && needs.promptTokens > model.contextTokens * 0.9) return false;
  return true;
}

/**
 * The free models to try, in order, for a profile: lasting free tiers before trials, then by
 * strength (smart, tools) or speed (fast), with no two models of one provider in a row where
 * another provider's model can go between them.
 */
export function freeChain(options: FreeChainOptions = {}): FreeModel[] {
  const profile = options.profile ?? 'smart';
  const needs: FreeNeeds = { ...options.needs, ...(profile === 'tools' && { tools: true }), ...(profile === 'vision' && { vision: true }) };
  const models = (options.models ?? FREE_MODELS)
    .filter(m => !options.available || options.available(m.provider))
    .filter(m => fits(m, needs));

  const primary = (m: FreeModel) => (profile === 'fast' ? m.speedRank : m.qualityRank);
  const secondary = (m: FreeModel) => (profile === 'fast' ? m.qualityRank : m.speedRank);
  const sorted = [...models].sort((a, b) =>
    TIER_ORDER[a.tier] - TIER_ORDER[b.tier]
    || primary(a) - primary(b)
    || secondary(a) - secondary(b));

  // A provider's models often share its limits (OpenRouter's 50 free requests a day), so when
  // one is rate-limited the next is likely to be too: put another provider's model between them
  const chain: FreeModel[] = [];
  const rest = [...sorted];
  while (rest.length) {
    const last = chain[chain.length - 1];
    let index = 0;
    if (last && rest[0].provider === last.provider) {
      const other = rest.findIndex(m => m.provider !== last.provider && m.tier === rest[0].tier);
      if (other > 0) index = other;
    }
    chain.push(...rest.splice(index, 1));
  }
  return chain;
}

/** The chain as router targets */
export function freeTargets(options: FreeChainOptions = {}): ModelTarget[] {
  return freeChain(options).map(m => ({ provider: m.provider, model: m.model }));
}

/** Thrown when `free` has nothing to send a request to */
export class NoFreeModelError extends Error {
  constructor(readonly needs: FreeNeeds, readonly setUp: string[]) {
    super(describeNoFreeModel(needs, setUp));
    this.name = 'NoFreeModelError';
  }
}

function describeNoFreeModel(needs: FreeNeeds, setUp: string[]): string {
  if (!setUp.length) {
    const keys = Object.values(FREE_PROVIDERS)
      .filter(p => p.provider !== 'cohere' && p.provider !== 'cerebras' && !p.keyless && !p.unofficial && !p.restricted)
      .map(p => `${p.env.join(' + ')} (${p.signupUrl})`);
    return `No free model is set up. Get a free key from one of these providers and set it: ${keys.join('; ')}.`;
  }
  const wants = [needs.tools && 'tool calls', needs.vision && 'images', needs.promptTokens && `a prompt of about ${needs.promptTokens} tokens`]
    .filter(Boolean).join(', ');
  return `No free model of the providers set up (${setUp.join(', ')}) can take this request${wants ? ` (${wants})` : ''}. `
    + 'Set a key for another free provider, or use a paid model with your own key.';
}
