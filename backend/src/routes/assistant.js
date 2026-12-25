import { Router } from 'express';
import { z } from 'zod';
import { pool, query, toSqlLimit } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler, conflict, notFound } from '../utils/errors.js';
import {
  AI_ERROR_CODES,
  AiServiceError,
  assertNotAborted,
  getAiStatus,
  isAbortError,
  isAiConfigured,
  probeAiProviders,
  redactSecrets,
  runAssistantConversation,
} from '../services/aiClient.js';
import {
  buildDashboardInsights,
  buildSuggestedPrompts,
  buildSystemInstruction,
  buildUserContextSnapshot,
} from '../services/aiContext.js';
import {
  executeToolCall,
  getToolCatalog,
  getToolDeclarations,
  serializeConfirmationRow,
} from '../services/aiTools.js';

const router = Router();
router.use(requireAuth);

const idSchema = z.string().regex(/^[1-9]\d{0,19}$/, 'Invalid ID');
const createConversationSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
}).strict();
const renameConversationSchema = z.object({
  title: z.string().trim().min(1).max(160),
}).strict();
const sendMessageSchema = z.object({
  message: z.string().trim().min(1).max(4000),
  client_request_id: z.string().trim().min(4).max(100).regex(/^[a-zA-Z0-9_-]+$/).optional(),
}).strict();
const cancelMessageSchema = z.object({
  client_request_id: z.string().trim().min(4).max(100).regex(/^[a-zA-Z0-9_-]+$/),
}).strict();
const applyWidgetSchema = z.object({
  widget_key: z.string().trim().min(1).max(40),
  visible: z.boolean(),
}).strict();

// Tracks in-flight AI generations per user+requestId so explicit cancel calls can abort immediately.
const activeAiRequests = new Map();

function activeRequestKey(userId, clientRequestId) {
  return `${String(userId)}:${String(clientRequestId)}`;
}

function parseJson(value, fallback = null) {
  if (value == null) return fallback;
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return fallback; }
}

function serializeConversation(row) {
  return {
    id: String(row.id),
    title: row.title,
    message_count: row.message_count != null ? Number(row.message_count) : undefined,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function serializeMessage(row) {
  return {
    id: String(row.id),
    conversation_id: String(row.conversation_id),
    role: row.role,
    content: row.content,
    tool_actions: parseJson(row.tool_actions_json, []),
    links: parseJson(row.links_json, []),
    provider: row.provider || null,
    model: row.model || null,
    latency_ms: row.latency_ms != null ? Number(row.latency_ms) : null,
    prompt_tokens: row.prompt_tokens != null ? Number(row.prompt_tokens) : null,
    completion_tokens: row.completion_tokens != null ? Number(row.completion_tokens) : null,
    client_request_id: row.client_request_id || null,
    created_at: row.created_at,
  };
}

let cachedMetaColumnsPresent = null;
async function hasProviderMetaColumns() {
  if (cachedMetaColumnsPresent === true) return true;
  try {
    const rows = await query(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ai_messages' AND COLUMN_NAME = 'provider' LIMIT 1`
    );
    cachedMetaColumnsPresent = rows.length > 0;
  } catch {
    cachedMetaColumnsPresent = false;
  }
  return cachedMetaColumnsPresent;
}

async function insertAssistantMessage({
  conversationId,
  userId,
  content,
  toolActions = [],
  links = [],
  provider = null,
  model = null,
  latencyMs = null,
  promptTokens = null,
  completionTokens = null,
}) {
  const safeLinks = dedupeLinks(links);
  const withMeta = await hasProviderMetaColumns();
  if (withMeta) {
    const [res] = await pool.execute(
      `INSERT INTO ai_messages
         (conversation_id, user_id, role, content, tool_actions_json, links_json, provider, model, latency_ms, prompt_tokens, completion_tokens)
       VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        conversationId,
        userId,
        content,
        JSON.stringify(toolActions),
        JSON.stringify(safeLinks),
        provider || null,
        model || null,
        Number.isFinite(latencyMs) ? Math.round(latencyMs) : null,
        Number.isFinite(promptTokens) ? Math.round(promptTokens) : null,
        Number.isFinite(completionTokens) ? Math.round(completionTokens) : null,
      ]
    );
    return String(res.insertId);
  }
  const [res] = await pool.execute(
    `INSERT INTO ai_messages (conversation_id, user_id, role, content, tool_actions_json, links_json)
     VALUES (?, ?, 'assistant', ?, ?, ?)`,
    [conversationId, userId, content, JSON.stringify(toolActions), JSON.stringify(safeLinks)]
  );
  return String(res.insertId);
}

function titleFromMessage(text) {
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'New conversation';
  return cleaned.length <= 64 ? cleaned : `${cleaned.slice(0, 61).trimEnd()}...`;
}

function dedupeLinks(links) {
  const seen = new Set();
  const out = [];
  for (const link of links) {
    if (!link?.to || !link?.label) continue;
    // Allow internal app routes only.
    if (typeof link.to !== 'string' || !link.to.startsWith('/')) continue;
    if (seen.has(link.to)) continue;
    seen.add(link.to);
    out.push({ label: String(link.label).slice(0, 80), to: link.to });
  }
  return out;
}

async function loadOwnedConversation(userId, conversationId) {
  const [row] = await query(
    'SELECT id, title, created_at, updated_at FROM ai_conversations WHERE id = ? AND user_id = ? LIMIT 1',
    [conversationId, userId]
  );
  if (!row) throw notFound('Conversation not found');
  return row;
}

async function expireStaleConfirmations(userId) {
  await pool.execute(
    `UPDATE ai_pending_confirmations
     SET status = 'expired', resolved_at = UTC_TIMESTAMP()
     WHERE user_id = ? AND status = 'pending' AND expires_at <= UTC_TIMESTAMP()`,
    [userId]
  ).catch(() => {});
}

// Auth-gated status: honestly reports multi-provider health & free-only policy without exposing secrets.
router.get(
  '/status',
  asyncHandler(async (_req, res) => {
    res.json({
      ...getAiStatus(),
      tools_count: getToolCatalog().length,
    });
  })
);

router.post(
  '/status/check',
  asyncHandler(async (_req, res) => {
    const status = await probeAiProviders({ resetCooldowns: true });
    res.json({
      ...status,
      tools_count: getToolCatalog().length,
      checked_at: new Date().toISOString(),
    });
  })
);

router.get(
  '/tools',
  asyncHandler(async (_req, res) => {
    res.json({ tools: getToolCatalog() });
  })
);

router.get(
  '/suggestions',
  asyncHandler(async (req, res) => {
    const snapshot = await buildUserContextSnapshot(req.user);
    res.json({
      suggestions: buildSuggestedPrompts(snapshot),
      generated_at: new Date().toISOString(),
    });
  })
);

router.get(
  '/insights',
  asyncHandler(async (req, res) => {
    const snapshot = await buildUserContextSnapshot(req.user);
    res.json(buildDashboardInsights(snapshot));
  })
);

router.post(
  '/insights/apply-widget',
  validate(applyWidgetSchema),
  asyncHandler(async (req, res) => {
    const outcome = await executeToolCall({
      toolName: 'update_dashboard_widgets',
      rawArgs: { updates: [{ widget_key: req.body.widget_key, visible: req.body.visible }] },
      user: req.user,
      conversationId: null,
    });
    if (outcome.status === 'error') {
      throw conflict(outcome.error);
    }
    res.json({
      applied: true,
      result: outcome.data,
      mutated_paths: outcome.mutatedPaths,
    });
  })
);

router.get(
  '/conversations',
  asyncHandler(async (req, res) => {
    const rows = await query(
      `SELECT c.id, c.title, c.created_at, c.updated_at,
              (SELECT COUNT(*) FROM ai_messages m WHERE m.conversation_id = c.id AND m.user_id = c.user_id) AS message_count
       FROM ai_conversations c
       WHERE c.user_id = ?
       ORDER BY c.updated_at DESC, c.id DESC
       LIMIT ${toSqlLimit(40)}`,
      [req.user.id]
    );
    res.json({ conversations: rows.map(serializeConversation) });
  })
);

router.post(
  '/conversations',
  validate(createConversationSchema),
  asyncHandler(async (req, res) => {
    const title = req.body.title || 'New conversation';
    const [result] = await pool.execute(
      'INSERT INTO ai_conversations (user_id, title) VALUES (?, ?)',
      [req.user.id, title]
    );
    const created = await loadOwnedConversation(req.user.id, String(result.insertId));
    res.status(201).json({ conversation: serializeConversation({ ...created, message_count: 0 }) });
  })
);

router.get(
  '/conversations/:id',
  asyncHandler(async (req, res) => {
    const conversationId = idSchema.parse(req.params.id);
    const conversation = await loadOwnedConversation(req.user.id, conversationId);
    await expireStaleConfirmations(req.user.id);
    const withMeta = await hasProviderMetaColumns();
    const selectCols = withMeta
      ? 'id, conversation_id, role, content, tool_actions_json, links_json, provider, model, latency_ms, prompt_tokens, completion_tokens, client_request_id, created_at'
      : 'id, conversation_id, role, content, tool_actions_json, links_json, client_request_id, created_at';
    const [messages, confirmations] = await Promise.all([
      query(
        `SELECT ${selectCols}
         FROM ai_messages
         WHERE conversation_id = ? AND user_id = ?
         ORDER BY created_at ASC, id ASC
         LIMIT ${toSqlLimit(200)}`,
        [conversationId, req.user.id]
      ),
      query(
        `SELECT * FROM ai_pending_confirmations
         WHERE conversation_id = ? AND user_id = ?
         ORDER BY created_at DESC, id DESC
         LIMIT ${toSqlLimit(30)}`,
        [conversationId, req.user.id]
      ),
    ]);
    res.json({
      conversation: serializeConversation(conversation),
      messages: messages.map(serializeMessage),
      confirmations: confirmations.map(serializeConfirmationRow),
    });
  })
);

router.patch(
  '/conversations/:id',
  validate(renameConversationSchema),
  asyncHandler(async (req, res) => {
    const conversationId = idSchema.parse(req.params.id);
    await loadOwnedConversation(req.user.id, conversationId);
    await pool.execute(
      'UPDATE ai_conversations SET title = ? WHERE id = ? AND user_id = ?',
      [req.body.title, conversationId, req.user.id]
    );
    const updated = await loadOwnedConversation(req.user.id, conversationId);
    res.json({ conversation: serializeConversation(updated) });
  })
);

router.delete(
  '/conversations/:id',
  asyncHandler(async (req, res) => {
    const conversationId = idSchema.parse(req.params.id);
    const [result] = await pool.execute(
      'DELETE FROM ai_conversations WHERE id = ? AND user_id = ?',
      [conversationId, req.user.id]
    );
    if (!result.affectedRows) throw notFound('Conversation not found');
    res.status(204).end();
  })
);

router.post(
  '/conversations/:id/cancel',
  validate(cancelMessageSchema),
  asyncHandler(async (req, res) => {
    const conversationId = idSchema.parse(req.params.id);
    await loadOwnedConversation(req.user.id, conversationId);
    const key = activeRequestKey(req.user.id, req.body.client_request_id);
    const entry = activeAiRequests.get(key);
    if (!entry || entry.conversationId !== conversationId) {
      return res.json({ cancelled: false, reason: 'not_active' });
    }
    if (!entry.controller.signal.aborted) {
      entry.controller.abort();
    }
    return res.json({ cancelled: true });
  })
);

router.post(
  '/conversations/:id/messages',
  validate(sendMessageSchema),
  asyncHandler(async (req, res) => {
    const conversationId = idSchema.parse(req.params.id);
    const conversation = await loadOwnedConversation(req.user.id, conversationId);
    const { message, client_request_id: clientRequestId } = req.body;

    // Idempotency: if this exact client_request_id was already processed for this user, return the saved result.
    if (clientRequestId) {
      const [existingUserMsg] = await query(
        `SELECT * FROM ai_messages WHERE user_id = ? AND client_request_id = ? LIMIT 1`,
        [req.user.id, clientRequestId]
      );
      if (existingUserMsg) {
        const [followUp] = await query(
          `SELECT * FROM ai_messages
           WHERE user_id = ? AND conversation_id = ? AND id > ? AND role = 'assistant'
           ORDER BY id ASC LIMIT 1`,
          [req.user.id, existingUserMsg.conversation_id, existingUserMsg.id]
        );
        return res.json({
          deduplicated: true,
          conversation: serializeConversation(conversation),
          user_message: serializeMessage(existingUserMsg),
          assistant_message: followUp ? serializeMessage(followUp) : null,
          tool_actions: followUp ? parseJson(followUp.tool_actions_json, []) : [],
          pending_confirmations: [],
          links: followUp ? parseJson(followUp.links_json, []) : [],
          mutated_paths: [],
        });
      }
    }

    if (!isAiConfigured()) {
      const currentStatus = getAiStatus();
      return res.status(503).json({
        error: {
          code: currentStatus.blocked_models?.length ? AI_ERROR_CODES.FREE_ONLY_BLOCKED : AI_ERROR_CODES.NOT_CONFIGURED,
          message: currentStatus.setup_message || 'No free AI provider is configured on the server. No message was processed or faked.',
          retryable: false,
        },
        provider_status: currentStatus,
      });
    }

    // Load recent conversation history strictly for this user + conversation.
    const historyRows = await query(
      `SELECT role, content FROM ai_messages
       WHERE conversation_id = ? AND user_id = ? AND role IN ('user', 'assistant')
       ORDER BY id DESC LIMIT ${toSqlLimit(18)}`,
      [conversationId, req.user.id]
    );
    const historyMessages = historyRows.reverse();

    const [insertUser] = await pool.execute(
      `INSERT INTO ai_messages (conversation_id, user_id, role, content, client_request_id)
       VALUES (?, ?, 'user', ?, ?)`,
      [conversationId, req.user.id, message, clientRequestId ?? null]
    );
    const userMessageId = String(insertUser.insertId);
    const [userMessageRow] = await query(
      'SELECT * FROM ai_messages WHERE id = ? AND user_id = ? LIMIT 1',
      [userMessageId, req.user.id]
    );

    // Auto-title conversation from its first user message.
    if (conversation.title === 'New conversation' && historyMessages.length === 0) {
      await pool.execute(
        'UPDATE ai_conversations SET title = ?, updated_at = UTC_TIMESTAMP() WHERE id = ? AND user_id = ?',
        [titleFromMessage(message), conversationId, req.user.id]
      );
    }

    const requestController = new AbortController();
    const requestKey = clientRequestId ? activeRequestKey(req.user.id, clientRequestId) : null;
    if (requestKey) {
      activeAiRequests.set(requestKey, { controller: requestController, conversationId });
    }
    const onClientClose = () => {
      if (!res.writableEnded && !requestController.signal.aborted) {
        requestController.abort();
      }
    };
    res.on('close', onClientClose);

    const toolActions = [];
    const pendingConfirmations = [];
    const collectedLinks = [];
    const mutatedPathsSet = new Set();

    let aiMeta = null;
    let assistantReplyText = '';
    try {
      const snapshot = await buildUserContextSnapshot(req.user);
      assertNotAborted(requestController.signal);
      const systemInstruction = buildSystemInstruction(snapshot);
      const toolDeclarations = getToolDeclarations();

      const aiResult = await runAssistantConversation({
        systemInstruction,
        historyMessages,
        userMessage: message,
        toolDeclarations,
        signal: requestController.signal,
        executeTool: async (toolName, args) => {
          assertNotAborted(requestController.signal);
          const outcome = await executeToolCall({
            toolName,
            rawArgs: args,
            user: req.user,
            conversationId,
          });
          toolActions.push({
            tool_name: outcome.tool_name,
            status: outcome.status,
            error: outcome.error || null,
            confirmation_id: outcome.confirmation?.id || null,
          });
          if (outcome.confirmation) {
            pendingConfirmations.push(outcome.confirmation);
          }
          if (Array.isArray(outcome.links)) {
            collectedLinks.push(...outcome.links);
          }
          if (Array.isArray(outcome.mutatedPaths)) {
            for (const p of outcome.mutatedPaths) mutatedPathsSet.add(p);
          }
          return {
            status: outcome.status,
            data: outcome.data ?? null,
            error: outcome.error ?? null,
          };
        },
      });
      assertNotAborted(requestController.signal);
      assistantReplyText = aiResult.text;
      aiMeta = aiResult;
    } catch (err) {
      const cancelled = requestController.signal.aborted || isAbortError(err);
      const links = dedupeLinks(collectedLinks);

      if (cancelled) {
        let assistantMsgRow = null;
        if (toolActions.length > 0) {
          const msgId = await insertAssistantMessage({
            conversationId,
            userId: req.user.id,
            content: 'Generation was cancelled. The actions listed below had already run before cancellation.',
            toolActions,
            links,
          });
          await pool.execute(
            'UPDATE ai_conversations SET updated_at = UTC_TIMESTAMP() WHERE id = ? AND user_id = ?',
            [conversationId, req.user.id]
          ).catch(() => {});
          const [loaded] = await query('SELECT * FROM ai_messages WHERE id = ? AND user_id = ? LIMIT 1', [msgId, req.user.id]);
          assistantMsgRow = loaded ? serializeMessage(loaded) : null;
        } else {
          await pool.execute(
            'DELETE FROM ai_messages WHERE id = ? AND user_id = ?',
            [userMessageId, req.user.id]
          ).catch(() => {});
        }
        if (res.writableEnded || res.destroyed) return;
        return res.status(499).json({
          cancelled: true,
          error: {
            code: AI_ERROR_CODES.CANCELLED,
            message: 'AI request was cancelled.',
            retryable: false,
          },
          assistant_message: assistantMsgRow,
          tool_actions: toolActions,
          pending_confirmations: pendingConfirmations,
          mutated_paths: [...mutatedPathsSet],
        });
      }

      const isAiErr = err instanceof AiServiceError;
      const status = isAiErr ? err.status : 502;
      const code = isAiErr ? err.code : AI_ERROR_CODES.UPSTREAM_ERROR;
      const errMessage = redactSecrets(err?.message || 'Havico AI encountered an error processing your request.');
      const currentStatus = getAiStatus();
      // Keep an honest assistant note if any tools already executed so completed actions are never lost;
      // otherwise remove the orphaned user row so retries keep conversation history clean.
      let assistantMsgRow = null;
      if (toolActions.length > 0) {
        const msgId = await insertAssistantMessage({
          conversationId,
          userId: req.user.id,
          content: `I ran into an issue before finishing: ${errMessage}`,
          toolActions,
          links,
          provider: err?.provider || null,
          model: err?.model || null,
        });
        await pool.execute(
          'UPDATE ai_conversations SET updated_at = UTC_TIMESTAMP() WHERE id = ? AND user_id = ?',
          [conversationId, req.user.id]
        );
        const [loaded] = await query('SELECT * FROM ai_messages WHERE id = ? AND user_id = ? LIMIT 1', [msgId, req.user.id]);
        assistantMsgRow = loaded ? serializeMessage(loaded) : null;
      } else {
        await pool.execute(
          'DELETE FROM ai_messages WHERE id = ? AND user_id = ?',
          [userMessageId, req.user.id]
        ).catch(() => {});
      }
      if (res.writableEnded || res.destroyed) return;
      return res.status(status).json({
        error: {
          code,
          message: errMessage,
          retryable: Boolean(isAiErr ? err.retryable : false),
          provider: err?.provider || null,
          model: err?.model || null,
        },
        assistant_message: assistantMsgRow,
        tool_actions: toolActions,
        pending_confirmations: pendingConfirmations,
        mutated_paths: [...mutatedPathsSet],
        attempted_providers: Array.isArray(err?.attempted) ? err.attempted : [],
        provider_status: currentStatus,
      });
    } finally {
      res.off('close', onClientClose);
      if (requestKey && activeAiRequests.get(requestKey)?.controller === requestController) {
        activeAiRequests.delete(requestKey);
      }
    }

    if (requestController.signal.aborted || res.writableEnded || res.destroyed) {
      if (toolActions.length === 0) {
        await pool.execute(
          'DELETE FROM ai_messages WHERE id = ? AND user_id = ?',
          [userMessageId, req.user.id]
        ).catch(() => {});
      }
      return;
    }

    const links = dedupeLinks(collectedLinks);
    const assistantMsgId = await insertAssistantMessage({
      conversationId,
      userId: req.user.id,
      content: assistantReplyText,
      toolActions,
      links,
      provider: aiMeta?.provider || null,
      model: aiMeta?.model || null,
      latencyMs: aiMeta?.latencyMs ?? null,
      promptTokens: aiMeta?.tokenUsage?.prompt_tokens ?? null,
      completionTokens: aiMeta?.tokenUsage?.completion_tokens ?? null,
    });
    await pool.execute(
      'UPDATE ai_conversations SET updated_at = UTC_TIMESTAMP() WHERE id = ? AND user_id = ?',
      [conversationId, req.user.id]
    );
    const [assistantMessageRow] = await query(
      'SELECT * FROM ai_messages WHERE id = ? AND user_id = ? LIMIT 1',
      [assistantMsgId, req.user.id]
    );
    const updatedConv = await loadOwnedConversation(req.user.id, conversationId);

    if (res.writableEnded || res.destroyed) return;
    res.json({
      conversation: serializeConversation(updatedConv),
      user_message: serializeMessage(userMessageRow),
      assistant_message: serializeMessage(assistantMessageRow),
      tool_actions: toolActions,
      pending_confirmations: pendingConfirmations,
      links,
      mutated_paths: [...mutatedPathsSet],
      provider: aiMeta?.provider || null,
      model: aiMeta?.model || null,
      latency_ms: aiMeta?.latencyMs ?? null,
      token_usage: aiMeta?.tokenUsage || null,
      fallback_used: Boolean(aiMeta?.fallbackUsed),
      attempted_providers: aiMeta?.attempted || [],
      provider_status: aiMeta?.status || getAiStatus(),
    });
  })
);

router.post(
  '/confirmations/:id/confirm',
  asyncHandler(async (req, res) => {
    const confirmationId = idSchema.parse(req.params.id);
    await expireStaleConfirmations(req.user.id);

    // Atomic claim prevents duplicate execution if the user double-clicks or retries.
    const [claim] = await pool.execute(
      `UPDATE ai_pending_confirmations
       SET status = 'confirmed', resolved_at = UTC_TIMESTAMP()
       WHERE id = ? AND user_id = ? AND status = 'pending' AND expires_at > UTC_TIMESTAMP()`,
      [confirmationId, req.user.id]
    );

    const [row] = await query(
      'SELECT * FROM ai_pending_confirmations WHERE id = ? AND user_id = ? LIMIT 1',
      [confirmationId, req.user.id]
    );
    if (!row) throw notFound('Confirmation request not found');

    if (!claim.affectedRows) {
      if (row.status === 'confirmed') {
        return res.json({
          deduplicated: true,
          confirmation: serializeConfirmationRow(row),
          result: parseJson(row.result_json, {}),
          mutated_paths: [],
        });
      }
      throw conflict(`This action can no longer be confirmed (status: ${row.status}).`);
    }

    const storedArgs = parseJson(row.args_json, {});
    const outcome = await executeToolCall({
      toolName: row.tool_name,
      rawArgs: storedArgs,
      user: req.user,
      conversationId: String(row.conversation_id),
      skipConfirmation: true,
    });

    const finalStatus = outcome.status === 'completed' ? 'confirmed' : 'failed';
    await pool.execute(
      'UPDATE ai_pending_confirmations SET status = ?, result_json = ?, resolved_at = UTC_TIMESTAMP() WHERE id = ? AND user_id = ?',
      [finalStatus, JSON.stringify(outcome), confirmationId, req.user.id]
    );

    const links = dedupeLinks(outcome.links || []);
    const noteText = outcome.status === 'completed'
      ? `Confirmed and completed: ${row.summary}.`
      : `Could not complete "${row.summary}": ${outcome.error || 'Unknown server error.'}`;

    const [insertMsg] = await pool.execute(
      `INSERT INTO ai_messages (conversation_id, user_id, role, content, tool_actions_json, links_json)
       VALUES (?, ?, 'assistant', ?, ?, ?)`,
      [
        row.conversation_id,
        req.user.id,
        noteText,
        JSON.stringify([{ tool_name: row.tool_name, status: outcome.status, error: outcome.error || null, confirmation_id: confirmationId }]),
        JSON.stringify(links),
      ]
    );
    await pool.execute(
      'UPDATE ai_conversations SET updated_at = UTC_TIMESTAMP() WHERE id = ? AND user_id = ?',
      [row.conversation_id, req.user.id]
    );
    const [updatedRow] = await query('SELECT * FROM ai_pending_confirmations WHERE id = ? AND user_id = ? LIMIT 1', [confirmationId, req.user.id]);
    const [assistantMsg] = await query('SELECT * FROM ai_messages WHERE id = ? AND user_id = ? LIMIT 1', [String(insertMsg.insertId), req.user.id]);

    res.json({
      confirmation: serializeConfirmationRow(updatedRow),
      result: outcome,
      assistant_message: serializeMessage(assistantMsg),
      links,
      mutated_paths: outcome.mutatedPaths || [],
    });
  })
);

router.post(
  '/confirmations/:id/cancel',
  asyncHandler(async (req, res) => {
    const confirmationId = idSchema.parse(req.params.id);
    const [claim] = await pool.execute(
      `UPDATE ai_pending_confirmations
       SET status = 'cancelled', resolved_at = UTC_TIMESTAMP()
       WHERE id = ? AND user_id = ? AND status = 'pending'`,
      [confirmationId, req.user.id]
    );
    const [row] = await query('SELECT * FROM ai_pending_confirmations WHERE id = ? AND user_id = ? LIMIT 1', [confirmationId, req.user.id]);
    if (!row) throw notFound('Confirmation request not found');

    let assistantMsg = null;
    if (claim.affectedRows) {
      const [insertMsg] = await pool.execute(
        `INSERT INTO ai_messages (conversation_id, user_id, role, content, tool_actions_json, links_json)
         VALUES (?, ?, 'assistant', ?, ?, '[]')`,
        [
          row.conversation_id,
          req.user.id,
          `Cancelled as requested. No changes were made for: ${row.summary}.`,
          JSON.stringify([{ tool_name: row.tool_name, status: 'cancelled', confirmation_id: confirmationId }]),
        ]
      );
      const [loaded] = await query('SELECT * FROM ai_messages WHERE id = ? AND user_id = ? LIMIT 1', [String(insertMsg.insertId), req.user.id]);
      assistantMsg = loaded ? serializeMessage(loaded) : null;
    }

    res.json({
      confirmation: serializeConfirmationRow(row),
      assistant_message: assistantMsg,
    });
  })
);

export default router;
