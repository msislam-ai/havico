import { Fragment } from 'react';

export function makeRequestId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `req_${crypto.randomUUID().replaceAll('-', '')}`;
  }
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function renderInlineBold(text, keyPrefix) {
  const parts = String(text).split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={`${keyPrefix}-b-${idx}`}>{part.slice(2, -2)}</strong>;
    }
    return <Fragment key={`${keyPrefix}-t-${idx}`}>{part}</Fragment>;
  });
}

export function SafeFormattedText({ text }) {
  const lines = String(text || '').split('\n');
  const blocks = [];
  let listItems = [];

  const flushList = (key) => {
    if (!listItems.length) return;
    blocks.push(
      <ul key={`ul-${key}`}>
        {listItems.map((item, idx) => (
          <li key={`li-${key}-${idx}`}>{renderInlineBold(item, `li-${key}-${idx}`)}</li>
        ))}
      </ul>
    );
    listItems = [];
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trimEnd();
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    if (bullet) {
      listItems.push(bullet[1]);
      return;
    }
    flushList(idx);
    if (!line.trim()) return;
    blocks.push(<p key={`p-${idx}`}>{renderInlineBold(line, `p-${idx}`)}</p>);
  });
  flushList('end');

  return <>{blocks}</>;
}

export function formatToolLabel(name = '') {
  return name.replaceAll('_', ' ');
}

export function riskLabel(risk) {
  if (risk === 'delete') return 'Destructive action';
  if (risk === 'bulk') return 'Bulk change';
  if (risk === 'financial') return 'Financial action';
  return 'Confirmation required';
}

export function statusBadgeTone(state) {
  if (state === 'ready' || state === 'healthy') return 'success';
  if (
    state === 'switching' ||
    state === 'recovering' ||
    state === 'rate_limited' ||
    state === 'cooldown' ||
    state === 'degraded'
  ) {
    return 'warning';
  }
  if (state === 'unavailable' || state === 'blocked' || state === 'not_configured') return 'danger';
  return 'primary';
}

export function formatLatency(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function providerStatusLabel(p) {
  if (!p) return 'Unknown';
  if (p.status === 'healthy') return 'Ready';
  if (p.status === 'degraded') return 'Recovering';
  if (p.status === 'cooldown') return 'Rate limited';
  if (p.status === 'blocked') return 'Blocked (free-only)';
  if (p.status === 'unavailable') return 'Unavailable';
  if (p.status === 'not_configured') return 'Not configured';
  return 'Configured';
}
