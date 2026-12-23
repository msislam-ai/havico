export default function Skeleton({ width = '100%', height = 14, radius, className = '', style }) {
  return (
    <div
      className={`hv-skeleton ${className}`.trim()}
      style={{ width, height, ...(radius !== undefined ? { borderRadius: radius } : {}), ...style }}
      aria-hidden
    />
  );
}
