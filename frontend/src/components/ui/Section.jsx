import { useId } from 'react';

export default function Section({
  title,
  subtitle,
  display = false,
  ruled = false,
  actions,
  headingLevel = 2,
  className = '',
  children,
  ...rest
}) {
  const titleId = useId();
  const Heading = `h${headingLevel}`;
  const cls = ['hv-section', ruled && 'hv-section--ruled', className].filter(Boolean).join(' ');
  const titleCls = ['hv-section__title', display && 'hv-section__title--display'].filter(Boolean).join(' ');

  return (
    <section className={cls} aria-labelledby={title ? titleId : undefined} {...rest}>
      {(title || subtitle || actions) && (
        <div className="hv-section__head">
          <div className="hv-section__titles">
            {title && (
              <Heading id={titleId} className={titleCls}>
                {title}
              </Heading>
            )}
            {subtitle && <p className="hv-section__subtitle">{subtitle}</p>}
          </div>
          {actions && <div className="hv-section__actions">{actions}</div>}
        </div>
      )}
      <div className="hv-section__body">{children}</div>
    </section>
  );
}
