import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import Button from './Button';
import { lockBodyScroll, unlockBodyScroll } from './Modal';

const FOCUSABLE_SELECTOR =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

export default function Drawer({
  open,
  title,
  description,
  placement = 'right',
  onClose,
  footer,
  className = '',
  children,
}) {
  const titleId = useId();
  const descId = useId();
  const panel = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    const previous = document.activeElement;
    lockBodyScroll();
    const firstBody = panel.current?.querySelector('.hv-drawer__body')?.querySelector(FOCUSABLE_SELECTOR);
    const fallback = panel.current?.querySelector(FOCUSABLE_SELECTOR);
    (firstBody || fallback)?.focus();

    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current?.();
      }
      if (e.key === 'Tab') {
        const els = panel.current?.querySelectorAll(FOCUSABLE_SELECTOR);
        if (!els?.length) return;
        const first = els[0];
        const last = els[els.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      unlockBodyScroll();
      previous?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  const overlayCls = ['hv-drawer-overlay', placement === 'bottom' && 'hv-drawer-overlay--bottom'].filter(Boolean).join(' ');
  const drawerCls = ['hv-drawer', placement === 'bottom' && 'hv-drawer--bottom', className].filter(Boolean).join(' ');

  return createPortal(
    <div className={overlayCls} onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div
        ref={panel}
        className={drawerCls}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
      >
        <div className="hv-drawer__head">
          <div>
            <h2 id={titleId}>{title}</h2>
            {description && (
              <p id={descId} className="hv-drawer__desc">
                {description}
              </p>
            )}
          </div>
          <Button variant="ghost" size="sm" icon={X} iconOnly aria-label="Close panel" onClick={onClose} />
        </div>
        <div className="hv-drawer__body">{children}</div>
        {footer && <div className="hv-drawer__foot">{footer}</div>}
      </div>
    </div>,
    document.body
  );
}
