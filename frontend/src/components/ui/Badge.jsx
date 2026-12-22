export default function Badge({ tone, children }) {
  return <span className={`hv-badge ${tone ? `hv-badge--${tone}` : ''}`}>{children}</span>;
}
