export function Card({
  variant,
  flat = false,
  flush = false,
  interactive = false,
  className = '',
  children,
  ...rest
}) {
  const resolvedVariant = variant || (flat ? 'flat' : '');
  const cls = [
    'hv-card',
    resolvedVariant && resolvedVariant !== 'default' && `hv-card--${resolvedVariant}`,
    flush && 'hv-card--flush',
    interactive && 'hv-card--interactive',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <section className={cls} {...rest}>
      {children}
    </section>
  );
}

export function CardHeader({ className = '', children, ...rest }) {
  return (
    <div className={`hv-card__header ${className}`.trim()} {...rest}>
      {children}
    </div>
  );
}

export function CardBody({ className = '', children, ...rest }) {
  return (
    <div className={`hv-card__body ${className}`.trim()} {...rest}>
      {children}
    </div>
  );
}
