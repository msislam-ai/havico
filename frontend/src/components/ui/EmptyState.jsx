export default function EmptyState({ icon: Icon, title, text, action }) {
  return (
    <div className="hv-empty">
      {Icon && (
        <div className="hv-empty__icon">
          <Icon size={22} aria-hidden />
        </div>
      )}
      <div className="hv-empty__title">{title}</div>
      {text && <p className="hv-empty__text">{text}</p>}
      {action}
    </div>
  );
}
