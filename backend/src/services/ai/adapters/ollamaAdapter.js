import {
  AI_ERROR_CODES,
  AiServiceError,
  assertNotAborted,
  classifyUpstreamError,
  createCancelledError,
  emptyObjectSchemaIfNeeded,
  extractErrorMessageFromBody,
  normalizeCanonicalHistory,
  safeJsonParseArgs,
  withTimeout,
} from '../types.js';

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  '169.254.170.2',
  'metadata.google.internal',
  'metadata.goog',
]);

/**
 * Validates operator-supplied OLLAMA_BASE_URL (server env only).
 * Allows localhost/LAN for self-hosted Ollama while blocking credentials and cloud metadata endpoints.
 */
export function validateOllamaBaseUrl(raw) {
  const value = String(raw || '').trim();
  if (!value) return { ok: false, baseUrl: '', reason: 'OLLAMA_BASE_URL is not set.' };
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return { ok: false, baseUrl: '', reason: 'OLLAMA_BASE_URL must be a valid http:// or https:// URL.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, baseUrl: '', reason: 'OLLAMA_BASE_URL must use http:// or https://.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, baseUrl: '', reason: 'OLLAMA_BASE_URL must not contain embedded credentials.' };
  }
  if (BLOCKED_METADATA_HOSTS.has(parsed.hostname.toLowerCase())) {
    return { ok: false, baseUrl: '', reason: 'OLLAMA_BASE_URL cannot point to a cloud metadata host.' };
  }
  const normalized = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  return { ok: true, baseUrl: normalized, reason: null };
}

export function getOllamaConfig() {
  const rawBaseUrl = String(process.env.OLLAMA_BASE_URL || '').trim();
  const model = String(process.env.OLLAMA_MODEL || '').trim();
  const urlCheck = validateOllamaBaseUrl(rawBaseUrl);
  const missingEnv = [];
  if (!rawBaseUrl) missingEnv.push('OLLAMA_BASE_URL');
  if (!model) missingEnv.push('OLLAMA_MODEL');
  const configured = urlCheck.ok && Boolean(model);
  return {
    name: 'ollama',
    label: 'Ollama (Local)',
    configured,
    baseUrl: urlCheck.baseUrl,
    urlValid: urlCheck.ok,
    urlError: rawBaseUrl && !urlCheck.ok ? urlCheck.reason : null,
    primaryModel: model,
    models: model ? [model] : [],
    missingEnv,
    supportsToolCalling: null, // Verified dynamically via /api/show when reachable.
  };
}

export function toOllamaTools(canonicalTools = []) {
  return canonicalTools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: emptyObjectSchemaIfNeeded(tool.parameters),
    },
  }));
}

export async function probeOllama({ timeoutMs = 4000, fetchImpl = fetch } = {}) {
  const cfg = getOllamaConfig();
  if (!cfg.configured) {
    return {
      reachable: false,
      configured: false,
      modelFound: false,
      toolCallingSupported: null,
      error: cfg.urlError || 'Set OLLAMA_BASE_URL and OLLAMA_MODEL on the server to enable local inference.',
    };
  }

  try {
    const tagsRes = await withTimeout(
      (signal) => fetchImpl(`${cfg.baseUrl}/api/tags`, { method: 'GET', signal }),
      timeoutMs,
      'Ollama'
    );
    if (!tagsRes.ok) {
      return {
        reachable: false,
        configured: true,
        modelFound: false,
        toolCallingSupported: null,
        error: `Ollama returned HTTP ${tagsRes.status} from /api/tags.`,
      };
    }
    const tagsData = await tagsRes.json().catch(() => ({}));
    const modelNames = Array.isArray(tagsData?.models)
      ? tagsData.models.map((m) => String(m?.name || m?.model || '')).filter(Boolean)
      : [];
    const target = cfg.primaryModel;
    const modelFound = modelNames.some((n) => n === target || n === `${target}:latest` || n.startsWith(`${target}:`));

    let toolCallingSupported = null;
    if (modelFound) {
      try {
        const showRes = await withTimeout(
          (signal) => fetchImpl(`${cfg.baseUrl}/api/show`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: target }),
            signal,
          }),
          timeoutMs,
          'Ollama'
        );
        if (showRes.ok) {
          const showData = await showRes.json().catch(() => ({}));
          if (Array.isArray(showData?.capabilities)) {
            toolCallingSupported = showData.capabilities.includes('tools');
          }
        }
      } catch {
        // Older Ollama versions may not expose capabilities; leave null.
      }
    }

    return {
      reachable: true,
      configured: true,
      modelFound,
      availableModels: modelNames.slice(0, 20),
      toolCallingSupported,
      error: !modelFound
        ? `Model "${target}" is not pulled in Ollama yet.`
        : toolCallingSupported === false
          ? `Model "${target}" does not advertise tool-calling support in Ollama.`
          : null,
    };
  } catch (err) {
    return {
      reachable: false,
      configured: true,
      modelFound: false,
      toolCallingSupported: null,
      error: `Cannot reach Ollama at ${cfg.baseUrl}. Ensure Ollama is running and accessible from the backend server.`,
    };
  }
}

export async function runOllamaConversation({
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
  assertNotAborted(signal, { provider: 'ollama', model });
  const cfg = getOllamaConfig();
  if (!cfg.configured) {
    throw new AiServiceError(cfg.urlError || 'Ollama is not configured (OLLAMA_BASE_URL and OLLAMA_MODEL required).', {
      status: 503,
      code: AI_ERROR_CODES.NOT_CONFIGURED,
      provider: 'ollama',
      model,
      fallbackEligible: true,
    });
  }

  const messages = [{ role: 'system', content: String(systemInstruction || '') }];
  const canonical = normalizeCanonicalHistory(historyMessages, userMessage);
  for (const msg of canonical) {
    messages.push({ role: msg.role, content: msg.content });
  }

  const tools = toOllamaTools(canonicalTools);
  let finalText = '';
  let usageTotal = null;

  for (let step = 0; step < maxSteps; step++) {
    assertNotAborted(signal, { provider: 'ollama', model });

    const body = {
      model,
      stream: false,
      messages,
      options: {
        num_predict: maxOutputTokens,
        temperature: 0.2,
      },
    };
    if (tools.length > 0) {
      body.tools = tools;
    }

    let response;
    let payloadText = '';
    try {
      const fetchResult = await withTimeout(
        async (combinedSignal) => {
          const res = await fetchImpl(`${cfg.baseUrl}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: combinedSignal,
          });
          const text = await res.text();
          return { res, text };
        },
        timeoutMs,
        'Ollama',
        signal
      );
      response = fetchResult.res;
      payloadText = fetchResult.text;
    } catch (err) {
      if (signal?.aborted || err?.code === AI_ERROR_CODES.CANCELLED || err?.isCancelled === true) {
        throw createCancelledError({ provider: 'ollama', model });
      }
      throw classifyUpstreamError({
        provider: 'ollama',
        model,
        err,
        httpStatus: 0,
        detail: err?.message || 'Ensure Ollama is reachable from the backend server.',
        signal,
      });
    }

    assertNotAborted(signal, { provider: 'ollama', model });

    let data = null;
    try {
      data = payloadText ? JSON.parse(payloadText) : null;
    } catch {
      data = null;
    }

    if (!response.ok) {
      const detail = extractErrorMessageFromBody(data || payloadText) || `HTTP ${response.status}`;
      throw classifyUpstreamError({
        provider: 'ollama',
        model,
        httpStatus: response.status,
        detail,
      });
    }

    if (Number.isFinite(data?.prompt_eval_count) || Number.isFinite(data?.eval_count)) {
      usageTotal = {
        prompt_tokens: (usageTotal?.prompt_tokens || 0) + (Number(data.prompt_eval_count) || 0),
        completion_tokens: (usageTotal?.completion_tokens || 0) + (Number(data.eval_count) || 0),
      };
    }

    const msg = data?.message;
    if (!msg) {
      throw new AiServiceError('Ollama returned an empty response.', {
        status: 502,
        code: AI_ERROR_CODES.UPSTREAM_ERROR,
        provider: 'ollama',
        model,
        fallbackEligible: true,
      });
    }

    const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls.filter((tc) => tc?.function?.name) : [];
    const stepText = typeof msg.content === 'string' ? msg.content.trim() : '';

    if (toolCalls.length === 0) {
      finalText = stepText;
      break;
    }

    messages.push({
      role: 'assistant',
      content: msg.content || '',
      tool_calls: toolCalls,
    });

    for (const tc of toolCalls) {
      assertNotAborted(signal, { provider: 'ollama', model });
      const fnName = tc.function.name;
      const parsedArgs = safeJsonParseArgs(tc.function.arguments);
      let outcome;
      if (!parsedArgs.ok) {
        outcome = { status: 'error', error: parsedArgs.error, code: AI_ERROR_CODES.INVALID_TOOL_ARGS };
      } else {
        outcome = await executeTool(fnName, parsedArgs.value, { callId: `ollama_${fnName}_${step}`, signal });
      }
      assertNotAborted(signal, { provider: 'ollama', model });
      messages.push({
        role: 'tool',
        tool_name: fnName,
        content: JSON.stringify(outcome),
      });
    }

    if (step === maxSteps - 1 && stepText) {
      finalText = stepText;
    }
  }

  if (!finalText) {
    finalText = 'I processed your request, though I did not receive a summary message from the local model. Check the action details below for the exact status.';
  }

  return {
    text: finalText,
    provider: 'ollama',
    model,
    tokenUsage: usageTotal,
    toolCallingSupported: true,
  };
}
