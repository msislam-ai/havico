import { useEffect, useId, useRef, useState } from 'react';

/** Renders `trigger({ open, toggle, menuId })` and a menu panel. Menu content is given a `close` callback. */
export default function Dropdown({ trigger, align = 'right', className = '', menuClassName = '', children }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (!root.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const menuCls = ['hv-menu', align === 'left' && 'hv-menu--left', menuClassName].filter(Boolean).join(' ');

  return (
    <div className={`hv-dropdown ${className}`.trim()} ref={root}>
      {trigger({ open, toggle: () => setOpen((o) => !o), menuId })}
      {open && (
        <div id={menuId} className={menuCls} role="menu">
          {typeof children === 'function' ? children(() => setOpen(false)) : children}
        </div>
      )}
    </div>
  );
}
