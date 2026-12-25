import {
  AI_ERROR_CODES,
  AiServiceError,
  abortableDelay,
  assertNotAborted,
  computeBackoffMs,
  createCancelledError,
  getAiRuntimeConfig,
  isModelAllowedInFreeMode,
  redactSecrets,
} from './types.js';
import {
  clearAllCooldowns,
  clearExpiredCooldowns,
  getAllProviderHealth,
  getTargetHealth,
  isTargetCoolingDown,
  recordTargetCapability,
  recordTargetFailure,
  recordTargetSuccess,
} from './health.js';
import { getGeminiConfig, runGeminiConversation } from './adapters/geminiAdapter.js';
import { getGroqConfig, getOpenRouterConfig, runOpenAiCompatibleConversation } from './adapters/openAiCompatAdapter.js';
import { getOllamaConfig, probeOllama, runOllamaConversation } from './adapters/ollamaAdapter.js';

const DEFAULT_PRIORITY = ['gemini', 'openrouter', 'groq', 'ollama'];

// Conservative read-only tool allowlist. Anything NOT listed here is treated as side-effecting
// so provider fallback will NEVER risk re-running or losing track of a state mutation.
const READ_ONLY_TOOL_NAMES = new Set([
  'get_daily_focus_plan',
  'get_productivity_summary',
  'get_dashboard_recommendations',
  'search_havico',
  'list_tasks',
  'list_subtasks',
  'list_habits',
  'list_goals',
  'get_goal_detail',
  'list_projects',
  'get_project_detail',
  'get_preferences_and_widgets',
  'get_calendar_agenda',
  'get_focus_status',
  'get_focus_history',
  'list_study_subjects',
  'get_study_analytics',
  'list_exams',
  'list_notes',
  'get_finance_summary',
  'list_transactions',
  'list_budgets',
  'list_savings_goals',
  'get_daily_review',
]);

export function isReadOnlyTool(toolName) {
  return READ_ONLY_TOOL_NAMES.has(String(toolName || ''));
}

function getProviderConfigs() {
  return {
    gemini: getGeminiConfig(),
    openrouter: getOpenRouterConfig(),
    groq: getGroqConfig(),
    ollama: getOllamaConfig(),
  };
}

function resolveProviderOrder(configuredProvider, fallbackEnabled) {
  const valid = new Set(DEFAULT_PRIORITY);
  if (configuredProvider && configuredProvider !== 'auto' && valid.has(configuredProvider)) {
    if (!fallbackEnabled) return [configuredProvider];
    return [configuredProvider, ...DEFAULT_PRIORITY.filter((p) => p !== configuredProvider)];
  }
  return [...DEFAULT_PRIORITY];
}

function buildCandidateTargets({ freeOnly, providerOrder, configs }) {
  const candidates = [];
  const blocked = [];

  for (const name of providerOrder) {
    const cfg = configs[name];
    if (!cfg || !cfg.configured) continue;
    for (const model of cfg.models) {
      if (freeOnly) {
        const check = isModelAllowedInFreeMode(name, model);
        if (!check.allowed) {
          blocked.push({ provider: name, model, reason: check.reason });
          continue;
        }
      }
      candidates.push({ provider: name, label: cfg.label, model, config: cfg });
    }
  }

  return { candidates, blocked };
}

function computeOverallState({ configuredTargets, availableTargets, coolingDownTargets, blockedTargets }) {
  if (configuredTargets.length === 0) {
    if (blockedTargets.length > 0) {
      return { state: 'blocked', label: 'Free-Only Policy Blocked Model' };
    }
    return { state: 'not_configured', label: 'Setup Needed' };
  }
  if (availableTargets.length > 0) {
    const anyHealthy = availableTargets.some((t) => t.health.status === 'healthy');
    const primary = availableTargets[0];
    if (primary.health.status === 'degraded') {
      return { state: 'recovering', label: 'AI Service Recovering' };
    }
    if (anyHealthy || primary.health.status === 'unknown') {
      return { state: 'ready', label: 'AI Ready' };
    }
    return { state: 'ready', label: 'AI Ready' };
  }
  if (coolingDownTargets.length > 0) {
    const hasQuota = coolingDownTargets.some(
      (t) => t.health.last_error_code === AI_ERROR_CODES.QUOTA_EXHAUSTED || t.health.last_error_code === AI_ERROR_CODES.RATE_LIMITED
    );
    return hasQuota
      ? { state: 'rate_limited', label: 'Free Model Temporarily Unavailable' }
      : { state: 'unavailable', label: 'All AI Providers Unavailable' };
  }
  return { state: 'unavailable', label: 'All AI Providers Unavailable' };
}

export function getAiStatus() {
  clearExpiredCooldowns();
  const runtime = getAiRuntimeConfig();
  const configs = getProviderConfigs();
  const providerOrder = resolveProviderOrder(runtime.provider, runtime.fallbackEnabled);
  const { candidates, blocked } = buildCandidateTargets({
    freeOnly: runtime.freeOnly,
    providerOrder,
    configs,
  });

  const enrichedTargets = candidates.map((c) => {
    const health = getTargetHealth(c.provider, c.model);
    return {
      provider: c.provider,
      label: c.label,
      model: c.model,
      health,
      cooling_down: health.cooldown_remaining_ms > 0 || health.status === 'unavailable',
    };
  });

  const availableTargets = enrichedTargets.filter((t) => !t.cooling_down);
  const coolingDownTargets = enrichedTargets.filter((t) => t.cooling_down);
  const primary = availableTargets[0] || enrichedTargets[0] || null;
  const fallbackProviders = [...new Set(
    enrichedTargets
      .filter((t) => !primary || t.provider !== primary.provider || t.model !== primary.model)
      .map((t) => `${t.provider}:${t.model}`)
  )];

  const overall = computeOverallState({
    configuredTargets: enrichedTargets,
    availableTargets,
    coolingDownTargets,
    blockedTargets: blocked,
  });

  const providersSummary = DEFAULT_PRIORITY.map((name) => {
    const cfg = configs[name];
    const models = cfg.models.map((m) => {
      const freeCheck = runtime.freeOnly ? isModelAllowedInFreeMode(name, m) : { allowed: true, reason: null };
      const health = getTargetHealth(name, m);
      return {
        model: m,
        free_allowed: freeCheck.allowed,
        blocked_reason: freeCheck.reason,
        ...health,
      };
    });
    const best = models.find((m) => m.free_allowed && m.status === 'healthy')
      || models.find((m) => m.free_allowed && m.status !== 'unavailable' && m.cooldown_remaining_ms === 0)
      || models[0]
      || null;
    return {
      provider: name,
      label: cfg.label,
      configured: cfg.configured,
      missing_env: cfg.missingEnv,
      primary_model: cfg.primaryModel || null,
      supports_tool_calling: best?.tool_calling_supported ?? cfg.supportsToolCalling,
      status: !cfg.configured ? 'not_configured' : (best?.free_allowed === false ? 'blocked' : (best?.status || 'unknown')),
      last_success_at: best?.last_success_at || null,
      last_error: best?.last_error || cfg.urlError || null,
      last_error_code: best?.last_error_code || null,
      last_latency_ms: best?.last_latency_ms ?? null,
      last_tokens: best?.last_tokens || null,
      cooldown_remaining_ms: best?.cooldown_remaining_ms || 0,
      quota_errors: models.reduce((sum, m) => sum + (m.quota_errors || 0), 0),
      models,
    };
  });

  const configured = enrichedTargets.length > 0;
  let setupMessage = null;
  if (!configured) {
    setupMessage = blocked.length > 0
      ? `All configured models were blocked by FREE_ONLY mode: ${blocked.map((b) => b.reason).join(' ')}`
      : 'Configure at least one free AI provider on the server (GEMINI_API_KEY, OPENROUTER_API_KEY with openrouter/free, GROQ_API_KEY, or OLLAMA_BASE_URL + OLLAMA_MODEL). Existing dashboard insights and history remain available.';
  }

  return {
    configured,
    free_only: runtime.freeOnly,
    fallback_enabled: runtime.fallbackEnabled,
    provider_mode: runtime.provider,
    provider: primary?.provider || null,
    model: primary?.model || null,
    overall_state: overall.state,
    overall_label: overall.label,
    tool_calling_supported: primary ? (primary.health.tool_calling_supported ?? true) : false,
    last_success_at: primary?.health.last_success_at || null,
    last_error: primary?.health.last_error || null,
    last_latency_ms: primary?.health.last_latency_ms ?? null,
    last_tokens: primary?.health.last_tokens || null,
    fallback_providers: fallbackProviders,
    blocked_models: blocked,
    providers: providersSummary,
    missing_env: configured ? [] : ['GEMINI_API_KEY'],
    setup_message: setupMessage,
  };
}

export function isAiConfigured() {
  const status = getAiStatus();
  return status.configured;
}

export async function probeAiProviders({ resetCooldowns = false, fetchImpl = fetch } = {}) {
  if (resetCooldowns) clearAllCooldowns();
  const ollamaCfg = getOllamaConfig();
  if (ollamaCfg.configured) {
    const probe = await probeOllama({ fetchImpl });
    recordTargetCapability('ollama', ollamaCfg.primaryModel, {
      reachable: probe.reachable && probe.modelFound,
      toolCallingSupported: probe.toolCallingSupported,
      error: probe.error,
    });
  }
  return getAiStatus();
}

export function getProviderHealthSnapshot() {
  return getAllProviderHealth();
}

async function invokeTarget(target, params, overrides = {}) {
  if (target.provider === 'gemini') {
    return runGeminiConversation({
      ...params,
      model: target.model,
      clientOverride: overrides.geminiClient || null,
    });
  }
  if (target.provider === 'openrouter' || target.provider === 'groq') {
    return runOpenAiCompatibleConversation({
      ...params,
      providerConfig: target.config,
      model: target.model,
      fetchImpl: overrides.fetchImpl || fetch,
    });
  }
  if (target.provider === 'ollama') {
    return runOllamaConversation({
      ...params,
      model: target.model,
      fetchImpl: overrides.fetchImpl || fetch,
    });
  }
  throw new AiServiceError(`Unsupported provider "${target.provider}".`, {
    status: 502,
    code: AI_ERROR_CODES.UNSUPPORTED_MODEL,
    provider: target.provider,
    model: target.model,
  });
}

function stableArgsKey(toolName, args) {
  try {
    const sorted = args && typeof args === 'object' && !Array.isArray(args)
      ? Object.keys(args).sort().reduce((acc, k) => { acc[k] = args[k]; return acc; }, {})
      : args;
    return `${toolName}::${JSON.stringify(sorted)}`;
  } catch {
    return `${toolName}::${String(args)}`;
  }
}

/**
 * Runs a resilient, FREE_ONLY-enforced multi-provider conversation with automatic fallback.
 *
 * Critical safety guarantee:
 * - Every tool execution is deduplicated within the turn by (toolName + normalized args).
 * - If a mutating/side-effecting tool already executed in this turn and a later model call fails,
 *   the manager does NOT switch providers or re-run the tool blindly; it returns an honest error
 *   so completed actions are never duplicated or lost.
 */
export async function runAssistantConversation({
  systemInstruction,
  historyMessages = [],
  userMessage,
  toolDeclarations = [],
  executeTool,
  maxSteps = 8,
  signal = null,
  overrides = {},
}) {
  assertNotAborted(signal);
  const runtime = getAiRuntimeConfig();
  const configs = overrides.configs || getProviderConfigs();
  const providerOrder = resolveProviderOrder(runtime.provider, runtime.fallbackEnabled);
  const { candidates, blocked } = buildCandidateTargets({
    freeOnly: runtime.freeOnly,
    providerOrder,
    configs,
  });

  if (candidates.length === 0) {
    if (blocked.length > 0) {
      throw new AiServiceError(
        `No eligible free models available (FREE_ONLY mode blocked: ${blocked.map((b) => `${b.provider}/${b.model}`).join(', ')}).`,
        {
          status: 503,
          code: AI_ERROR_CODES.FREE_ONLY_BLOCKED,
          retryable: false,
          fallbackEligible: false,
        }
      );
    }
    throw new AiServiceError(
      'No AI provider is configured on the server. Add GEMINI_API_KEY, OPENROUTER_API_KEY (openrouter/free), GROQ_API_KEY, or OLLAMA_BASE_URL + OLLAMA_MODEL.',
      {
        status: 503,
        code: AI_ERROR_CODES.NOT_CONFIGURED,
        retryable: false,
        fallbackEligible: false,
      }
    );
  }

  // Prefer targets not currently in cooldown; still try cooled-down targets only as last resort
  // when fallback is enabled and nothing else is healthy.
  const activeCandidates = candidates.filter((c) => !isTargetCoolingDown(c.provider, c.model));
  const cooldownCandidates = candidates.filter((c) => isTargetCoolingDown(c.provider, c.model));
  const ordered = activeCandidates.length > 0 ? activeCandidates : cooldownCandidates;

  const toolResultCache = new Map();
  let executedSideEffectTool = false;
  let executedAnyTool = false;

  const safeExecuteTool = async (toolName, args, meta = {}) => {
    assertNotAborted(signal);
    const key = stableArgsKey(toolName, args);
    if (toolResultCache.has(key)) {
      return toolResultCache.get(key);
    }
    executedAnyTool = true;
    if (!isReadOnlyTool(toolName)) {
      executedSideEffectTool = true;
    }
    const outcome = await executeTool(toolName, args, { ...meta, signal });
    toolResultCache.set(key, outcome);
    return outcome;
  };

  const attempted = [];
  let lastError = null;
  const maxRetries = runtime.maxRetries;

  for (let i = 0; i < ordered.length; i++) {
    const target = ordered[i];
    // Respect AI_FALLBACK_ENABLED=false by only trying the first model of the first provider.
    if (!runtime.fallbackEnabled && i > 0) break;

    let providerFailedPermanently = false;
    for (let attempt = 1; attempt <= Math.max(1, maxRetries + 1); attempt++) {
      assertNotAborted(signal, { provider: target.provider, model: target.model });
      const started = Date.now();
      try {
        const result = await invokeTarget(
          target,
          {
            systemInstruction,
            historyMessages,
            userMessage,
            canonicalTools: toolDeclarations,
            executeTool: safeExecuteTool,
            maxSteps,
            timeoutMs: runtime.timeoutMs,
            maxOutputTokens: runtime.maxOutputTokens,
            signal,
          },
          overrides
        );
        assertNotAborted(signal, { provider: target.provider, model: target.model });
        const latencyMs = Date.now() - started;
        recordTargetSuccess(target.provider, target.model, {
          latencyMs,
          tokenUsage: result.tokenUsage || null,
          toolCallingSupported: result.toolCallingSupported ?? true,
        });
        attempted.push({
          provider: target.provider,
          model: target.model,
          status: 'success',
          latency_ms: latencyMs,
          attempt,
        });
        return {
          text: result.text,
          provider: result.provider || target.provider,
          model: result.model || target.model,
          latencyMs,
          tokenUsage: result.tokenUsage || null,
          fallbackUsed: i > 0,
          attempted,
          executedAnyTool,
          executedSideEffectTool,
          status: getAiStatus(),
        };
      } catch (rawErr) {
        const latencyMs = Date.now() - started;
        const err = rawErr instanceof AiServiceError
          ? rawErr
          : new AiServiceError(redactSecrets(rawErr?.message || 'Unexpected AI error'), {
              status: 502,
              code: AI_ERROR_CODES.UPSTREAM_ERROR,
              provider: target.provider,
              model: target.model,
              fallbackEligible: true,
            });
        if (signal?.aborted || err.code === AI_ERROR_CODES.CANCELLED || err.isCancelled === true) {
          throw createCancelledError({ provider: target.provider, model: target.model });
        }
        lastError = err;
        recordTargetFailure(target.provider, target.model, err, { latencyMs });
        attempted.push({
          provider: target.provider,
          model: target.model,
          status: 'error',
          code: err.code,
          error: err.message,
          latency_ms: latencyMs,
          attempt,
        });

        // Never retry or fall back blindly once a side-effecting tool already executed in this turn.
        if (executedSideEffectTool) {
          err.fallbackEligible = false;
          err.attempted = attempted;
          throw err;
        }

        const canRetrySameTarget =
          err.retryable &&
          attempt <= maxRetries &&
          err.code !== AI_ERROR_CODES.QUOTA_EXHAUSTED &&
          err.code !== AI_ERROR_CODES.AUTH_ERROR &&
          err.code !== AI_ERROR_CODES.UNSUPPORTED_MODEL &&
          err.code !== AI_ERROR_CODES.INVALID_REQUEST;

        if (!canRetrySameTarget) {
          providerFailedPermanently = true;
          break;
        }

        const delayMs = overrides.skipBackoffDelay ? 0 : computeBackoffMs(attempt, err.retryAfterMs);
        if (delayMs > 0) {
          await abortableDelay(delayMs, signal);
        }
      }
    }

    if (executedSideEffectTool) break;
    if (!providerFailedPermanently && !runtime.fallbackEnabled) break;
  }

  const allUnavailable = new AiServiceError(
    attempted.length > 1
      ? `All configured free AI providers failed to respond. Last error (${lastError?.provider || 'provider'}): ${lastError?.message || 'unavailable'}`
      : (lastError?.message || 'All configured AI providers are temporarily unavailable.'),
    {
      status: lastError?.status === 429 ? 429 : 503,
      code: attempted.length > 1 ? AI_ERROR_CODES.ALL_UNAVAILABLE : (lastError?.code || AI_ERROR_CODES.ALL_UNAVAILABLE),
      retryable: Boolean(lastError?.retryable),
      fallbackEligible: false,
      provider: lastError?.provider || null,
      model: lastError?.model || null,
    }
  );
  allUnavailable.attempted = attempted;
  throw allUnavailable;
}
