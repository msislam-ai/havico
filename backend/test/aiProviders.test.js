import assert from 'node:assert/strict';
import {
  AI_ERROR_CODES,
  isModelAllowedInFreeMode,
  normalizeCanonicalHistory,
  parseRetryAfterMs,
  redactSecrets,
} from '../src/services/ai/types.js';
import { resetHealthState } from '../src/services/ai/health.js';
import { runGeminiConversation, toGeminiToolDeclarations } from '../src/services/ai/adapters/geminiAdapter.js';
import { runOpenAiCompatibleConversation, toOpenAiTools } from '../src/services/ai/adapters/openAiCompatAdapter.js';
import { probeOllama, runOllamaConversation, toOllamaTools, validateOllamaBaseUrl } from '../src/services/ai/adapters/ollamaAdapter.js';
import { getAiStatus, runAssistantConversation } from '../src/services/ai/providerManager.js';
import { buildSystemInstruction } from '../src/services/aiContext.js';
import { getToolDeclarations } from '../src/services/aiTools.js';
import { pool } from '../src/config/db.js';

function saveEnv(keys) {
  const snap = {};
  for (const k of keys) snap[k] = process.env[k];
  return () => {
    for (const k of keys) {
      if (snap[k] === undefined) delete process.env[k];
      else process.env[k] = snap[k];
    }
  };
}

function mockJsonResponse(status, body, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
  };
}

async function runTests() {
  const ENV_KEYS = [
    'AI_PROVIDER',
    'AI_FALLBACK_ENABLED',
    'AI_FREE_ONLY',
    'AI_MAX_RETRIES',
    'GEMINI_API_KEY',
    'GEMINI_MODEL',
    'GEMINI_FALLBACK_MODELS',
    'OPENROUTER_API_KEY',
    'OPENROUTER_MODEL',
    'OPENROUTER_FALLBACK_MODELS',
    'GROQ_API_KEY',
    'GROQ_MODEL',
    'GROQ_FALLBACK_MODELS',
    'OLLAMA_BASE_URL',
    'OLLAMA_MODEL',
  ];
  const restoreEnv = saveEnv(ENV_KEYS);
  const clearAiEnv = () => {
    for (const k of ENV_KEYS) delete process.env[k];
    resetHealthState();
  };

  let passed = 0;
  const pass = (name) => {
    passed += 1;
    console.log(`PASS [MOCK]: ${name}`);
  };

  try {
    // 1. All 80 tools valid across Gemini, OpenAI-compat, and Ollama adapters
    const canonicalTools = getToolDeclarations();
    assert.equal(canonicalTools.length, 80, `Expected 80 tools, got ${canonicalTools.length}`);
    const geminiTools = toGeminiToolDeclarations(canonicalTools);
    assert.equal(geminiTools.length, 80);
    assert.equal(
      geminiTools.filter((t) => t.parameters && Object.keys(t.parameters.properties || {}).length === 0).length,
      0,
      'Gemini declarations must omit empty object parameter schemas'
    );
    const oaiTools = toOpenAiTools(canonicalTools);
    assert.equal(oaiTools.length, 80);
    assert.ok(oaiTools.every((t) => t.type === 'function' && t.function?.parameters?.type === 'object'));
    const ollamaTools = toOllamaTools(canonicalTools);
    assert.equal(ollamaTools.length, 80);
    pass('All 80 tools convert cleanly for Gemini, OpenRouter/Groq, and Ollama');

    // 2. FREE_ONLY model policy enforcement
    assert.equal(isModelAllowedInFreeMode('gemini', 'gemini-helium').allowed, true);
    assert.equal(isModelAllowedInFreeMode('gemini', 'gemini-3.5-flash-lite').allowed, true);
    assert.equal(isModelAllowedInFreeMode('gemini', 'gemini-4-neon').allowed, false);
    assert.equal(isModelAllowedInFreeMode('gemini', 'gemini-4-carbon').allowed, false);
    assert.equal(isModelAllowedInFreeMode('gemini', 'gemini-2.0-flash').allowed, false);
    assert.equal(isModelAllowedInFreeMode('openrouter', 'openrouter/free').allowed, true);
    assert.equal(isModelAllowedInFreeMode('openrouter', 'meta-llama/llama-3.3-70b-instruct:free').allowed, true);
    assert.equal(isModelAllowedInFreeMode('openrouter', 'openai/gpt-4o').allowed, false);
    assert.equal(isModelAllowedInFreeMode('groq', 'llama-3.3-70b-versatile').allowed, true);
    assert.equal(isModelAllowedInFreeMode('groq', 'unknown-paid-model-xyz').allowed, false);
    assert.equal(isModelAllowedInFreeMode('ollama', 'llama3.2').allowed, true);
    pass('FREE_ONLY policy strictly allows free models and blocks paid/deprecated models');

    // 3. Secret redaction & Retry-After parsing & history normalization
    const leaked = 'Error with AIzaSyA1234567890abcdefghij and sk-or-v1-1234567890abcdefghij and gsk_1234567890abcdefghij and Bearer abcdefghijklmnop';
    const clean = redactSecrets(leaked);
    assert.ok(!clean.includes('AIzaSyA'));
    assert.ok(!clean.includes('sk-or-v1-'));
    assert.ok(!clean.includes('gsk_12345'));
    assert.ok(!clean.includes('abcdefghijklmnop'));
    assert.equal(parseRetryAfterMs(new Headers({ 'retry-after': '2' })), 2000);
    const norm = normalizeCanonicalHistory(
      [
        { role: 'assistant', content: 'orphan' },
        { role: 'user', content: 'first' },
        { role: 'user', content: 'second' },
        { role: 'assistant', content: 'reply' },
      ],
      'latest'
    );
    assert.equal(norm[0].role, 'user');
    assert.match(norm[0].content, /first/);
    assert.match(norm[0].content, /second/);
    assert.equal(norm[norm.length - 1].content, 'latest');
    pass('Secret redaction, Retry-After parsing, and canonical history normalization verified');

    // 4. Prompt-injection defense rule present in system instruction
    const sys = buildSystemInstruction({
      now: { date: '2026-12-25', tomorrow: '2026-12-26', time: '10:00', weekday: 'Friday', timezone: 'UTC' },
      user: { id: '1', name: 'Test', category: 'student' },
      preferences: { currency: 'USD', week_starts_on: 1 },
      tasks: { overdue: 0, due_today: 0, due_tomorrow: 0, open: 0, completed_this_week: 0 },
      habits: { completed_today: 0, scheduled_today: 0, active_total: 0 },
      goals: { active_count: 0 },
      projects: { active_count: 0, overdue_count: 0 },
      exams: { upcoming_14d: [] },
      events: { upcoming_7d_count: 0 },
      focus: { week_minutes: 0, week_sessions: 0, week_study_minutes: 0, active_timer: null },
      notes: { active_count: 0 },
      study: { active_subjects: 0 },
      finance: { month: '2026-12', month_income: 0, month_expense: 0, currency: 'USD', month_transactions: 0 },
      daily_review: { completed_today: false },
    });
    assert.match(sys, /prompt-injection/i);
    assert.match(sys, /untrusted data/i);
    pass('System instruction includes explicit prompt-injection defense rule');

    // 5. Gemini adapter success with multi-step tool call + strict steps payload
    let geminiCalls = 0;
    const fakeGeminiClient = {
      interactions: {
        create: async (params) => {
          geminiCalls += 1;
          assert.equal(params.store, false);
          assert.equal(params.generation_config, undefined, 'Must not send deprecated temperature config');
          assert.ok(Array.isArray(params.input) && params.input[0].type === 'user_input');
          if (geminiCalls === 1) {
            return {
              steps: [{ type: 'function_call', id: 'fc_1', name: 'list_tasks', arguments: { filter: 'overdue' } }],
              usage: { total_input_tokens: 120, total_output_tokens: 20 },
            };
          }
          const fnResult = params.input.find((s) => s.type === 'function_result' && s.call_id === 'fc_1');
          assert.ok(fnResult && typeof fnResult.result === 'string');
          return {
            output_text: 'You have 0 overdue tasks.',
            usage: { total_input_tokens: 150, total_output_tokens: 12 },
          };
        },
      },
    };
    const gRes = await runGeminiConversation({
      model: 'gemini-helium',
      systemInstruction: 'test',
      historyMessages: [],
      userMessage: 'Show overdue tasks',
      canonicalTools: [canonicalTools[0]],
      executeTool: async () => ({ status: 'completed', data: { tasks: [] } }),
      clientOverride: fakeGeminiClient,
    });
    assert.equal(gRes.text, 'You have 0 overdue tasks.');
    assert.equal(gRes.tokenUsage.prompt_tokens, 270);
    pass('Gemini Interactions API adapter handles multi-step tool calling and token usage');

    // 6. Gemini quota exhausted error classification
    await assert.rejects(
      () => runGeminiConversation({
        model: 'gemini-helium',
        systemInstruction: 'test',
        userMessage: 'Hi',
        canonicalTools: [],
        executeTool: async () => ({}),
        clientOverride: {
          interactions: {
            create: async () => {
              const e = new Error('RESOURCE_EXHAUSTED: exceeded your current quota');
              e.status = 429;
              throw e;
            },
          },
        },
      }),
      (err) => err.code === AI_ERROR_CODES.QUOTA_EXHAUSTED
    );
    pass('Gemini quota exhaustion (429) classified accurately as QUOTA_EXHAUSTED');

    // 7. OpenRouter adapter success with tool calling
    let orCall = 0;
    const orRes = await runOpenAiCompatibleConversation({
      providerConfig: {
        name: 'openrouter',
        label: 'OpenRouter',
        apiKey: 'fake-or-key',
        baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
        extraHeaders: { 'X-Title': 'Havico AI' },
      },
      model: 'openrouter/free',
      systemInstruction: 'test',
      userMessage: 'Check tasks',
      canonicalTools: [canonicalTools[0]],
      executeTool: async () => ({ status: 'completed', data: { count: 2 } }),
      fetchImpl: async (_url, init) => {
        orCall += 1;
        const body = JSON.parse(init.body);
        assert.equal(body.model, 'openrouter/free');
        if (orCall === 1) {
          return mockJsonResponse(200, {
            model: 'meta-llama/llama-3.3-70b-instruct:free',
            choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'tc1', type: 'function', function: { name: 'list_tasks', arguments: '{"filter":"all"}' } }] } }],
            usage: { prompt_tokens: 80, completion_tokens: 15 },
          });
        }
        assert.ok(body.messages.some((m) => m.role === 'tool' && m.tool_call_id === 'tc1'));
        return mockJsonResponse(200, {
          model: 'meta-llama/llama-3.3-70b-instruct:free',
          choices: [{ message: { role: 'assistant', content: 'Found 2 tasks.' } }],
          usage: { prompt_tokens: 110, completion_tokens: 10 },
        });
      },
    });
    assert.equal(orRes.text, 'Found 2 tasks.');
    assert.equal(orRes.provider, 'openrouter');
    assert.equal(orRes.tokenUsage.prompt_tokens, 190);
    pass('OpenRouter adapter handles free model routing and tool calls');

    // 8. Groq adapter success
    const groqRes = await runOpenAiCompatibleConversation({
      providerConfig: {
        name: 'groq',
        label: 'Groq',
        apiKey: 'fake-groq-key',
        baseUrl: 'https://api.groq.com/openai/v1/chat/completions',
        extraHeaders: {},
      },
      model: 'llama-3.3-70b-versatile',
      systemInstruction: 'test',
      userMessage: 'Hello',
      canonicalTools: [],
      executeTool: async () => ({}),
      fetchImpl: async () => mockJsonResponse(200, {
        model: 'llama-3.3-70b-versatile',
        choices: [{ message: { role: 'assistant', content: 'Groq ready.' } }],
        usage: { prompt_tokens: 20, completion_tokens: 5 },
      }),
    });
    assert.equal(groqRes.text, 'Groq ready.');
    assert.equal(groqRes.provider, 'groq');
    pass('Groq adapter executes successfully');

    // 9. Ollama URL validation (SSRF metadata block + localhost allowed) + probe + chat
    assert.equal(validateOllamaBaseUrl('http://127.0.0.1:11434').ok, true);
    assert.equal(validateOllamaBaseUrl('http://169.254.169.254/latest').ok, false);
    assert.equal(validateOllamaBaseUrl('http://user:pass@localhost:11434').ok, false);
    assert.equal(validateOllamaBaseUrl('file:///etc/passwd').ok, false);

    clearAiEnv();
    process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
    process.env.OLLAMA_MODEL = 'llama3.2';
    const probeOk = await probeOllama({
      fetchImpl: async (url) => {
        if (url.endsWith('/api/tags')) return mockJsonResponse(200, { models: [{ name: 'llama3.2:latest' }] });
        if (url.endsWith('/api/show')) return mockJsonResponse(200, { capabilities: ['completion', 'tools'] });
        return mockJsonResponse(404, {});
      },
    });
    assert.equal(probeOk.reachable, true);
    assert.equal(probeOk.modelFound, true);
    assert.equal(probeOk.toolCallingSupported, true);

    const olRes = await runOllamaConversation({
      model: 'llama3.2',
      systemInstruction: 'test',
      userMessage: 'Hi local',
      canonicalTools: [],
      executeTool: async () => ({}),
      fetchImpl: async () => mockJsonResponse(200, {
        message: { role: 'assistant', content: 'Ollama replied.' },
        prompt_eval_count: 14,
        eval_count: 6,
      }),
    });
    assert.equal(olRes.text, 'Ollama replied.');
    assert.equal(olRes.provider, 'ollama');
    pass('Ollama URL validation, capability probe, and chat adapter verified');

    // 10. Provider errors: auth failure, unsupported model, timeout
    await assert.rejects(
      () => runOpenAiCompatibleConversation({
        providerConfig: { name: 'openrouter', label: 'OpenRouter', apiKey: 'bad', baseUrl: 'https://openrouter.ai/api/v1/chat/completions' },
        model: 'openrouter/free',
        systemInstruction: 't',
        userMessage: 'hi',
        canonicalTools: [],
        executeTool: async () => ({}),
        fetchImpl: async () => mockJsonResponse(401, { error: { message: 'Invalid API key' } }),
      }),
      (err) => err.code === AI_ERROR_CODES.AUTH_ERROR
    );
    await assert.rejects(
      () => runOpenAiCompatibleConversation({
        providerConfig: { name: 'openrouter', label: 'OpenRouter', apiKey: 'k', baseUrl: 'https://openrouter.ai/api/v1/chat/completions' },
        model: 'openrouter/free',
        systemInstruction: 't',
        userMessage: 'hi',
        canonicalTools: [],
        executeTool: async () => ({}),
        fetchImpl: async () => mockJsonResponse(404, { error: { message: 'Model does not support tool use' } }),
      }),
      (err) => err.code === AI_ERROR_CODES.UNSUPPORTED_MODEL
    );
    await assert.rejects(
      () => runOpenAiCompatibleConversation({
        providerConfig: { name: 'groq', label: 'Groq', apiKey: 'k', baseUrl: 'https://api.groq.com/openai/v1/chat/completions' },
        model: 'llama-3.3-70b-versatile',
        systemInstruction: 't',
        userMessage: 'hi',
        canonicalTools: [],
        executeTool: async () => ({}),
        timeoutMs: 20,
        fetchImpl: async (_u, init) => new Promise((_res, rej) => {
          init.signal.addEventListener('abort', () => {
            const e = new Error('aborted');
            e.name = 'AbortError';
            rej(e);
          });
        }),
      }),
      (err) => err.code === AI_ERROR_CODES.TIMEOUT
    );
    pass('Invalid credentials, unsupported model, and timeout errors classified accurately');

    // 11. Fallback chain: Gemini quota exhausted -> OpenRouter free succeeds
    clearAiEnv();
    process.env.AI_PROVIDER = 'auto';
    process.env.AI_FALLBACK_ENABLED = 'true';
    process.env.AI_FREE_ONLY = 'true';
    process.env.AI_MAX_RETRIES = '0';
    process.env.GEMINI_API_KEY = 'fake-gemini';
    process.env.GEMINI_MODEL = 'gemini-helium';
    process.env.GEMINI_FALLBACK_MODELS = '';
    process.env.OPENROUTER_API_KEY = 'fake-or';
    process.env.OPENROUTER_MODEL = 'openrouter/free';

    const fbResult = await runAssistantConversation({
      systemInstruction: 'test',
      userMessage: 'Help me plan',
      toolDeclarations: [],
      executeTool: async () => ({}),
      overrides: {
        skipBackoffDelay: true,
        geminiClient: {
          interactions: {
            create: async () => {
              const e = new Error('quota exceeded');
              e.status = 429;
              throw e;
            },
          },
        },
        fetchImpl: async () => mockJsonResponse(200, {
          model: 'openrouter/free',
          choices: [{ message: { role: 'assistant', content: 'Served by OpenRouter free fallback.' } }],
        }),
      },
    });
    assert.equal(fbResult.provider, 'openrouter');
    assert.equal(fbResult.fallbackUsed, true);
    assert.equal(fbResult.text, 'Served by OpenRouter free fallback.');
    pass('Fallback switches from quota-exhausted Gemini to OpenRouter free automatically');

    // 12. FREE_ONLY blocks paid models and refuses paid fallback
    clearAiEnv();
    process.env.AI_FREE_ONLY = 'true';
    process.env.GEMINI_API_KEY = 'fake-gemini';
    process.env.GEMINI_MODEL = 'gemini-4-neon';
    process.env.GEMINI_FALLBACK_MODELS = '';
    process.env.OPENROUTER_API_KEY = 'fake-or';
    process.env.OPENROUTER_MODEL = 'openai/gpt-4o';
    const blockedStatus = getAiStatus();
    assert.equal(blockedStatus.configured, false);
    assert.equal(blockedStatus.overall_state, 'blocked');
    assert.equal(blockedStatus.blocked_models.length, 2);
    await assert.rejects(
      () => runAssistantConversation({
        systemInstruction: 'test',
        userMessage: 'Hi',
        toolDeclarations: [],
        executeTool: async () => ({}),
      }),
      (err) => err.code === AI_ERROR_CODES.FREE_ONLY_BLOCKED
    );
    pass('FREE_ONLY blocks paid Gemini and OpenRouter models with zero paid fallback');

    // 13. All providers unavailable returns honest ALL_UNAVAILABLE error
    clearAiEnv();
    process.env.AI_FREE_ONLY = 'true';
    process.env.AI_MAX_RETRIES = '0';
    process.env.GEMINI_API_KEY = 'fake-gemini';
    process.env.GEMINI_MODEL = 'gemini-helium';
    process.env.GEMINI_FALLBACK_MODELS = '';
    process.env.OPENROUTER_API_KEY = 'fake-or';
    process.env.OPENROUTER_MODEL = 'openrouter/free';
    await assert.rejects(
      () => runAssistantConversation({
        systemInstruction: 'test',
        userMessage: 'Hi',
        toolDeclarations: [],
        executeTool: async () => ({}),
        overrides: {
          skipBackoffDelay: true,
          geminiClient: {
            interactions: { create: async () => { const e = new Error('down'); e.status = 503; throw e; } },
          },
          fetchImpl: async () => mockJsonResponse(503, { error: { message: 'outage' } }),
        },
      }),
      (err) => err.code === AI_ERROR_CODES.ALL_UNAVAILABLE && err.attempted.length === 2
    );
    pass('All-providers-unavailable returns honest error listing attempted providers');

    // 14. Single-execution tool safeguard: mutating tool runs ONCE; post-tool failure stops fallback
    clearAiEnv();
    process.env.AI_FREE_ONLY = 'true';
    process.env.AI_FALLBACK_ENABLED = 'true';
    process.env.AI_MAX_RETRIES = '1';
    process.env.GEMINI_API_KEY = 'fake-gemini';
    process.env.GEMINI_MODEL = 'gemini-helium';
    process.env.GEMINI_FALLBACK_MODELS = '';
    process.env.OPENROUTER_API_KEY = 'fake-or';
    process.env.OPENROUTER_MODEL = 'openrouter/free';

    let execCount = 0;
    let orCalledAfterMutation = false;
    let gStep = 0;
    await assert.rejects(
      () => runAssistantConversation({
        systemInstruction: 'test',
        userMessage: 'Create task',
        toolDeclarations: [canonicalTools.find((t) => t.name === 'create_task')],
        executeTool: async () => {
          execCount += 1;
          return { status: 'completed', data: { task: { id: '99' } } };
        },
        overrides: {
          skipBackoffDelay: true,
          geminiClient: {
            interactions: {
              create: async () => {
                gStep += 1;
                if (gStep === 1) {
                  return { steps: [{ type: 'function_call', id: 'fc_mut', name: 'create_task', arguments: { title: 'Test' } }] };
                }
                const e = new Error('upstream dropped after mutation');
                e.status = 503;
                throw e;
              },
            },
          },
          fetchImpl: async () => {
            orCalledAfterMutation = true;
            return mockJsonResponse(200, { choices: [{ message: { role: 'assistant', content: 'Should never run' } }] });
          },
        },
      }),
      (err) => err.fallbackEligible === false
    );
    assert.equal(execCount, 1, 'Mutating tool must execute exactly once');
    assert.equal(orCalledAfterMutation, false, 'Fallback must NOT run after a side-effecting tool already executed');
    pass('Single-execution tool safeguard prevents duplicate mutations and unsafe post-tool fallback');

    // 15. Gemini Interactions API cancellation via AbortSignal (no retry, no fallback, no health penalty)
    clearAiEnv();
    process.env.AI_PROVIDER = 'auto';
    process.env.AI_FALLBACK_ENABLED = 'true';
    process.env.AI_FREE_ONLY = 'true';
    process.env.AI_MAX_RETRIES = '2';
    process.env.GEMINI_API_KEY = 'fake-gemini';
    process.env.GEMINI_MODEL = 'gemini-helium';
    process.env.GEMINI_FALLBACK_MODELS = '';
    process.env.OPENROUTER_API_KEY = 'fake-or';
    process.env.OPENROUTER_MODEL = 'openrouter/free';

    const gemCtrl = new AbortController();
    let gemSignalSeen = false;
    let gemFallbackCalled = false;
    let gemAttempts = 0;
    await assert.rejects(
      () => runAssistantConversation({
        systemInstruction: 'test',
        userMessage: 'Long request',
        toolDeclarations: [],
        signal: gemCtrl.signal,
        executeTool: async () => ({}),
        overrides: {
          skipBackoffDelay: true,
          geminiClient: {
            interactions: {
              create: async (_params, options) => {
                gemAttempts += 1;
                gemSignalSeen = Boolean(options?.signal);
                setTimeout(() => gemCtrl.abort(), 15);
                return new Promise((_res, rej) => {
                  options.signal.addEventListener('abort', () => {
                    const e = new Error('aborted');
                    e.name = 'AbortError';
                    rej(e);
                  });
                });
              },
            },
          },
          fetchImpl: async () => {
            gemFallbackCalled = true;
            return mockJsonResponse(200, { choices: [{ message: { role: 'assistant', content: 'Should never run' } }] });
          },
        },
      }),
      (err) => err.code === AI_ERROR_CODES.CANCELLED && err.status === 499
    );
    assert.equal(gemSignalSeen, true, 'Gemini adapter must pass AbortSignal to client.interactions.create');
    assert.equal(gemAttempts, 1, 'Cancelled Gemini request must NOT retry');
    assert.equal(gemFallbackCalled, false, 'Cancelled Gemini request must NOT fall back to OpenRouter');
    const gHealth = getAiStatus().providers.find((p) => p.provider === 'gemini');
    assert.equal(gHealth.models[0].total_failures, 0, 'User cancellation must NOT increment failure count');
    assert.equal(gHealth.models[0].cooldown_remaining_ms, 0, 'User cancellation must NOT trigger cooldown');
    pass('Gemini cancellation aborts SDK request, skips retry/fallback, and preserves provider health');

    // 16. OpenAI-compatible (OpenRouter / Groq) cancellation via AbortSignal
    const oaiCtrl = new AbortController();
    let oaiSignalAborted = false;
    await assert.rejects(
      () => runOpenAiCompatibleConversation({
        providerConfig: {
          name: 'openrouter',
          label: 'OpenRouter',
          apiKey: 'fake-or-key',
          baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
          extraHeaders: {},
        },
        model: 'openrouter/free',
        systemInstruction: 'test',
        userMessage: 'Cancel me',
        canonicalTools: [],
        signal: oaiCtrl.signal,
        executeTool: async () => ({}),
        fetchImpl: async (_url, init) => {
          setTimeout(() => oaiCtrl.abort(), 15);
          return new Promise((_res, rej) => {
            init.signal.addEventListener('abort', () => {
              oaiSignalAborted = true;
              const e = new Error('aborted');
              e.name = 'AbortError';
              rej(e);
            });
          });
        },
      }),
      (err) => err.code === AI_ERROR_CODES.CANCELLED
    );
    assert.equal(oaiSignalAborted, true, 'OpenAI-compatible fetch signal must abort immediately');
    pass('OpenAI-compatible (OpenRouter/Groq) cancellation aborts active fetch immediately');

    // 17. Ollama cancellation via AbortSignal
    clearAiEnv();
    process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
    process.env.OLLAMA_MODEL = 'llama3.2';
    const olCtrl = new AbortController();
    let olSignalAborted = false;
    await assert.rejects(
      () => runOllamaConversation({
        model: 'llama3.2',
        systemInstruction: 'test',
        userMessage: 'Cancel local',
        canonicalTools: [],
        signal: olCtrl.signal,
        executeTool: async () => ({}),
        fetchImpl: async (_url, init) => {
          setTimeout(() => olCtrl.abort(), 15);
          return new Promise((_res, rej) => {
            init.signal.addEventListener('abort', () => {
              olSignalAborted = true;
              const e = new Error('aborted');
              e.name = 'AbortError';
              rej(e);
            });
          });
        },
      }),
      (err) => err.code === AI_ERROR_CODES.CANCELLED
    );
    assert.equal(olSignalAborted, true, 'Ollama fetch signal must abort immediately');
    pass('Ollama cancellation aborts active fetch immediately');

    // 18. Cancellation during multi-tool execution stops subsequent tools and model calls
    const toolCtrl = new AbortController();
    let toolCallsExecuted = 0;
    let modelCalls = 0;
    await assert.rejects(
      () => runGeminiConversation({
        model: 'gemini-helium',
        systemInstruction: 'test',
        userMessage: 'Run two tools',
        canonicalTools: [canonicalTools[0]],
        signal: toolCtrl.signal,
        executeTool: async () => {
          toolCallsExecuted += 1;
          toolCtrl.abort();
          return { status: 'completed', data: {} };
        },
        clientOverride: {
          interactions: {
            create: async () => {
              modelCalls += 1;
              return {
                steps: [
                  { type: 'function_call', id: 'fc_a', name: 'list_tasks', arguments: { filter: 'all' } },
                  { type: 'function_call', id: 'fc_b', name: 'list_tasks', arguments: { filter: 'today' } },
                ],
              };
            },
          },
        },
      }),
      (err) => err.code === AI_ERROR_CODES.CANCELLED
    );
    assert.equal(toolCallsExecuted, 1, 'Second tool call must NOT execute after cancellation');
    assert.equal(modelCalls, 1, 'Follow-up model call must NOT execute after cancellation');
    pass('Cancellation during tool loop stops remaining tool calls and follow-up model requests');

    // 19. Pre-aborted signal never invokes any provider or tool
    const preCtrl = new AbortController();
    preCtrl.abort();
    let preCalled = false;
    await assert.rejects(
      () => runOpenAiCompatibleConversation({
        providerConfig: { name: 'groq', label: 'Groq', apiKey: 'k', baseUrl: 'https://api.groq.com/openai/v1/chat/completions' },
        model: 'llama-3.3-70b-versatile',
        systemInstruction: 'test',
        userMessage: 'Already aborted',
        canonicalTools: [],
        signal: preCtrl.signal,
        executeTool: async () => ({}),
        fetchImpl: async () => {
          preCalled = true;
          return mockJsonResponse(200, {});
        },
      }),
      (err) => err.code === AI_ERROR_CODES.CANCELLED
    );
    assert.equal(preCalled, false, 'Pre-aborted request must never call provider fetch');
    pass('Pre-aborted signal exits immediately before invoking any provider');

    console.log(`\nALL ${passed} MOCKED MULTI-PROVIDER AI TESTS PASSED.`);
  } finally {
    restoreEnv();
    resetHealthState();
    await pool.end().catch(() => {});
  }
}

runTests().catch((err) => {
  console.error('AI PROVIDER TEST FAILED:', err);
  process.exit(1);
});
