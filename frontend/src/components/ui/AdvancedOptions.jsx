import { useEffect, useId, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

/**
 * Progressive disclosure section for less frequently used form fields.
 * Keeps creation fast while keeping every saved field easy to view and edit.
 */
export default function AdvancedOptions({
  label = 'Advanced options',
  summary,
  defaultOpen = false,
  className = '',
  children,
}) {
  const [open, setOpen] = useState(Boolean(defaultOpen));
  const panelId = useId();

  useEffect(() => {
    setOpen(Boolean(defaultOpen));
  }, [defaultOpen]);

  return (
    <div className={`hv-advanced ${open ? 'is-open' : ''} ${className}`.trim()}>
      <button
        type="button"
        className="hv-advanced__toggle"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="hv-advanced__label">
          {open ? <ChevronDown size={15} aria-hidden /> : <ChevronRight size={15} aria-hidden />}
          <span>{label}</span>
        </span>
        {summary && <span className="hv-advanced__summary">{summary}</span>}
      </button>
      {open && (
        <div id={panelId} className="hv-advanced__body">
          {children}
        </div>
      )}
    </div>
  );
}
