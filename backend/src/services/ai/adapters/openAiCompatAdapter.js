import {
  AI_ERROR_CODES,
  AiServiceError,
  FREE_GROQ_MODELS,
  assertNotAborted,
  classifyUpstreamError,
  createCancelledError,
  dedupeStrings,
  emptyObjectSchemaIfNeeded,
  extractErrorMessageFromBody,
  normalizeCanonicalHistory,
  parseCsvModels,
  parseRetryAfterMs,
  safeJsonParseArgs,
  withTimeout,
} from '../types.js';

export function getOpenRouterConfig() {
  const apiKey = String(process.env.OPENROUTER_API_KEY || '').trim();
  const primaryModel = String(process.env.OPENROUTER_MODEL || '').trim() || 'openrouter/free';
  const fallbackModels = parseCsvModels(process.env.OPENROUTER_FALLBACK_MODELS);
  return {
    name: 'openrouter',
    label: 'OpenRouter',
    configured: Boolean(apiKey),
    apiKey,
    baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
    primaryModel,
    models: dedupeStrings([primaryModel, ...fallbackModels]),
    missingEnv: apiKey ? [] : ['OPENROUTER_API_KEY'],
    supportsToolCalling: true,
    extraHeaders: {
      'X-Title': 'Havico AI',
    },
  };
}

export function getGroqConfig() {
  const apiKey = String(process.env.GROQ_API_KEY || '').trim();
  const primaryModel = String(process.env.GROQ_MODEL || '').trim() || FREE_GROQ_MODELS[0];
  const fallbackRaw = process.env.GROQ_FALLBACK_MODELS;
  const fallbackModels = fallbackRaw !== undefined
    ? parseCsvModels(fallbackRaw)
    : ['llama-3.1-8b-instant'].filter((m) => m !== primaryModel);
  return {
    name: 'groq',
    label: 'Groq',
    configured: Boolean(apiKey),
    apiKey,
    baseUrl: 'https://api.groq.com/openai/v1/chat/completions',
    primaryModel,
    models: dedupeStrings([primaryModel, ...fallbackModels]),
    missingEnv: apiKey ? [] : ['GROQ_API_KEY'],
    supportsToolCalling: true,
    extraHeaders: {},
  };
}

export function toOpenAiTools(canonicalTools = []) {
  return canonicalTools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: emptyObjectSchemaIfNeeded(tool.parameters),
    },
  }));
}

function buildOpenAiMessages(systemInstruction, historyMessages, userMessage) {
  const messages = [{ role: 'system', content: String(systemInstruction || '') }];
  const canonical = normalizeCanonicalHistory(historyMessages, userMessage);
  for (const msg of canonical) {
    messages.push({ role: msg.role, content: msg.content });
  }
  return messages;
}

function accumulateUsage(total, usage) {
  if (!usage || typeof usage !== 'object') return total;
  const promptTokens = Number(usage.prompt_tokens);
  const completionTokens = Number(usage.completion_tokens);
  if (!Number.isFinite(promptTokens) && !Number.isFinite(completionTokens)) return total;
  return {
    prompt_tokens: (total?.prompt_tokens || 0) + (Number.isFinite(promptTokens) ? promptTokens : 0),
    completion_tokens: (total?.completion_tokens || 0) + (Number.isFinite(completionTokens) ? completionTokens : 0),
  };
}

function extractAssistantText(content) {
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .filter((part) => part && (part.type === 'text' || typeof part === 'string'))
      .map((part) => (typeof part === 'string' ? part : part.text || ''))
      .join('\n')
      .trim();
  }
  return '';
}

export async function runOpenAiCompatibleConversation({
  providerConfig,
  model,
  systemInstruction,
  historyMessages = [],
  userMessage,
  canonicalTools = [],
  executeTool,
  maxSteps = 8,
  timeoutMs = 60000,
  maxOutputTokens = 4096,
  signal = null,
  fetchImpl = fetch,
}) {
  assertNotAborted(signal, { provider: providerConfig?.name, model });
  if (!providerConfig?.apiKey) {
    throw new AiServiceError(`${providerConfig?.label || 'Provider'} API key is not configured on the server.`, {
      status: 503,
      code: AI_ERROR_CODES.NOT_CONFIGURED,
      provider: providerConfig?.name,
      fallbackEligible: true,
    });
  }

  const messages = buildOpenAiMessages(systemInstruction, historyMessages, userMessage);
  const tools = toOpenAiTools(canonicalTools);
  let finalText = '';
  let usageTotal = null;
  let actualModel = model;

  for (let step = 0; step < maxSteps; step++) {
    assertNotAborted(signal, { provider: providerConfig.name, model });

    const body = {
      model,
      messages,
      max_tokens: maxOutputTokens,
      temperature: 0.2,
    };
    if (tools.length > 0) {
      body.tools = tools;
      body.tool_choice = 'auto';
    }

    let response;
    let payloadText = '';
    try {
      const fetchResult = await withTimeout(
        async (combinedSignal) => {
          const res = await fetchImpl(providerConfig.baseUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${providerConfig.apiKey}`,
              ...(providerConfig.extraHeaders || {}),
            },
            body: JSON.stringify(body),
            signal: combinedSignal,
          });
          const text = await res.text();
          return { res, text };
        },
        timeoutMs,
        providerConfig.label,
        signal
      );
      response = fetchResult.res;
      payloadText = fetchResult.text;
    } catch (err) {
      if (signal?.aborted || err?.code === AI_ERROR_CODES.CANCELLED || err?.isCancelled === true) {
        throw createCancelledError({ provider: providerConfig.name, model });
      }
      throw classifyUpstreamError({
        provider: providerConfig.name,
        model,
        err,
        httpStatus: 0,
        detail: err?.message || '',
        signal,
      });
    }

    assertNotAborted(signal, { provider: providerConfig.name, model });

    let data = null;
    try {
      data = payloadText ? JSON.parse(payloadText) : null;
    } catch {
      data = null;
    }

    if (!response.ok) {
      const retryAfterMs = parseRetryAfterMs(response.headers);
      const detail = extractErrorMessageFromBody(data || payloadText) || `HTTP ${response.status}`;
      throw classifyUpstreamError({
        provider: providerConfig.name,
        model,
        httpStatus: response.status,
        detail,
        retryAfterMs,
      });
    }

    if (typeof data?.model === 'string' && data.model.trim()) {
      actualModel = data.model.trim();
    }
    usageTotal = accumulateUsage(usageTotal, data?.usage);

    const choice = data?.choices?.[0];
    const message = choice?.message;
    if (!message) {
      throw new AiServiceError(`${providerConfig.label} returned an empty response.`, {
        status: 502,
        code: AI_ERROR_CODES.UPSTREAM_ERROR,
        provider: providerConfig.name,
        model,
        fallbackEligible: true,
      });
    }

    const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls.filter((tc) => tc?.function?.name) : [];
    const stepText = extractAssistantText(message.content);

    if (toolCalls.length === 0) {
      finalText = stepText;
      break;
    }

    messages.push({
      role: 'assistant',
      content: message.content ?? null,
      tool_calls: toolCalls,
    });

    for (const tc of toolCalls) {
      assertNotAborted(signal, { provider: providerConfig.name, model });
      const fnName = tc.function.name;
      const callId = tc.id || `call_${fnName}_${step}`;
      const parsedArgs = safeJsonParseArgs(tc.function.arguments);
      let outcome;
      if (!parsedArgs.ok) {
        outcome = { status: 'error', error: parsedArgs.error, code: AI_ERROR_CODES.INVALID_TOOL_ARGS };
      } else {
        outcome = await executeTool(fnName, parsedArgs.value, { callId, signal });
      }
      assertNotAborted(signal, { provider: providerConfig.name, model });
      messages.push({
        role: 'tool',
        tool_call_id: callId,
        name: fnName,
        content: JSON.stringify(outcome),
      });
    }

    if (step === maxSteps - 1 && stepText) {
      finalText = stepText;
    }
  }

  if (!finalText) {
    finalText = 'I processed your request, though I did not receive a summary message from the model. Check the action details below for the exact status.';
  }

  return {
    text: finalText,
    provider: providerConfig.name,
    model: actualModel,
    tokenUsage: usageTotal,
    toolCallingSupported: true,
  };
}
