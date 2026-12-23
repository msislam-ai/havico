import HelpTip from './HelpTip';

export function MetricStrip({ items, boxed = false, label, className = '', children, ...rest }) {
  const cls = ['hv-metric-strip', boxed && 'hv-metric-strip--boxed', className].filter(Boolean).join(' ');
  return (
    <div className={cls} role="region" aria-label={label || 'Key metrics'} {...rest}>
      {items
        ? items.map((item) => <Metric key={item.id || item.label} {...item} />)
        : children}
    </div>
  );
}

export function Metric({ label, value, sub, tone, help, className = '' }) {
  const valCls = ['hv-metric__value', tone && `hv-metric__value--${tone}`].filter(Boolean).join(' ');
  return (
    <div className={`hv-metric ${className}`.trim()}>
      <span className="hv-metric__label">
        <span>{label}</span>
        {help && <HelpTip text={help} label={`About ${label}`} align="start" />}
      </span>
      <strong className={valCls}>{value}</strong>
      {sub && <span className="hv-metric__sub">{sub}</span>}
    </div>
  );
}

export default MetricStrip;
