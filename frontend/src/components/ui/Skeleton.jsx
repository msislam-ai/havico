export default function Skeleton({ width = '100%', height = 14, style }) {
  return <div className="hv-skeleton" style={{ width, height, ...style }} aria-hidden />;
}
