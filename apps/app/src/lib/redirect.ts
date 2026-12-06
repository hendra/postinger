/**
 * Sanitizes a post-login redirect target to prevent open redirects.
 * Allows only relative paths starting with `/` (not `//` or `/\`) with no control characters.
 */
export function sanitizeRelativeRedirect(value: string | null): string {
  if (!value) return '/';
  if (!value.startsWith('/')) return '/';
  if (value.startsWith('//') || value.startsWith('/\\')) return '/';
  if (/[\u0000-\u001f\u007f]/.test(value)) return '/';
  return value;
}
