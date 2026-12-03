import type { ComponentChildren, JSX } from 'preact';

export type ButtonVariant = 'primary' | 'violet' | 'ghost' | 'lime';

export interface ButtonProps extends JSX.HTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  type?: 'button' | 'submit' | 'reset';
  disabled?: boolean;
  children: ComponentChildren;
}

const buttonVariantStyles: Record<ButtonVariant, string> = {
  primary: 'background: var(--ink, #0b0b1a); color: #fff; border-color: transparent;',
  violet: 'background: var(--violet, #7c5cff); color: #fff; border-color: transparent;',
  ghost: 'background: #fff; color: var(--ink, #0b0b1a); border-color: var(--line, #ededf2);',
  lime: 'background: var(--lime, #c6f24e); color: #111; border-color: transparent;',
};

export function Button({
  variant = 'primary',
  type = 'button',
  disabled = false,
  className = '',
  style,
  children,
  ...rest
}: ButtonProps) {
  const baseStyle =
    'display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:10px 18px;border-radius:999px;font-weight:700;font-size:14px;border:1px solid transparent;cursor:pointer;transition:opacity 0.15s;';
  const disabledStyle = disabled ? 'opacity:0.55;cursor:not-allowed;' : '';
  const mergedStyle = `${baseStyle}${buttonVariantStyles[variant]}${disabledStyle}${typeof style === 'string' ? style : ''}`;

  return (
    <button
      type={type}
      disabled={disabled}
      className={className}
      style={mergedStyle}
      {...rest}
    >
      {children}
    </button>
  );
}

export interface CardProps extends JSX.HTMLAttributes<HTMLDivElement> {
  children: ComponentChildren;
}

export function Card({ className = '', style, children, ...rest }: CardProps) {
  const baseStyle =
    'background:var(--card,#fff);border:1px solid var(--line,#ededf2);border-radius:var(--radius,20px);padding:20px;';
  const mergedStyle = `${baseStyle}${typeof style === 'string' ? style : ''}`;
  return (
    <div className={className} style={mergedStyle} {...rest}>
      {children}
    </div>
  );
}

export type BadgeTone = 'neutral' | 'violet' | 'success' | 'warning' | 'danger';

export interface BadgeProps extends JSX.HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  children: ComponentChildren;
}

const badgeToneStyles: Record<BadgeTone, string> = {
  neutral: 'background:#f4f4f8;color:var(--ink,#0b0b1a);border-color:var(--line,#ededf2);',
  violet: 'background:#efeaff;color:#5b3df5;border-color:#d9ccff;',
  success: 'background:#eefce8;color:#1f6e1a;border-color:#c9efc0;',
  warning: 'background:#fff7e0;color:#8a5a00;border-color:#ffe4a3;',
  danger: 'background:#ffecec;color:#b42318;border-color:#ffc9c9;',
};

export function Badge({ tone = 'neutral', className = '', style, children, ...rest }: BadgeProps) {
  const baseStyle =
    'display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;border:1px solid transparent;';
  const mergedStyle = `${baseStyle}${badgeToneStyles[tone]}${typeof style === 'string' ? style : ''}`;
  return (
    <span className={className} style={mergedStyle} {...rest}>
      {children}
    </span>
  );
}

export type AlertTone = 'info' | 'success' | 'warning' | 'error';

export interface AlertProps extends JSX.HTMLAttributes<HTMLDivElement> {
  tone?: AlertTone;
  children: ComponentChildren;
}

const alertToneStyles: Record<AlertTone, string> = {
  info: 'background:#f4f1ff;color:#3d2899;border-color:#d8ccff;',
  success: 'background:#eefce8;color:#1f6e1a;border-color:#c9efc0;',
  warning: 'background:#fff7e0;color:#8a5a00;border-color:#ffe4a3;',
  error: 'background:#ffecec;color:#b42318;border-color:#ffc9c9;',
};

export function Alert({ tone = 'info', className = '', style, children, ...rest }: AlertProps) {
  const baseStyle =
    'padding:12px 16px;border-radius:12px;font-size:14px;font-weight:600;border:1px solid transparent;';
  const mergedStyle = `${baseStyle}${alertToneStyles[tone]}${typeof style === 'string' ? style : ''}`;
  return (
    <div role="alert" className={className} style={mergedStyle} {...rest}>
      {children}
    </div>
  );
}
