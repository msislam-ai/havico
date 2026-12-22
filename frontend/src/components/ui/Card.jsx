export function Card({ className = '', children, ...rest }) {
  return (
    <section className={`hv-card ${className}`} {...rest}>
      {children}
    </section>
  );
}
export const CardHeader = ({ children }) => <div className="hv-card__header">{children}</div>;
export const CardBody = ({ children }) => <div className="hv-card__body">{children}</div>;
