export function ListRows({ className = '', as = 'div', children, ...rest }) {
  const Tag = as;
  return (
    <Tag className={`hv-list-rows ${className}`.trim()} {...rest}>
      {children}
    </Tag>
  );
}

export function ListRow({
  control,
  title,
  sub,
  meta,
  actions,
  done = false,
  compact = false,
  interactive = false,
  as = 'div',
  className = '',
  children,
  ...rest
}) {
  const Tag = as;
  const cls = [
    'hv-list-row',
    done && 'hv-list-row--done',
    compact && 'hv-list-row--compact',
    interactive && 'hv-list-row--interactive',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <Tag className={cls} {...rest}>
      {control && <div className="hv-list-row__control">{control}</div>}
      <div className="hv-list-row__main">
        {title !== undefined && <div className="hv-list-row__title">{title}</div>}
        {sub && <div className="hv-list-row__sub">{sub}</div>}
        {children}
      </div>
      {meta && <div className="hv-list-row__meta">{meta}</div>}
      {actions && <div className="hv-list-row__actions">{actions}</div>}
    </Tag>
  );
}

export default ListRow;
