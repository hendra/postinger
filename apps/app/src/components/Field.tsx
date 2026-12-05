import type { ComponentChildren } from 'preact';

/**
 * One required-field pattern for the whole app: a visible asterisk for sighted
 * users plus a visually hidden explanation for screen readers.
 */
export function RequiredMark() {
  return (
    <>
      <span class="req" aria-hidden="true">*</span>
      <span class="sr-only"> (wajib diisi)</span>
    </>
  );
}

interface FieldProps {
  label: string;
  required?: boolean;
  hint?: string;
  error?: string;
  children: ComponentChildren;
}

/**
 * Label + control + helper/error text, so labels, asterisks and messages line
 * up consistently across the auth forms and the composer.
 */
export function Field({ label, required = false, hint, error, children }: FieldProps) {
  return (
    <label class={`field${error ? ' has-error' : ''}`}>
      <span class="field-label">
        {label}
        {required && <> <RequiredMark /></>}
      </span>
      {children}
      {hint && <span class="field-hint">{hint}</span>}
      {error && <span class="field-error" role="alert">{error}</span>}
    </label>
  );
}
