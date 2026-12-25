import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Loader2,
  Maximize2,
  MessageSquarePlus,
  Minus,
  RefreshCw,
  Send,
  ShieldAlert,
  Square,
  X,
  XCircle,
} from 'lucide-react';
import { api, notifyDataChanged } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import Button from '../ui/Button';
import HavicoAiOrb from './HavicoAiOrb';
import {
  SafeFormattedText,
  formatLatency,
  formatToolLabel,
  makeRequestId,
  riskLabel,
} from './assistantUtils';
import './FloatingAssistant.css';

const WELCOME_PROMPTS = [
  'Help me plan my day.',
  'What should I focus on?',
  'Help me organize my tasks.',
  'Give me productivity tips.',
];

export default function FloatingAssistant() {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [visible, setVisible] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [booted, setBooted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState(null);
  const [conversationId, setConversationId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [confirmations, setConfirmations] = useState([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [requestPhase, setRequestPhase] = useState('idle'); // idle | thinking | generating | completed | cancelled | error
  const [resolvingId, setResolvingId] = useState(null);
  const [errorBanner, setErrorBanner] = useState(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState(null);
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 767 : false
  );

  const endRef = useRef(null);
  const inputRef = useRef(null);
  const closeTimerRef = useRef(null);
  const phaseTimerRef = useRef(null);
  const abortControllerRef = useRef(null);
  const activeRequestIdRef = useRef(null);
  const activeConversationIdRef = useRef(null);
  const activePromptRef = useRef('');
  const activePromptWasTypedRef = useRef(false);
  const cancelledRequestIdsRef = useRef(new Set());

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = (e) => setIsMobile(e.matches);
    setIsMobile(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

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
    setRequestPhase(showNotice ? 'cancelled' : 'idle');
    setErrorBanner(null);
    setLastFailedPrompt(null);
    setMessages((prev) => prev.filter((m) => !String(m.id).startsWith('temp-')));

    if (restorePrompt && wasTyped && promptText) {
      setInput((prev) => (prev.trim() ? prev : promptText));
      window.requestAnimationFrame(() => resizeInput(inputRef.current));
    }

    if (convId && reqId) {
      api.post(`/assistant/conversations/${convId}/cancel`, { client_request_id: reqId }).catch(() => {});
    }
    if (restorePrompt) {
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [clearPhaseTimer]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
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

  const scrollToBottom = useCallback(() => {
    window.requestAnimationFrame(() => {
      endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    });
  }, []);

  const resizeInput = useCallback((el) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, []);

  const bootAssistant = useCallback(async () => {
    if (booted) return;
    setLoading(true);
    setErrorBanner(null);
    try {
      const [statusData, convData] = await Promise.all([
        api.get('/assistant/status'),
        api.get('/assistant/conversations'),
      ]);
      setStatus(statusData);
      const list = convData.conversations || [];
      if (list.length > 0) {
        const latestId = list[0].id;
        setConversationId(latestId);
        const thread = await api.get(`/assistant/conversations/${latestId}`);
        setMessages(thread.messages || []);
        setConfirmations(thread.confirmations || []);
      }
      setBooted(true);
      scrollToBottom();
    } catch (err) {
      setErrorBanner(err.message || 'Could not load Havico AI right now.');
    } finally {
      setLoading(false);
    }
  }, [booted, scrollToBottom]);

  const openPanel = useCallback(() => {
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setMinimized(false);
    setOpen(true);
    window.requestAnimationFrame(() => {
      setVisible(true);
      inputRef.current?.focus();
    });
    if (!booted) {
      bootAssistant();
    } else {
      scrollToBottom();
    }
  }, [booted, bootAssistant, scrollToBottom]);

  const closePanel = useCallback((keepMinimized = false) => {
    setVisible(false);
    if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => {
      setOpen(false);
      setMinimized(keepMinimized);
      closeTimerRef.current = null;
    }, 180);
  }, []);

  const togglePanel = useCallback(() => {
    if (open) {
      closePanel(false);
    } else {
      openPanel();
    }
  }, [open, openPanel, closePanel]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        closePanel(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, closePanel]);

  const startNewChat = async () => {
    if (sending) {
      cancelGeneration({ restorePrompt: false, showNotice: false });
    }
    setErrorBanner(null);
    setLastFailedPrompt(null);
    try {
      const { conversation } = await api.post('/assistant/conversations', {});
      setConversationId(conversation.id);
      setMessages([]);
      setConfirmations([]);
      setRequestPhase('idle');
      inputRef.current?.focus();
    } catch (err) {
      setErrorBanner(err.message || 'Could not start a new conversation.');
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
    activeConversationIdRef.current = conversationId;
    activePromptRef.current = text;
    activePromptWasTypedRef.current = textOverride === undefined;

    setSending(true);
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

    try {
      let targetId = conversationId;
      if (!targetId) {
        const created = await api.post('/assistant/conversations', {}, { signal: controller.signal });
        if (isStaleOrCancelled()) return;
        targetId = created.conversation?.id;
        if (!targetId) return;
        setConversationId(targetId);
        activeConversationIdRef.current = targetId;
      }
      if (isStaleOrCancelled()) return;

      if (textOverride === undefined) {
        setInput('');
        if (inputRef.current) inputRef.current.style.height = 'auto';
      }

      setMessages((prev) => [
        ...prev,
        { id: tempId, role: 'user', content: text, tool_actions: [], links: [] },
      ]);
      scrollToBottom();

      const data = await api.post(
        `/assistant/conversations/${targetId}/messages`,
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
      if (data.mutated_paths?.length) {
        notifyDataChanged(data.mutated_paths);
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
      }
      setRequestPhase('error');
      setErrorBanner(err.message || 'Unable to complete request.');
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

  const handleKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  };

  const pendingConfirmations = confirmations.filter((c) => c.status === 'pending');
  const isBusy = requestPhase === 'thinking' || requestPhase === 'generating';
  const statusText = isBusy
    ? (requestPhase === 'generating' ? 'Generating…' : 'Thinking…')
    : status
      ? status.overall_label || (status.configured ? 'Ready' : 'Setup needed')
      : 'Personal AI assistant';
  const composerDisabled = sending || loading || Boolean(status && !status.configured);

  return (
    <div className="hv-fab-wrap">
      {open && (
        <section
          id="havico-floating-assistant"
          className={`hv-fab-panel ${visible ? 'is-visible' : ''}`}
          role="dialog"
          aria-modal="false"
          aria-label="Havico AI Assistant"
        >
          <header className="hv-fab-head">
            <div className="hv-fab-head__brand">
              <HavicoAiOrb size={34} thinking={sending} />
              <div className="hv-fab-head__text">
                <span className="hv-fab-head__title">Havico AI</span>
                <span className="hv-fab-head__status">{statusText}</span>
              </div>
            </div>
            <div className="hv-fab-head__controls">
              <button
                type="button"
                className="hv-fab-icon-btn"
                onClick={startNewChat}
                aria-label="New conversation"
                title="New conversation"
              >
                <MessageSquarePlus size={15} aria-hidden />
              </button>
              <Link
                to="/assistant"
                className="hv-fab-icon-btn"
                onClick={() => closePanel(false)}
                aria-label="Open full Havico AI workspace"
                title="Open full view"
              >
                <Maximize2 size={15} aria-hidden />
              </Link>
              <button
                type="button"
                className="hv-fab-icon-btn"
                onClick={() => closePanel(true)}
                aria-label="Minimize Havico AI"
                title="Minimize"
              >
                <Minus size={16} aria-hidden />
              </button>
              <button
                type="button"
                className="hv-fab-icon-btn"
                onClick={() => closePanel(false)}
                aria-label="Close Havico AI"
                title="Close"
              >
                <X size={16} aria-hidden />
              </button>
            </div>
          </header>

          {status && !status.configured && (
            <div className="hv-fab-banner" role="status">
              <AlertTriangle size={16} aria-hidden style={{ flexShrink: 0, marginTop: 1 }} />
              <div className="hv-fab-banner__body">
                {status.setup_message || 'Configure a free AI provider on the server to start chatting.'}
              </div>
            </div>
          )}

          {errorBanner && (
            <div className="hv-fab-banner hv-fab-banner--error" role="alert">
              <XCircle size={16} aria-hidden style={{ flexShrink: 0, marginTop: 1 }} />
              <div className="hv-fab-banner__body">{errorBanner}</div>
              {lastFailedPrompt ? (
                <button
                  type="button"
                  className="hv-fab-banner__retry"
                  disabled={sending}
                  onClick={() => sendMessage(lastFailedPrompt)}
                >
                  <RefreshCw size={12} aria-hidden />
                  Retry
                </button>
              ) : !booted ? (
                <button
                  type="button"
                  className="hv-fab-banner__retry"
                  disabled={loading}
                  onClick={bootAssistant}
                >
                  <RefreshCw size={12} aria-hidden />
                  Retry
                </button>
              ) : null}
            </div>
          )}

          <div className="hv-fab-body" aria-live="polite">
            {loading ? (
              <div className="hv-fab-loading">
                <Loader2 size={16} className="hv-spin" aria-hidden />
                <span>Connecting to Havico AI…</span>
              </div>
            ) : messages.length === 0 ? (
              <div className="hv-fab-welcome">
                <div className="hv-fab-welcome__orb">
                  <HavicoAiOrb size={58} thinking={sending} />
                </div>
                <h3>Hey! I&apos;m your Havico AI assistant.</h3>
                <p>Your personal assistant for planning, productivity, and smarter decisions.</p>
                <div className="hv-fab-prompts">
                  {WELCOME_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      className="hv-fab-prompt"
                      disabled={composerDisabled}
                      onClick={() => sendMessage(prompt)}
                    >
                      <span>{prompt}</span>
                      <ArrowUpRight size={14} aria-hidden />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div key={msg.id} className={`hv-fab-msg hv-fab-msg--${msg.role}`}>
                  <div className="hv-fab-bubble">
                    {msg.role === 'assistant' ? <SafeFormattedText text={msg.content} /> : msg.content}
                  </div>
                  {msg.tool_actions?.length > 0 && (
                    <div className="hv-fab-actions">
                      {msg.tool_actions.map((act, idx) => (
                        <span key={idx} className={`hv-fab-action-tag is-${act.status}`}>
                          {act.status === 'completed' && <CheckCircle2 size={11} aria-hidden />}
                          {act.status === 'error' && <XCircle size={11} aria-hidden />}
                          {act.status === 'pending_confirmation' && <ShieldAlert size={11} aria-hidden />}
                          <span>{formatToolLabel(act.tool_name)}</span>
                        </span>
                      ))}
                    </div>
                  )}
                  {msg.links?.length > 0 && (
                    <div className="hv-fab-links">
                      {msg.links.map((lnk) => (
                        <Link
                          key={lnk.to}
                          to={lnk.to}
                          className="hv-fab-link"
                          onClick={() => closePanel(false)}
                        >
                          {lnk.label}
                          <ArrowUpRight size={12} aria-hidden />
                        </Link>
                      ))}
                    </div>
                  )}
                  {msg.role === 'assistant' && msg.provider && (
                    <div className="hv-fab-meta">
                      <span>{msg.provider}</span>
                      {msg.fallback_used && <span>· backup</span>}
                      {msg.latency_ms != null && <span>· {formatLatency(msg.latency_ms)}</span>}
                    </div>
                  )}
                </div>
              ))
            )}

            {pendingConfirmations.map((cfm) => (
              <div key={cfm.id} className={`hv-fab-confirm is-${cfm.risk_level}`}>
                <div className="hv-fab-confirm__head">
                  <ShieldAlert size={14} aria-hidden />
                  <span>{riskLabel(cfm.risk_level)}</span>
                </div>
                <div className="hv-fab-confirm__summary">{cfm.summary}</div>
                {Array.isArray(cfm.impact?.tasks) && cfm.impact.tasks.length > 0 && (
                  <ul className="hv-fab-confirm__list">
                    {cfm.impact.tasks.map((t) => (
                      <li key={t.id}>
                        {t.title}
                        {t.from ? ` (${t.from})` : ''}
                      </li>
                    ))}
                  </ul>
                )}
                <div className="hv-fab-confirm__actions">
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

            {isBusy && (
              <div className="hv-fab-typing" role="status" aria-label={requestPhase === 'generating' ? 'Havico AI is generating' : 'Havico AI is thinking'}>
                <span />
                <span />
                <span />
              </div>
            )}

            <div ref={endRef} />
          </div>

          <div className="hv-fab-composer">
            <div className="hv-fab-composer__box">
              <textarea
                ref={inputRef}
                className="hv-fab-composer__input"
                rows={1}
                placeholder={
                  status && !status.configured
                    ? 'AI provider setup needed…'
                    : 'Ask Havico AI anything…'
                }
                value={input}
                disabled={composerDisabled}
                onChange={(e) => {
                  setInput(e.target.value);
                  if (requestPhase === 'cancelled') setRequestPhase('idle');
                  resizeInput(e.target);
                }}
                onKeyDown={handleKeyDown}
                aria-label="Message Havico AI"
              />
              {isBusy ? (
                <button
                  type="button"
                  className="hv-fab-stop-btn"
                  onClick={() => cancelGeneration()}
                  aria-label="Stop generating"
                  title="Stop generating"
                >
                  <Square size={12} fill="currentColor" aria-hidden />
                </button>
              ) : (
                <button
                  type="button"
                  className="hv-fab-send-btn"
                  disabled={composerDisabled || !input.trim()}
                  onClick={() => sendMessage()}
                  aria-label="Send message"
                  title="Send message"
                >
                  <Send size={15} aria-hidden />
                </button>
              )}
            </div>
            <div className="hv-fab-composer__hint">
              <span>
                {requestPhase === 'cancelled'
                  ? 'Generation stopped.'
                  : 'Enter to send · Shift+Enter for new line'}
              </span>
            </div>
          </div>
        </section>
      )}

      <button
        type="button"
        className={`hv-fab-trigger ${open ? 'is-open' : ''}`}
        onClick={togglePanel}
        aria-expanded={open}
        aria-controls={open ? 'havico-floating-assistant' : undefined}
        aria-label={open ? 'Close Havico AI assistant' : 'Open Havico AI assistant'}
        title={open ? 'Close Havico AI' : minimized ? 'Resume Havico AI chat' : 'Ask Havico AI'}
      >
        <HavicoAiOrb size={isMobile ? 52 : 60} thinking={sending} />
        {pendingConfirmations.length > 0 && !open && (
          <span className="hv-fab-trigger__badge" aria-label={`${pendingConfirmations.length} pending confirmations`}>
            {pendingConfirmations.length}
          </span>
        )}
        {minimized && !open && pendingConfirmations.length === 0 && (
          <span className="hv-fab-trigger__min-dot" aria-hidden />
        )}
      </button>
    </div>
  );
}
