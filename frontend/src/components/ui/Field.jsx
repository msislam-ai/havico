import { forwardRef, useId } from 'react';

/** Labelled form control. `as` can be 'input' | 'select' | 'textarea'. Works with react-hook-form's register(). */
const Field = forwardRef(function Field({ label, error, hint, as = 'input', className = '', children, ...rest }, ref) {
  const id = useId();
  const describedBy = error ? `${id}-err` : hint ? `${id}-hint` : undefined;
  const Control = as;
  return (
    <div className={`hv-field ${error ? 'hv-field--invalid' : ''} ${className}`}>
      {label && (
        <label className="hv-field__label" htmlFor={id}>
          {label}
        </label>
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
