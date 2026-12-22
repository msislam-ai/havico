export default function Logo({ size = 30 }) {
  return (
    <span className="hv-logo" style={{ width: size, height: size }} aria-hidden>
      <svg width={size * 0.6} height={size * 0.6} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
        <path d="M6 4v16M18 4v16M6 12h12" />
      </svg>
    </span>
  );
}
