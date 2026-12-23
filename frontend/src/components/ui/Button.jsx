export default function Button({
  variant = 'secondary',
  size,
  block,
  icon: Icon,
  loading = false,
  iconOnly = false,
  className = '',
  children,
  disabled,
  type = 'button',
  ...rest
}) {
  const iconSize = size === 'sm' ? 14 : size === 'lg' ? 17 : 16;
  const cls = [
    'hv-btn',
    `hv-btn--${variant}`,
    size && `hv-btn--${size}`,
    block && 'hv-btn--block',
    iconOnly && 'hv-btn--icon',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <button type={type} className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <span className="hv-spinner" aria-hidden /> : Icon && <Icon size={iconSize} aria-hidden />}
      {children}
    </button>
  );
}
