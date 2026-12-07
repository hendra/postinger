import type { ComponentChildren } from 'preact';
import type { Platform } from '../lib/types';
import { PLATFORM_META, SOCIAL_PLATFORMS } from './social-platforms';

export { PLATFORM_META, SOCIAL_PLATFORMS } from './social-platforms';

type SocialIconProps = {
  platform: Platform | string;
  size?: number;
  variant?: 'plain' | 'badge';
  label?: string;
};

function brandGlyph(platform: string): ComponentChildren {
  switch (platform) {
    case 'youtube':
      return (
        <>
          <rect x="2" y="5" width="20" height="14" rx="4" fill="currentColor" opacity="0.14" stroke="currentColor" stroke-width="1.6" />
          <path d="m10 9.2 5.2 2.8-5.2 2.8Z" fill="currentColor" />
        </>
      );
    case 'instagram':
      return (
        <>
          <rect x="3" y="3" width="18" height="18" rx="5" stroke="currentColor" stroke-width="1.8" fill="none" />
          <circle cx="12" cy="12" r="4" stroke="currentColor" stroke-width="1.8" fill="none" />
          <circle cx="17.2" cy="6.8" r="1.2" fill="currentColor" />
        </>
      );
    case 'facebook':
      return (
        <>
          <circle cx="12" cy="12" r="9.5" stroke="currentColor" stroke-width="1.7" fill="none" />
          <path d="M13.5 21v-7.5h2.3l.4-2.8h-2.7V9c0-.8.3-1.4 1.4-1.4h1.4V5.1c-.3 0-1.1-.1-2.1-.1-2.1 0-3.5 1.3-3.5 3.6v2.1H8.4v2.8h2.3V21" fill="currentColor" />
        </>
      );
    case 'threads':
      return (
        <>
          <path
            d="M16.8 11.7c-.2-3-2-4.6-4.7-4.6-2.9 0-4.9 2.1-4.9 5s2 5 5 5c1.8 0 3.2-.6 4.1-1.7"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            fill="none"
          />
          <path
            d="M14.2 12.1c0 1.4-.9 2.3-2.2 2.3-1.2 0-2-.8-2-1.9 0-1.2.9-2 2.2-2 1.2 0 2 .6 2 1.6Zm0 0v.9c0 1.2.7 1.9 1.7 1.9 1.2 0 2.1-1.1 2.1-3.1 0-3.6-2.6-6.3-6.2-6.3-3.7 0-6.5 2.8-6.5 6.5s2.8 6.5 6.5 6.5c1.8 0 3.4-.6 4.5-1.6"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            fill="none"
          />
        </>
      );
    case 'pinterest':
      return (
        <>
          <circle cx="12" cy="12" r="9.5" stroke="currentColor" stroke-width="1.7" fill="none" />
          <path
            d="M10.8 15.2 9.7 20m1.1-4.8c.5.4 1.1.6 1.8.6 2.5 0 4.2-2 4.2-4.7 0-2.5-1.9-4.3-4.6-4.3-3 0-4.8 1.9-4.8 4.4 0 1.1.4 2.1 1.2 2.5"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
            fill="none"
          />
        </>
      );
    default:
      return <circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="1.8" fill="none" />;
  }
}

export function SocialIcon({ platform, size = 16, variant = 'plain', label }: SocialIconProps) {
  const meta = (platform in PLATFORM_META)
    ? PLATFORM_META[platform as Platform]
    : { label: platform, color: '#64748B', bg: '#F1F5F9' };

  const svg = (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden={label ? undefined : 'true'}
      role={label ? 'img' : undefined}
      aria-label={label}
      focusable="false"
      style={`color:${meta.color};flex-shrink:0`}
    >
      {platform === 'tiktok' ? (
        <>
          <path
            d="M14.5 4v10.2a3.6 3.6 0 1 1-2.5-3.4"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
          <path
            d="M14.5 4c.4 2.3 2 3.9 4.5 4.2"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </>
      ) : brandGlyph(platform)}
    </svg>
  );

  if (variant === 'badge') {
    return (
      <span
        class="social-badge"
        style={`background:${meta.bg};color:${meta.color}`}
        title={meta.label}
      >
        {svg}
      </span>
    );
  }

  return svg;
}
