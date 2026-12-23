import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import Button from './Button';

const FOCUSABLE_SELECTOR =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

let openOverlayCount = 0;
let previousOverflow = '';

export function lockBodyScroll() {
  if (openOverlayCount === 0) {
    previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  openOverlayCount += 1;
}

export function unlockBodyScroll() {
  openOverlayCount = Math.max(0, openOverlayCount - 1);
  if (openOverlayCount === 0) {
    document.body.style.overflow = previousOverflow;
  }
}

export default function Modal({
  open,
  title,
  description,
  onClose,
  children,
  actions,
  showClose = true,
  className = '',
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
    const bodyTarget = panel.current?.querySelector('.hv-modal__body')?.querySelector(FOCUSABLE_SELECTOR);
    const fallbackTarget = panel.current?.querySelector(FOCUSABLE_SELECTOR);
    (bodyTarget || fallbackTarget)?.focus();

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
  return createPortal(
    <div className="hv-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div
        ref={panel}
        className={`hv-modal ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
      >
        <div className="hv-modal__head">
          <div>
            <h2 id={titleId}>{title}</h2>
            {description && (
              <p id={descId} className="hv-modal__desc">
                {description}
              </p>
            )}
          </div>
          {showClose && (
            <Button
              variant="ghost"
              size="sm"
              icon={X}
              iconOnly
              aria-label="Close dialog"
              onClick={onClose}
            />
          )}
        </div>
        <div className="hv-modal__body">{children}</div>
        {actions && <div className="hv-modal__actions">{actions}</div>}
      </div>
    </div>,
    document.body
  );
}

export function ConfirmDialog({ open, title, message, confirmLabel = 'Confirm', danger, loading, onConfirm, onCancel }) {
  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      actions={
        <>
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant={danger ? 'danger' : 'primary'} loading={loading} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="hv-muted">{message}</p>
    </Modal>
  );
}
