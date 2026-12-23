function clampPercent(value, max) {
  const safeMax = max > 0 ? max : 100;
  const pct = (Number(value) || 0) / safeMax;
  return Math.max(0, Math.min(100, pct * 100));
}

export function ProgressBar({ value = 0, max = 100, tone, size, label, className = '' }) {
  const pct = clampPercent(value, max);
  const trackCls = ['hv-progress', size && `hv-progress--${size}`, className].filter(Boolean).join(' ');
  const fillCls = ['hv-progress__fill', tone && `hv-progress__fill--${tone}`].filter(Boolean).join(' ');

  return (
    <div
      className={trackCls}
      role="progressbar"
      aria-valuenow={Math.round(Number(value) || 0)}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-label={label || 'Progress'}
    >
      <span className={fillCls} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function ProgressRing({
  value = 0,
  max = 100,
  size = 48,
  stroke = 4,
  tone,
  label,
  showLabel = true,
  className = '',
  children,
}) {
  const pct = clampPercent(value, max);
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (pct / 100) * circumference;
  const arcCls = ['hv-ring__arc', tone && `hv-ring__arc--${tone}`].filter(Boolean).join(' ');

  return (
    <div
      className={`hv-ring ${className}`.trim()}
      style={{ width: size, height: size }}
      role="progressbar"
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label || 'Progress'}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <circle className="hv-ring__track" cx={size / 2} cy={size / 2} r={radius} strokeWidth={stroke} />
        <circle
          className={arcCls}
          cx={size / 2}
          cy={size / 2}
          r={radius}
          strokeWidth={stroke}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
      </svg>
      {(showLabel || children) && (
        <span className="hv-ring__label">{children !== undefined ? children : `${Math.round(pct)}%`}</span>
      )}
    </div>
  );
}

export default ProgressBar;
