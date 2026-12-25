import { GoogleGenAI } from '@google/genai';
import {
  AI_ERROR_CODES,
  AiServiceError,
  FREE_GEMINI_MODELS,
  assertNotAborted,
  classifyUpstreamError,
  createCancelledError,
  dedupeStrings,
  extractErrorMessageFromBody,
  normalizeCanonicalHistory,
  parseCsvModels,
  parseRetryAfterMs,
  safeJsonParseArgs,
  withTimeout,
} from '../types.js';

let cachedClient = null;
let cachedKey = '';

function getGeminiClient(apiKey) {
  if (!apiKey) {
    throw new AiServiceError('GEMINI_API_KEY is not configured on the server.', {
      status: 503,
      code: AI_ERROR_CODES.NOT_CONFIGURED,
      provider: 'gemini',
      fallbackEligible: true,
    });
  }
  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });
    cachedKey = apiKey;
  }
  return cachedClient;
}

export function getGeminiConfig() {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  const primaryModel = String(process.env.GEMINI_MODEL || '').trim() || FREE_GEMINI_MODELS[0];
  const fallbackRaw = process.env.GEMINI_FALLBACK_MODELS;
  const fallbackModels = fallbackRaw !== undefined
    ? parseCsvModels(fallbackRaw)
    : FREE_GEMINI_MODELS.filter((m) => m !== primaryModel);
  const models = dedupeStrings([primaryModel, ...fallbackModels]);
  return {
    name: 'gemini',
    label: 'Google Gemini',
    configured: Boolean(apiKey),
    apiKey,
    primaryModel,
    models,
    missingEnv: apiKey ? [] : ['GEMINI_API_KEY'],
    supportsToolCalling: true,
  };
}

export function toGeminiToolDeclarations(canonicalTools = []) {
  return canonicalTools.map((tool) => {
    const declaration = {
      type: 'function',
      name: tool.name,
      description: tool.description,
    };
    const props = tool.parameters?.properties;
    if (props && typeof props === 'object' && Object.keys(props).length > 0) {
      declaration.parameters = tool.parameters;
    }
    return declaration;
  });
}

export function buildGeminiInitialSteps(historyMessages, userMessage) {
  const canonical = normalizeCanonicalHistory(historyMessages, userMessage);
  return canonical.map((msg) => ({
    type: msg.role === 'assistant' ? 'model_output' : 'user_input',
    content: [{ type: 'text', text: msg.content }],
  }));
}

export function extractGeminiText(interaction) {
  if (!interaction) return '';
  if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  if (Array.isArray(interaction.steps)) {
    const text = interaction.steps
      .filter((step) => step && step.type === 'model_output' && Array.isArray(step.content))
      .flatMap((step) => step.content)
      .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text)
      .join('\n')
      .trim();
    if (text) return text;
  }
  return '';
}

export function extractGeminiFunctionCalls(interaction) {
  if (!interaction || !Array.isArray(interaction.steps)) return [];
  return interaction.steps.filter((step) => step && step.type === 'function_call' && step.name);
}

function extractUsage(interaction) {
  const usage = interaction?.usage || interaction?.usage_metadata;
  if (!usage || typeof usage !== 'object') return null;
  const promptTokens = Number(usage.total_input_tokens ?? usage.prompt_tokens ?? usage.input_tokens);
  const completionTokens = Number(usage.total_output_tokens ?? usage.completion_tokens ?? usage.output_tokens);
  if (!Number.isFinite(promptTokens) && !Number.isFinite(completionTokens)) return null;
  return {
    prompt_tokens: Number.isFinite(promptTokens) ? promptTokens : 0,
    completion_tokens: Number.isFinite(completionTokens) ? completionTokens : 0,
  };
}

function accumulateUsage(total, next) {
  if (!next) return total;
  return {
    prompt_tokens: (total?.prompt_tokens || 0) + (next.prompt_tokens || 0),
    completion_tokens: (total?.completion_tokens || 0) + (next.completion_tokens || 0),
  };
}

export async function runGeminiConversation({
  model,
  systemInstruction,
  historyMessages = [],
  userMessage,
  canonicalTools = [],
  executeTool,
  maxSteps = 8,
  timeoutMs = 60000,
  signal = null,
  clientOverride = null,
}) {
  assertNotAborted(signal, { provider: 'gemini', model });
  const config = getGeminiConfig();
  const client = clientOverride || getGeminiClient(config.apiKey);
  const toolDeclarations = toGeminiToolDeclarations(canonicalTools);
  const inputSteps = buildGeminiInitialSteps(historyMessages, userMessage);

  let lastInteraction = null;
  let finalText = '';
  let usageTotal = null;

  for (let step = 0; step < maxSteps; step++) {
    assertNotAborted(signal, { provider: 'gemini', model });

    const requestParams = {
      model,
      store: false,
      system_instruction: systemInstruction,
      input: inputSteps,
    };
    if (toolDeclarations.length > 0) {
      requestParams.tools = toolDeclarations;
    }

    let interaction;
    try {
      // Do not pass deprecated temperature/top_p or tight max_output_tokens to gemini-helium.
      interaction = await withTimeout(
        (combinedSignal) => client.interactions.create(requestParams, { signal: combinedSignal }),
        timeoutMs,
        'Google Gemini',
        signal
      );
    } catch (err) {
      if (signal?.aborted || err?.code === AI_ERROR_CODES.CANCELLED || err?.isCancelled === true) {
        throw createCancelledError({ provider: 'gemini', model });
      }
      const httpStatus = Number(err?.status || err?.statusCode || err?.httpMeta?.response?.status || 0);
      const retryAfterMs = parseRetryAfterMs(err?.httpMeta?.response?.headers || err?.headers);
      const detail = extractErrorMessageFromBody(err?.body || err?.error || err?.message);
      throw classifyUpstreamError({
        provider: 'gemini',
        model,
        err,
        httpStatus,
        detail,
        retryAfterMs,
        signal,
      });
    }

    assertNotAborted(signal, { provider: 'gemini', model });

    lastInteraction = interaction;
    usageTotal = accumulateUsage(usageTotal, extractUsage(interaction));

    const functionCalls = extractGeminiFunctionCalls(interaction);
    const stepText = extractGeminiText(interaction);

    if (functionCalls.length === 0) {
      finalText = stepText;
      break;
    }

    // Replay the full model step sequence (preserving thought signatures and function_call steps).
    if (Array.isArray(interaction.steps) && interaction.steps.length > 0) {
      inputSteps.push(...interaction.steps);
    }

    for (const call of functionCalls) {
      assertNotAborted(signal, { provider: 'gemini', model });
      const parsedArgs = safeJsonParseArgs(call.arguments);
      let outcome;
      if (!parsedArgs.ok) {
        outcome = { status: 'error', error: parsedArgs.error, code: AI_ERROR_CODES.INVALID_TOOL_ARGS };
      } else {
        outcome = await executeTool(call.name, parsedArgs.value, { callId: call.id, signal });
      }
      assertNotAborted(signal, { provider: 'gemini', model });
      inputSteps.push({
        type: 'function_result',
        call_id: call.id,
        name: call.name,
        result: JSON.stringify(outcome),
      });
    }

    if (step === maxSteps - 1 && stepText) {
      finalText = stepText;
    }
  }

  if (!finalText) {
    finalText = extractGeminiText(lastInteraction)
      || 'I processed your request, though I did not receive a summary message from the model. Check the action details below for the exact status.';
  }

  return {
    text: finalText,
    provider: 'gemini',
    model,
    tokenUsage: usageTotal,
    toolCallingSupported: true,
  };
}
