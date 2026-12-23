import { useEffect, useId, useRef, useState } from 'react';
import { HelpCircle } from 'lucide-react';

/**
 * Accessible contextual help popover.
 * Opens on click, Enter/Space, keyboard focus, or pointer hover — never hover-only.
 * Closes on Escape or outside click.
 */
export default function HelpTip({
  text,
  children,
  label = 'More information',
  side = 'top',
  align = 'center',
  icon: Icon = HelpCircle,
  className = '',
}) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const rootRef = useRef(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (!rootRef.current?.contains(e.target)) {
        setOpen(false);
        setPinned(false);
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setPinned(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const panelCls = [
    'hv-helptip__panel',
    side === 'bottom' && 'hv-helptip__panel--bottom',
    align === 'start' && 'hv-helptip__panel--start',
    align === 'end' && 'hv-helptip__panel--end',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span
      ref={rootRef}
      className={`hv-helptip ${className}`.trim()}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => {
        if (!pinned) setOpen(false);
      }}
    >
      <button
        type="button"
        className="hv-helptip__btn"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setPinned((prev) => {
            const next = !prev;
            setOpen(next);
            return next;
          });
        }}
        onFocus={() => setOpen(true)}
        onBlur={(e) => {
          if (!pinned && !rootRef.current?.contains(e.relatedTarget)) {
            setOpen(false);
          }
        }}
      >
        <Icon size={14} aria-hidden />
      </button>
      {open && (
        <span id={panelId} role="tooltip" className={panelCls}>
          {children || text}
        </span>
      )}
    </span>
  );
}
