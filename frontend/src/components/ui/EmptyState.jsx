export default function EmptyState({ icon: Icon, title, text, action, compact = false, className = '' }) {
  const cls = ['hv-empty', compact && 'hv-empty--compact', className].filter(Boolean).join(' ');
  return (
    <div className={cls}>
      {Icon && (
        <div className="hv-empty__icon">
          <Icon size={compact ? 18 : 22} aria-hidden />
        </div>
      )}
      <div className="hv-empty__title">{title}</div>
      {text && <p className="hv-empty__text">{text}</p>}
      {action && <div className="hv-empty__action">{action}</div>}
    </div>
  );
}
