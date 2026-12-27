/**
 * Kernova Model System
 * 
 * Universal Model Protocol — supports ANY AI model, current or future.
 * 
 * Architecture:
 *   Protocol Layer   → Universal interface (ModelProvider)
 *   Adapter Layer    → Pattern-based adapters (OpenAI, Anthropic, Gemini, Bedrock, Ollama)
 *   Discovery Layer  → Config-driven provider registration
 * 
 * Adding a new provider:
 *   Option A: Add to kernova.config.json with adapter type → zero code
 *   Option B: Use createProvider('name') for cataloged providers → one line
 *   Option C: New OpenAICompatibleProvider({...}) for custom → minimal code
 * 
 * Currently cataloged (26 providers):
 *   Cloud: OpenAI, Anthropic, Gemini, DeepSeek, Mistral, Cohere, xAI/Grok, Qwen, Moonshot/Kimi, Z.ai/GLM
 *   Fast: Groq, Cerebras, SambaNova, Fireworks
 *   Routers: OpenRouter, Together AI, Hugging Face, NVIDIA NIM, Perplexity
 *   Platform: Azure OpenAI, AWS Bedrock, Google Vertex AI
 *   Local: Ollama, LM Studio, vLLM, llama.cpp
 */

// Core interface
export type { ModelProvider, MediaFeature, TranscriptionRequest, Transcription, SpeechRequest, SpeechAudio, ImageRequest, GeneratedImage, ProviderRegistration } from './provider.js';
export { CloudflareAIProvider, CLOUDFLARE_TRANSCRIPTION_MODEL, CLOUDFLARE_IMAGE_MODEL } from './cloudflare-provider.js';
export type { CloudflareAIConfig } from './cloudflare-provider.js';

// Adapter registry (config-driven provider creation)
export {
  createProviderFromConfig,
  createProvidersFromConfig,
  detectProvidersFromCatalog,
  PROVIDER_CATALOG,
  PROVIDER_ALIASES,
  resolveProviderAlias,
} from './adapter-registry.js';

// Individual adapters (for direct use)
export { OpenAIProvider } from './openai-provider.js';
export type { OpenAIConfig } from './openai-provider.js';
export { AnthropicProvider } from './anthropic-provider.js';
export type { AnthropicConfig } from './anthropic-provider.js';
export { GeminiProvider } from './gemini-provider.js';
export type { GeminiConfig } from './gemini-provider.js';
export { OllamaProvider } from './ollama-provider.js';
export type { OllamaConfig } from './ollama-provider.js';
export { OpenAICompatibleProvider } from './openai-compatible-provider.js';
export type { OpenAICompatibleConfig, ReasoningFormat } from './openai-compatible-provider.js';
export { AzureOpenAIProvider } from './azure-provider.js';
export type { AzureOpenAIConfig } from './azure-provider.js';
export { BedrockProvider } from './bedrock-provider.js';
export type { BedrockConfig } from './bedrock-provider.js';
export { VertexAIProvider } from './vertex-provider.js';
export type { VertexAIConfig } from './vertex-provider.js';

// Cloud authentication (no SDKs needed)
export { GoogleAuth } from './google-auth.js';
export type { GoogleAuthConfig, GoogleCredentials } from './google-auth.js';
export { AwsCredentialChain } from './aws-credentials.js';
export type { AwsCredentialsConfig } from './aws-credentials.js';
export { signRequest as signAwsRequest } from './aws-sigv4.js';
export type { AwsCredentials } from './aws-sigv4.js';

// Router
export { ModelRouter } from './model-router.js';
export type { ModelRouterConfig, EmbeddingConfig, FreeReport } from './model-router.js';
export { CooldownTracker, ModelFailoverError, classifyModelError, describeExhaustion } from './failover.js';
export type { ModelTarget, FailureKind, ModelFailure, FailoverAttempt } from './failover.js';
export {
  FREE_PROVIDER, FREE_PROFILES, FREE_MODELS, FREE_PROVIDERS,
  freeChain, freeTargets, fits as fitsFreeModel, needsOf, parseFreeProfile, NoFreeModelError,
} from './free-catalog.js';
export {
  FreeModelList, FreeListError, openFreeList, signFreeList,
  FREE_LIST_KEYS, FREE_LIST_URL, FREE_LIST_FORMAT, BUILT_IN_ISSUED_AT,
} from './free-list.js';
export type { SignedFreeList, FreeListPayload, OpenedFreeList, FreeModelListOptions, FreeListInfo, FreeListSource } from './free-list.js';
export type { FreeModel, FreeLimits, FreeProfile, FreeReset, FreeNeeds, FreeChainOptions, FreeProviderInfo } from './free-catalog.js';
export { KeyPoolProvider } from './key-pool.js';
export { rescueToolCalls, BrokenToolCallError } from './tool-call-rescue.js';
export { FreeScorer, PROFILE_WEIGHTS, headroomFactor } from './free-scoring.js';
export type { ScoreWeights, ScoreParts, ScoreOptions, FreeScorerOptions } from './free-scoring.js';
export type { RescueResult } from './tool-call-rescue.js';
export { FreeUsageTracker, InMemoryFreeUsageStore, SqliteFreeUsageStore, parseRateLimitHeaders } from './free-usage.js';
export { InMemoryEmbeddingChoiceStore, SqliteEmbeddingChoiceStore } from './embedding-choice.js';
export { ResponseCache, CACHE_MAX_TEMPERATURE, isCacheable } from './response-cache.js';
export type { ResponseCacheOptions, ResponseCacheStats } from './response-cache.js';
export type { EmbeddingChoice, EmbeddingChoiceStore } from './embedding-choice.js';
export type { FreeUsageStore, FreeLimitReached, LearnedLimits, UsageCount, FreeUsageTrackerOptions } from './free-usage.js';

// Convenience functions
export {
  createProvider,
  detectAvailableProviders,
  getEnvKeyForProvider,
  listPresets,
} from './presets.js';
export type { ProviderPreset } from './presets.js';
