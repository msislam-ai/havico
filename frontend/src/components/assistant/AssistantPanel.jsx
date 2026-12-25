import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  History,
  LayoutGrid,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  XCircle,
} from 'lucide-react';
import { api, notifyDataChanged } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import {
  SafeFormattedText,
  formatLatency,
  formatToolLabel,
  makeRequestId,
  providerStatusLabel,
  riskLabel,
  statusBadgeTone,
} from './assistantUtils';
import './Assistant.css';

export default function AssistantPanel() {
  const toast = useToast();
  const [status, setStatus] = useState(null);
  const [conversations, setConversations] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [confirmations, setConfirmations] = useState([]);
  const [suggestions, setSuggestions] = useState([]);
  const [insights, setInsights] = useState(null);
  const [tab, setTab] = useState('chat');
  const [input, setInput] = useState('');
  const [loadingBoot, setLoadingBoot] = useState(true);
  const [loadingThread, setLoadingThread] = useState(false);
  const [loadingInsights, setLoadingInsights] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [sending, setSending] = useState(false);
  const [requestPhase, setRequestPhase] = useState('idle'); // idle | thinking | generating | completed | cancelled | error
  const [sendingPhase, setSendingPhase] = useState('thinking');
  const [resolvingId, setResolvingId] = useState(null);
  const [applyingWidget, setApplyingWidget] = useState(null);
  const [errorBanner, setErrorBanner] = useState(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const endRef = useRef(null);
  const inputRef = useRef(null);
  const abortControllerRef = useRef(null);
  const activeRequestIdRef = useRef(null);
  const activeConversationIdRef = useRef(null);
  const activePromptRef = useRef('');
  const activePromptWasTypedRef = useRef(false);
  const cancelledRequestIdsRef = useRef(new Set());
  const phaseTimerRef = useRef(null);

  const scrollToBottom = useCallback(() => {
    window.requestAnimationFrame(() => {
      endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    });
  }, []);

  const loadConversation = useCallback(async (id) => {
    if (!id) {
      setMessages([]);
      setConfirmations([]);
      return;
    }
    setLoadingThread(true);
    setErrorBanner(null);
    try {
      const data = await api.get(`/assistant/conversations/${id}`);
      setMessages(data.messages || []);
      setConfirmations(data.confirmations || []);
      scrollToBottom();
    } catch (err) {
      setErrorBanner(err.message);
    } finally {
      setLoadingThread(false);
    }
  }, [scrollToBottom]);

  const loadInsights = useCallback(async () => {
    setLoadingInsights(true);
    try {
      const data = await api.get('/assistant/insights');
      setInsights(data);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoadingInsights(false);
    }
  }, [toast]);

  const checkProviders = useCallback(async () => {
    setCheckingStatus(true);
    try {
      const data = await api.post('/assistant/status/check', {});
      setStatus(data);
      if (data.configured && data.overall_state === 'ready') {
        toast.success(`${data.overall_label}: ${data.provider} (${data.model})`);
      } else {
        toast.info(data.overall_label || 'Provider status refreshed.');
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setCheckingStatus(false);
    }
  }, [toast]);

  const refreshBoot = useCallback(async () => {
    setLoadingBoot(true);
    setErrorBanner(null);
    try {
      const [statusData, convData, suggData] = await Promise.all([
        api.get('/assistant/status'),
        api.get('/assistant/conversations'),
        api.get('/assistant/suggestions'),
      ]);
      setStatus(statusData);
      const list = convData.conversations || [];
      setConversations(list);
      setSuggestions(suggData.suggestions || []);
      if (list.length > 0) {
        setActiveId(list[0].id);
        await loadConversation(list[0].id);
      }
    } catch (err) {
      setErrorBanner(err.message);
    } finally {
      setLoadingBoot(false);
    }
  }, [loadConversation]);

  const clearPhaseTimer = useCallback(() => {
    if (phaseTimerRef.current) {
      window.clearTimeout(phaseTimerRef.current);
      phaseTimerRef.current = null;
    }
  }, []);

  const cancelGeneration = useCallback(({ restorePrompt = true, showNotice = true } = {}) => {
    const controller = abortControllerRef.current;
    const reqId = activeRequestIdRef.current;
    const convId = activeConversationIdRef.current;
    const promptText = activePromptRef.current;
    const wasTyped = activePromptWasTypedRef.current;

    if (!controller && !reqId) return;

    clearPhaseTimer();
    if (reqId) {
      cancelledRequestIdsRef.current.add(reqId);
    }
    abortControllerRef.current = null;
    activeRequestIdRef.current = null;
    activeConversationIdRef.current = null;
    activePromptRef.current = '';
    activePromptWasTypedRef.current = false;

    if (controller && !controller.signal.aborted) {
      controller.abort();
    }

    setSending(false);
    setSendingPhase('thinking');
    setRequestPhase(showNotice ? 'cancelled' : 'idle');
    setErrorBanner(null);
    setLastFailedPrompt(null);
    setMessages((prev) => prev.filter((m) => !String(m.id).startsWith('temp-')));

    if (restorePrompt && wasTyped && promptText) {
      setInput((prev) => (prev.trim() ? prev : promptText));
    }

    if (convId && reqId) {
      api.post(`/assistant/conversations/${convId}/cancel`, { client_request_id: reqId }).catch(() => {});
    }
    if (restorePrompt) {
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [clearPhaseTimer]);

  useEffect(() => {
    refreshBoot();
  }, [refreshBoot]);

  useEffect(() => {
    return () => {
      clearPhaseTimer();
      const controller = abortControllerRef.current;
      const reqId = activeRequestIdRef.current;
      const convId = activeConversationIdRef.current;
      if (reqId) cancelledRequestIdsRef.current.add(reqId);
      if (controller && !controller.signal.aborted) controller.abort();
      if (convId && reqId) {
        api.post(`/assistant/conversations/${convId}/cancel`, { client_request_id: reqId }).catch(() => {});
      }
      abortControllerRef.current = null;
      activeRequestIdRef.current = null;
      activeConversationIdRef.current = null;
    };
  }, [clearPhaseTimer]);

  useEffect(() => {
    if (tab === 'insights' && !insights && !loadingInsights) {
      loadInsights();
    }
  }, [tab, insights, loadingInsights, loadInsights]);

  const selectConversation = async (id) => {
    if (sending) {
      cancelGeneration({ restorePrompt: false, showNotice: false });
    }
    setTab('chat');
    setHistoryOpen(false);
    setActiveId(id);
    await loadConversation(id);
  };

  const createConversation = async () => {
    if (sending) {
      cancelGeneration({ restorePrompt: false, showNotice: false });
    }
    setTab('chat');
    setHistoryOpen(false);
    setErrorBanner(null);
    try {
      const { conversation } = await api.post('/assistant/conversations', {});
      setConversations((prev) => [conversation, ...prev]);
      setActiveId(conversation.id);
      setMessages([]);
      setConfirmations([]);
      setRequestPhase('idle');
      return conversation.id;
    } catch (err) {
      toast.error(err.message);
      return null;
    }
  };

  const deleteConversation = async (event, id) => {
    event.stopPropagation();
    if (activeConversationIdRef.current === id) {
      cancelGeneration({ restorePrompt: false, showNotice: false });
    }
    try {
      await api.delete(`/assistant/conversations/${id}`);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeId === id) {
        setActiveId(null);
        setMessages([]);
        setConfirmations([]);
        setRequestPhase('idle');
      }
    } catch (err) {
      toast.error(err.message);
    }
  };

  const sendMessage = async (textOverride) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending || abortControllerRef.current) return;
    if (status && !status.configured) {
      setErrorBanner(status.setup_message || 'No free AI provider is configured on the server.');
      return;
    }

    const reqId = makeRequestId();
    const controller = new AbortController();
    const tempId = `temp-${reqId}`;
    abortControllerRef.current = controller;
    activeRequestIdRef.current = reqId;
    activeConversationIdRef.current = activeId;
    activePromptRef.current = text;
    activePromptWasTypedRef.current = textOverride === undefined;

    setSending(true);
    setSendingPhase('thinking');
    setRequestPhase('thinking');
    setErrorBanner(null);
    setLastFailedPrompt(null);

    clearPhaseTimer();
    phaseTimerRef.current = window.setTimeout(() => {
      if (activeRequestIdRef.current === reqId && !controller.signal.aborted) {
        setRequestPhase('generating');
      }
    }, 1400);

    const isStaleOrCancelled = () =>
      controller.signal.aborted ||
      cancelledRequestIdsRef.current.has(reqId) ||
      activeRequestIdRef.current !== reqId;

    let conversationId = activeId;
    try {
      if (!conversationId) {
        const created = await api.post('/assistant/conversations', {}, { signal: controller.signal });
        if (isStaleOrCancelled()) return;
        conversationId = created.conversation?.id;
        if (!conversationId) return;
        setConversations((prev) => [created.conversation, ...prev]);
        setActiveId(conversationId);
        activeConversationIdRef.current = conversationId;
      }
      if (isStaleOrCancelled()) return;

      if (textOverride === undefined) setInput('');
      setMessages((prev) => [...prev, { id: tempId, role: 'user', content: text, tool_actions: [], links: [] }]);
      scrollToBottom();

      const data = await api.post(
        `/assistant/conversations/${conversationId}/messages`,
        {
          message: text,
          client_request_id: reqId,
        },
        { signal: controller.signal }
      );

      if (isStaleOrCancelled()) return;

      if (data.provider_status) {
        setStatus(data.provider_status);
      }
      if (data.fallback_used) {
        setSendingPhase('switching');
        toast.info(`Switched to backup free provider (${data.provider}: ${data.model}).`);
      }

      setMessages((prev) => {
        const withoutTemp = prev.filter((m) => m.id !== tempId);
        const additions = [];
        if (data.user_message) additions.push(data.user_message);
        if (data.assistant_message) {
          additions.push({
            ...data.assistant_message,
            fallback_used: Boolean(data.fallback_used),
          });
        }
        return [...withoutTemp, ...additions];
      });
      if (data.pending_confirmations?.length) {
        setConfirmations((prev) => [...data.pending_confirmations, ...prev]);
      }
      if (data.conversation) {
        setConversations((prev) => {
          const rest = prev.filter((c) => c.id !== data.conversation.id);
          return [data.conversation, ...rest];
        });
      }
      if (data.mutated_paths?.length) {
        notifyDataChanged(data.mutated_paths);
        setInsights(null);
      }
      setRequestPhase('completed');
      scrollToBottom();
    } catch (err) {
      if (isStaleOrCancelled() || err?.aborted || err?.code === 'ABORTED' || err?.code === 'AI_CANCELLED') {
        return;
      }
      const payload = err?.details || err?.body || null;
      if (payload?.provider_status) {
        setStatus(payload.provider_status);
      }
      if (payload?.assistant_message) {
        setMessages((prev) => [
          ...prev.filter((m) => m.id !== tempId),
          payload.assistant_message,
        ]);
      } else {
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
      }
      if (payload?.pending_confirmations?.length) {
        setConfirmations((prev) => [...payload.pending_confirmations, ...prev]);
      }
      if (payload?.mutated_paths?.length) {
        notifyDataChanged(payload.mutated_paths);
        setInsights(null);
      }
      setRequestPhase('error');
      setErrorBanner(err.message);
      setLastFailedPrompt(text);
      if (textOverride === undefined) setInput(text);
    } finally {
      clearPhaseTimer();
      if (activeRequestIdRef.current === reqId) {
        abortControllerRef.current = null;
        activeRequestIdRef.current = null;
        activeConversationIdRef.current = null;
        activePromptRef.current = '';
        activePromptWasTypedRef.current = false;
        setSending(false);
        setSendingPhase('thinking');
      }
    }
  };

  const resolveConfirmation = async (confirmationId, action) => {
    setResolvingId(confirmationId);
    setErrorBanner(null);
    try {
      const data = await api.post(`/assistant/confirmations/${confirmationId}/${action}`, {});
      if (data.confirmation) {
        setConfirmations((prev) => prev.map((c) => (c.id === confirmationId ? data.confirmation : c)));
      }
      if (data.assistant_message) {
        setMessages((prev) => [...prev, data.assistant_message]);
      }
      if (data.mutated_paths?.length) {
        notifyDataChanged(data.mutated_paths);
        setInsights(null);
      }
      if (action === 'confirm' && data.result?.status === 'error') {
        toast.error(data.result.error || 'Could not complete action.');
      } else if (action === 'confirm') {
        toast.success('Action confirmed and completed.');
      }
      scrollToBottom();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setResolvingId(null);
    }
  };

  const applyRecommendedWidget = async (rec) => {
    setApplyingWidget(rec.widget_key);
    try {
      const data = await api.post('/assistant/insights/apply-widget', {
        widget_key: rec.widget_key,
        visible: rec.action === 'show',
      });
      if (data.mutated_paths?.length) notifyDataChanged(data.mutated_paths);
      toast.success(`${rec.label} ${rec.action === 'show' ? 'added to' : 'hidden from'} your dashboard.`);
      await loadInsights();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setApplyingWidget(null);
    }
  };

  const handleKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  };

  const activeConversation = conversations.find((c) => c.id === activeId);
  const pendingConfirmations = confirmations.filter((c) => c.status === 'pending');

  return (
    <div className="hv-ai-page">
      <div className="hv-ai-shell">
        <aside className={`hv-ai-sidebar ${historyOpen ? 'is-open' : ''}`} aria-label="Conversation history">
          <div className="hv-ai-sidebar__head">
            <span className="hv-ai-sidebar__title">
              <Sparkles size={16} aria-hidden />
              Havico AI
            </span>
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={createConversation}
              title="New conversation"
              aria-label="New conversation"
            >
              <MessageSquarePlus size={16} aria-hidden />
            </Button>
          </div>

          <div className="hv-ai-sidebar__list">
            {loadingBoot ? (
              <div className="hv-muted" style={{ padding: '12px', fontSize: '0.84rem' }}>Loading history…</div>
            ) : conversations.length === 0 ? (
              <div className="hv-muted" style={{ padding: '12px', fontSize: '0.84rem' }}>
                No conversations yet. Start a chat to manage tasks, habits, and plans naturally.
              </div>
            ) : (
              conversations.map((conv) => (
                <div
                  key={conv.id}
                  role="button"
                  tabIndex={0}
                  className={`hv-ai-conv-item ${activeId === conv.id ? 'is-active' : ''}`}
                  onClick={() => selectConversation(conv.id)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') selectConversation(conv.id); }}
                >
                  <span className="hv-ai-conv-item__title">{conv.title}</span>
                  <button
                    type="button"
                    className="hv-ai-conv-item__del"
                    aria-label={`Delete conversation ${conv.title}`}
                    onClick={(e) => deleteConversation(e, conv.id)}
                  >
                    <Trash2 size={13} aria-hidden />
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="hv-ai-sidebar__foot">
            <Button variant="secondary" size="sm" block icon={MessageSquarePlus} onClick={createConversation}>
              New chat
            </Button>
          </div>
        </aside>

        <section className="hv-ai-main">
          <header className="hv-ai-header">
            <div className="hv-ai-header__title">
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                className="hv-ai-mobile-toggle"
                onClick={() => setHistoryOpen((v) => !v)}
                aria-label="Toggle conversation history"
              >
                <History size={16} aria-hidden />
              </Button>
              <span className="hv-ai-header__name">
                {tab === 'insights' ? 'Dashboard Insights' : (activeConversation?.title || 'Havico AI')}
              </span>
              {status && (
                <button
                  type="button"
                  className="hv-ai-status-btn"
                  onClick={() => setStatusOpen((v) => !v)}
                  aria-expanded={statusOpen}
                  title="View AI provider health and fallback status"
                >
                  <span className={`hv-ai-status-dot is-${sending && sendingPhase === 'switching' ? 'switching' : status.overall_state}`} />
                  <span>{sending && sendingPhase === 'switching' ? 'Switching AI Provider' : (status.overall_label || (status.configured ? 'AI Ready' : 'Setup Needed'))}</span>
                </button>
              )}
            </div>

            <div className="hv-ai-tabs" role="tablist" aria-label="Havico AI views">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'chat'}
                className={`hv-ai-tab ${tab === 'chat' ? 'is-active' : ''}`}
                onClick={() => setTab('chat')}
              >
                <Sparkles size={14} aria-hidden />
                Assistant
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'insights'}
                className={`hv-ai-tab ${tab === 'insights' ? 'is-active' : ''}`}
                onClick={() => setTab('insights')}
              >
                <LayoutGrid size={14} aria-hidden />
                Insights
              </button>
            </div>
          </header>

          {statusOpen && status && (
            <div className="hv-ai-status-drawer" aria-label="AI provider health">
              <div className="hv-ai-status-drawer__head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <strong>{status.overall_label || 'Provider Status'}</strong>
                  {status.free_only && <Badge tone="success">Free-only mode</Badge>}
                  {status.fallback_enabled && <Badge tone="primary">Auto fallback</Badge>}
                  {status.provider && (
                    <span className="hv-muted" style={{ fontSize: '0.8rem' }}>
                      Active: {status.provider} ({status.model})
                      {status.last_latency_ms != null ? ` · ${formatLatency(status.last_latency_ms)}` : ''}
                    </span>
                  )}
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={RefreshCw}
                  loading={checkingStatus}
                  onClick={checkProviders}
                >
                  Check providers
                </Button>
              </div>
              <div className="hv-ai-provider-grid">
                {(status.providers || []).map((p) => (
                  <div key={p.provider} className="hv-ai-provider-card">
                    <div className="hv-ai-provider-card__top">
                      <span>{p.label}</span>
                      <Badge tone={statusBadgeTone(p.status)}>{providerStatusLabel(p)}</Badge>
                    </div>
                    <div className="hv-ai-provider-card__meta">
                      {p.primary_model || 'No model set'}
                      {p.last_latency_ms != null ? ` · ${formatLatency(p.last_latency_ms)}` : ''}
                    </div>
                    {p.last_error && (
                      <div className="hv-ai-provider-card__err">{p.last_error}</div>
                    )}
                  </div>
                ))}
              </div>
              {status.tools_count != null && (
                <div className="hv-muted" style={{ fontSize: '0.76rem' }}>
                  {status.tools_count} validated Havico tools connected · Tool calling:{' '}
                  {status.tool_calling_supported ? 'supported' : 'check provider model'}
                </div>
              )}
            </div>
          )}

          {status && !status.configured && (
            <div className="hv-ai-banner" role="status">
              <AlertTriangle size={18} aria-hidden style={{ flexShrink: 0, marginTop: 2 }} />
              <div className="hv-ai-banner__body">
                <strong>{status.overall_label || 'No free AI provider configured'}</strong>
                {status.setup_message}
              </div>
            </div>
          )}

          {errorBanner && (
            <div className="hv-ai-banner hv-ai-banner--error" role="alert">
              <XCircle size={18} aria-hidden style={{ flexShrink: 0, marginTop: 2 }} />
              <div className="hv-ai-banner__body">
                <strong>Unable to complete request</strong>
                {errorBanner}
              </div>
              <div className="hv-ai-banner__actions">
                {lastFailedPrompt && (
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={RefreshCw}
                    disabled={sending}
                    onClick={() => sendMessage(lastFailedPrompt)}
                  >
                    Retry
                  </Button>
                )}
              </div>
            </div>
          )}

          {tab === 'insights' ? (
            <div className="hv-ai-insights">
              {loadingInsights ? (
                <div className="hv-ai-loading">
                  <Loader2 size={15} className="hv-spin" aria-hidden />
                  Analyzing your activity across Havico…
                </div>
              ) : insights ? (
                <>
                  <div>
                    <h3 style={{ margin: '0 0 10px', fontSize: '0.96rem' }}>Recommended Priorities for Today</h3>
                    {insights.priorities?.length ? (
                      <div className="hv-ai-insights-grid">
                        {insights.priorities.map((item, idx) => (
                          <div key={idx} className="hv-ai-insight-card">
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                              <h4>{item.title}</h4>
                              <Badge tone={item.urgency === 'high' ? 'danger' : item.urgency === 'medium' ? 'warning' : undefined}>
                                {item.urgency}
                              </Badge>
                            </div>
                            <p>{item.detail}</p>
                            {item.link && (
                              <Link to={item.link} className="hv-ai-link-btn" style={{ alignSelf: 'flex-start', marginTop: 4 }}>
                                Open <ArrowUpRight size={13} aria-hidden />
                              </Link>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="hv-muted" style={{ fontSize: '0.88rem' }}>
                        Nothing urgent is overdue right now. You are all caught up.
                      </p>
                    )}
                  </div>

                  {insights.insights?.length > 0 && (
                    <div>
                      <h3 style={{ margin: '0 0 10px', fontSize: '0.96rem' }}>Activity Insights</h3>
                      <div className="hv-ai-insights-grid">
                        {insights.insights.map((ins, idx) => (
                          <div key={idx} className="hv-ai-insight-card">
                            <h4>{ins.title}</h4>
                            <p>{ins.body}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                      <h3 style={{ margin: 0, fontSize: '0.96rem' }}>Dashboard Widget Recommendations</h3>
                      <Button variant="ghost" size="sm" onClick={loadInsights}>Refresh</Button>
                    </div>
                    {insights.widget_recommendations?.length ? (
                      <div className="hv-ai-rec-list">
                        {insights.widget_recommendations.map((rec) => (
                          <div key={rec.widget_key} className="hv-ai-rec-row">
                            <div className="hv-ai-rec-row__meta">
                              <div className="hv-ai-rec-row__title">
                                {rec.action === 'show' ? 'Show' : 'Hide'} {rec.label}
                              </div>
                              <div className="hv-ai-rec-row__reason">{rec.reason}</div>
                            </div>
                            <Button
                              variant={rec.action === 'show' ? 'primary' : 'secondary'}
                              size="sm"
                              disabled={applyingWidget === rec.widget_key}
                              onClick={() => applyRecommendedWidget(rec)}
                            >
                              {applyingWidget === rec.widget_key ? 'Applying…' : rec.action === 'show' ? 'Add widget' : 'Hide widget'}
                            </Button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="hv-muted" style={{ fontSize: '0.88rem' }}>
                        Your current dashboard widgets already match your recent activity well.
                      </p>
                    )}
                  </div>
                </>
              ) : null}
            </div>
          ) : (
            <>
              <div className="hv-ai-thread">
                {loadingThread ? (
                  <div className="hv-ai-loading">
                    <Loader2 size={15} className="hv-spin" aria-hidden />
                    Loading conversation…
                  </div>
                ) : messages.length === 0 ? (
                  <div className="hv-ai-empty">
                    <div className="hv-ai-empty__icon">
                      <Sparkles size={22} aria-hidden />
                    </div>
                    <h2>Ask Havico AI anything about your day</h2>
                    <p>
                      Create tasks, log habits, check goals, review spending, reschedule unfinished work, or organize your dashboard using plain language. Destructive, bulk, and financial changes always ask for your confirmation first.
                    </p>
                    {suggestions.length > 0 && (
                      <div className="hv-ai-prompts">
                        {suggestions.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            className="hv-ai-prompt-card"
                            disabled={sending || Boolean(status && !status.configured)}
                            onClick={() => sendMessage(s.prompt)}
                          >
                            <span className="hv-ai-prompt-card__cat">{s.category}</span>
                            <span className="hv-ai-prompt-card__label">{s.label}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  messages.map((msg) => (
                    <div key={msg.id} className={`hv-ai-msg hv-ai-msg--${msg.role}`}>
                      <div className="hv-ai-bubble">
                        {msg.role === 'assistant' ? <SafeFormattedText text={msg.content} /> : msg.content}
                      </div>
                      {msg.tool_actions?.length > 0 && (
                        <div className="hv-ai-actions">
                          {msg.tool_actions.map((act, idx) => (
                            <span key={idx} className={`hv-ai-action-chip is-${act.status}`}>
                              {act.status === 'completed' && <CheckCircle2 size={12} aria-hidden />}
                              {act.status === 'error' && <XCircle size={12} aria-hidden />}
                              {act.status === 'pending_confirmation' && <ShieldAlert size={12} aria-hidden />}
                              {formatToolLabel(act.tool_name)}
                              {act.status === 'error' ? ' (failed)' : act.status === 'cancelled' ? ' (cancelled)' : ''}
                            </span>
                          ))}
                        </div>
                      )}
                      {msg.links?.length > 0 && (
                        <div className="hv-ai-links">
                          {msg.links.map((lnk) => (
                            <Link key={lnk.to} to={lnk.to} className="hv-ai-link-btn">
                              {lnk.label}
                              <ArrowUpRight size={13} aria-hidden />
                            </Link>
                          ))}
                        </div>
                      )}
                      {msg.role === 'assistant' && msg.provider && (
                        <div className="hv-ai-msg-meta">
                          <span>{msg.provider}{msg.model ? ` · ${msg.model}` : ''}</span>
                          {msg.fallback_used && <span>(fallback)</span>}
                          {msg.latency_ms != null && <span>· {formatLatency(msg.latency_ms)}</span>}
                        </div>
                      )}
                    </div>
                  ))
                )}

                {pendingConfirmations.map((cfm) => (
                  <div key={cfm.id} className={`hv-ai-confirm is-${cfm.risk_level}`}>
                    <div className="hv-ai-confirm__head">
                      <ShieldAlert size={16} aria-hidden />
                      <span>{riskLabel(cfm.risk_level)}</span>
                    </div>
                    <div className="hv-ai-confirm__summary">{cfm.summary}</div>
                    {Array.isArray(cfm.impact?.tasks) && cfm.impact.tasks.length > 0 && (
                      <ul className="hv-ai-confirm__list">
                        {cfm.impact.tasks.map((t) => (
                          <li key={t.id}>{t.title}{t.from ? ` (${t.from})` : ''}</li>
                        ))}
                      </ul>
                    )}
                    <div className="hv-ai-confirm__actions">
                      <Button
                        variant={cfm.risk_level === 'delete' ? 'danger' : 'primary'}
                        size="sm"
                        disabled={resolvingId === cfm.id}
                        onClick={() => resolveConfirmation(cfm.id, 'confirm')}
                      >
                        {resolvingId === cfm.id ? 'Executing…' : 'Confirm'}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={resolvingId === cfm.id}
                        onClick={() => resolveConfirmation(cfm.id, 'cancel')}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ))}

                {(requestPhase === 'thinking' || requestPhase === 'generating') && (
                  <div className="hv-ai-loading" role="status" aria-live="polite">
                    <Loader2 size={15} className="hv-spin" aria-hidden />
                    <span>
                      {requestPhase === 'generating'
                        ? 'Generating response…'
                        : 'Thinking and checking your Havico data…'}
                    </span>
                  </div>
                )}
                <div ref={endRef} />
              </div>

              <div className="hv-ai-composer">
                <div className="hv-ai-composer__row">
                  <textarea
                    ref={inputRef}
                    className="hv-ai-composer__input"
                    rows={1}
                    placeholder={
                      status && !status.configured
                        ? 'Configure a free AI provider on the server to start chatting…'
                        : 'Try "Create a task to study pharmacology tomorrow" or "What should I focus on today?"'
                    }
                    value={input}
                    disabled={sending || Boolean(status && !status.configured)}
                    onChange={(e) => {
                      setInput(e.target.value);
                      if (requestPhase === 'cancelled') setRequestPhase('idle');
                    }}
                    onKeyDown={handleKeyDown}
                    aria-label="Message Havico AI"
                  />
                  {requestPhase === 'thinking' || requestPhase === 'generating' ? (
                    <button
                      type="button"
                      className="hv-ai-stop-btn"
                      onClick={() => cancelGeneration()}
                      title="Stop generating"
                      aria-label="Stop generating"
                    >
                      <Square size={14} fill="currentColor" aria-hidden />
                      <span>Stop</span>
                    </button>
                  ) : (
                    <Button
                      variant="primary"
                      icon={Send}
                      disabled={sending || !input.trim() || Boolean(status && !status.configured)}
                      onClick={() => sendMessage()}
                    >
                      Send
                    </Button>
                  )}
                </div>
                <div className="hv-ai-composer__hint">
                  <span>
                    {requestPhase === 'cancelled'
                      ? 'Generation stopped.'
                      : 'Enter to send · Shift+Enter for a new line'}
                  </span>
                  <span>All actions are scoped to your account</span>
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
