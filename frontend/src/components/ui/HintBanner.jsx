import { useState } from 'react';
import { Lightbulb, X } from 'lucide-react';
import Button from './Button';
import { dismissHint, isHintDismissed } from '../../utils/hints';

export default function HintBanner({
  id,
  title,
  text,
  icon: Icon = Lightbulb,
  action,
  onDismiss,
  className = '',
  children,
}) {
  const [dismissed, setDismissed] = useState(() => isHintDismissed(id));

  if (dismissed) return null;

  const handleDismiss = () => {
    if (id) dismissHint(id);
    setDismissed(true);
    onDismiss?.();
  };

  return (
    <div className={`hv-hint-banner ${className}`.trim()} role="note">
      <Icon size={16} className="hv-hint-banner__icon" aria-hidden />
      <div className="hv-hint-banner__content">
        {title && <strong className="hv-hint-banner__title">{title}</strong>}
        {(text || children) && <div className="hv-hint-banner__text">{children || text}</div>}
        {action && <div>{action}</div>}
      </div>
      <Button
        variant="ghost"
        size="sm"
        icon={X}
        iconOnly
        className="hv-hint-banner__dismiss"
        aria-label="Dismiss tip"
        onClick={handleDismiss}
      />
    </div>
  );
}
