// Backward-compatible facade exposing the modular multi-provider AI engine.
export {
  AI_ERROR_CODES,
  AiServiceError,
  FREE_GEMINI_MODELS,
  FREE_GROQ_MODELS,
  PAID_ONLY_GEMINI_MODELS,
  assertNotAborted,
  createCancelledError,
  isAbortError,
  isFreeOnlyEnabled,
  isModelAllowedInFreeMode,
  redactSecrets,
} from './ai/types.js';
export {
  getAiStatus,
  getProviderHealthSnapshot,
  isAiConfigured,
  isReadOnlyTool,
  probeAiProviders,
  runAssistantConversation,
} from './ai/providerManager.js';
export { getGeminiConfig } from './ai/adapters/geminiAdapter.js';
export { getGroqConfig, getOpenRouterConfig } from './ai/adapters/openAiCompatAdapter.js';
export { getOllamaConfig, probeOllama, validateOllamaBaseUrl } from './ai/adapters/ollamaAdapter.js';

export function getAiApiKey() {
  return String(process.env.GEMINI_API_KEY || '').trim();
}

export function getAiModel() {
  const configured = String(process.env.GEMINI_MODEL || '').trim();
  return configured || 'gemini-helium';
}
