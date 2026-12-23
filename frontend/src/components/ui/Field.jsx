import { forwardRef, useId } from 'react';
import HelpTip from './HelpTip';

/** Labelled form control. `as` can be 'input' | 'select' | 'textarea'. Works with react-hook-form's register(). */
const Field = forwardRef(function Field(
  { label, error, hint, help, as = 'input', className = '', id: idProp, children, ...rest },
  ref
) {
  const autoId = useId();
  const id = idProp || autoId;
  const describedBy = error ? `${id}-err` : hint ? `${id}-hint` : undefined;
  const Control = as;
  return (
    <div className={`hv-field ${error ? 'hv-field--invalid' : ''} ${className}`.trim()}>
      {label && (
        <div className="hv-field__label-row">
          <label className="hv-field__label" htmlFor={id}>
            {label}
          </label>
          {help && <HelpTip text={help} label={`About ${label}`} align="start" />}
        </div>
      )}
      <Control
        id={id}
        ref={ref}
        className={`hv-${as}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        {...rest}
      >
        {children}
      </Control>
      {error ? (
        <span id={`${id}-err`} className="hv-field__error" role="alert">
          {error}
        </span>
      ) : (
        hint && (
          <span id={`${id}-hint`} className="hv-field__hint">
            {hint}
          </span>
        )
      )}
    </div>
  );
});

export default Field;
