import { useState } from 'preact/hooks';
import { EyeIcon, EyeOffIcon, LockIcon } from './AuthIcons';

interface PasswordInputProps {
  id?: string;
  name: string;
  autocomplete: string;
  value: string;
  onInput: (value: string) => void;
  placeholder: string;
  disabled?: boolean;
  required?: boolean;
  minLength?: number;
}

/**
 * Password field with leading lock icon and accessible show/hide toggle.
 * Toggle uses type="button" so pressing Enter submits the parent form.
 */
export function PasswordInput({
  id,
  name,
  autocomplete,
  value,
  onInput,
  placeholder,
  disabled = false,
  required = false,
  minLength,
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);

  return (
    <div class="auth-input-wrap">
      <span class="auth-input-icon" aria-hidden="true">
        <LockIcon />
      </span>
      <input
        id={id}
        class="auth-input has-icon has-toggle"
        type={visible ? 'text' : 'password'}
        name={name}
        autocomplete={autocomplete}
        minLength={minLength}
        value={value}
        onInput={(e) => onInput((e.target as HTMLInputElement).value)}
        placeholder={placeholder}
        disabled={disabled}
        required={required}
      />
      <button
        type="button"
        class="auth-password-toggle"
        aria-label={visible ? 'Sembunyikan password' : 'Tampilkan password'}
        aria-pressed={visible}
        disabled={disabled}
        onClick={() => setVisible((prev) => !prev)}
      >
        {visible ? <EyeOffIcon /> : <EyeIcon />}
      </button>
    </div>
  );
}
