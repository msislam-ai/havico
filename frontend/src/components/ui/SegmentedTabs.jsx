import { useRef } from 'react';

export default function SegmentedTabs({
  tabs = [],
  value,
  onChange,
  variant = 'pill',
  label = 'View options',
  className = '',
  ...rest
}) {
  const refs = useRef([]);
  const cls = ['hv-tabs', variant === 'underline' && 'hv-tabs--underline', className].filter(Boolean).join(' ');

  const moveFocus = (index) => {
    const next = tabs[index];
    if (!next) return;
    refs.current[index]?.focus();
    onChange?.(next.value);
  };

  const handleKeyDown = (e, index) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      moveFocus((index + 1) % tabs.length);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      moveFocus((index - 1 + tabs.length) % tabs.length);
    } else if (e.key === 'Home') {
      e.preventDefault();
      moveFocus(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      moveFocus(tabs.length - 1);
    }
  };

  return (
    <div className={cls} role="tablist" aria-label={label} {...rest}>
      {tabs.map((tab, index) => {
        const selected = tab.value === value;
        const Icon = tab.icon;
        return (
          <button
            key={tab.value}
            ref={(el) => {
              refs.current[index] = el;
            }}
            type="button"
            role="tab"
            className="hv-tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            disabled={tab.disabled}
            onClick={() => onChange?.(tab.value)}
            onKeyDown={(e) => handleKeyDown(e, index)}
          >
            {Icon && <Icon size={14} aria-hidden />}
            <span>{tab.label}</span>
            {tab.count !== undefined && tab.count !== null && (
              <span className="hv-tab__count">{tab.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
