export default function Logo({ size = 30 }) {
  return (
    <span className="hv-logo" style={{ width: size, height: size }} aria-hidden>
      <svg
        width={Math.round(size * 0.58)}
        height={Math.round(size * 0.58)}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M6.5 4.5v15M17.5 4.5v15M6.5 12h11" />
      </svg>
    </span>
  );
}
