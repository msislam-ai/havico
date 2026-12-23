export default function Badge({ tone, icon: Icon, className = '', children, ...rest }) {
  const cls = ['hv-badge', tone && `hv-badge--${tone}`, className].filter(Boolean).join(' ');
  return (
    <span className={cls} {...rest}>
      {Icon && <Icon size={12} aria-hidden />}
      {children}
    </span>
  );
}
