import type { ComponentChildren } from 'preact';
import type { IconName } from './icon-names';

type IconProps = {
  name: IconName;
  size?: number;
  strokeWidth?: number;
  label?: string;
};

function iconShape(name: IconName): ComponentChildren {
  switch (name) {
    case 'home':
      return <><path d="m3 10 9-7 9 7" /><path d="M5 9.5V21h14V9.5" /><path d="M9 21v-7h6v7" /></>;
    case 'calendar':
      return <><rect x="3" y="4.5" width="18" height="17" rx="2" /><path d="M16 2.5v4M8 2.5v4M3 9.5h18" /></>;
    case 'analytics':
      return <><path d="M4 19V5M4 19h17" /><path d="m7 15 3-4 3 2 5-7" /></>;
    case 'composer':
      return <><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z" /></>;
    case 'media':
      return <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="8.5" cy="9" r="1.5" /><path d="m21 15-4.5-4.5L8 19" /></>;
    case 'accounts':
      return <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>;
    case 'settings':
      return <><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1" /><circle cx="12" cy="12" r="4" /></>;
    case 'logout':
      return <><path d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5" /><path d="m15 16 4-4-4-4M19 12H9" /></>;
    case 'plus':
      return <><path d="M12 5v14M5 12h14" /></>;
    case 'menu':
      return <><path d="M4 7h16M4 12h16M4 17h16" /></>;
    case 'close':
      return <><path d="m6 6 12 12M18 6 6 18" /></>;
    case 'check':
      return <path d="m5 12 4 4L19 6" />;
    case 'upload':
      return <><path d="M12 15V4M7 9l5-5 5 5" /><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" /></>;
    case 'clock':
      return <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>;
    case 'alert':
      return <><circle cx="12" cy="12" r="9" /><path d="M12 8v4M12 16h.01" /></>;
    case 'chevron-left':
      return <path d="m15 18-6-6 6-6" />;
    case 'chevron-right':
      return <path d="m9 18 6-6-6-6" />;
    case 'external-link':
      return <><path d="M15 3h6v6M10 14 21 3" /><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /></>;
    case 'sparkles':
      return <><path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9Z" /><path d="M19 3v3M20.5 4.5h-3" /></>;
  }
}

export function Icon({ name, size = 18, strokeWidth = 1.8, label }: IconProps) {
  const titleId = label ? `icon-${name}-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : undefined;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width={strokeWidth}
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden={label ? undefined : 'true'}
      aria-labelledby={titleId}
      role={label ? 'img' : undefined}
      focusable="false"
    >
      {label ? <title id={titleId}>{label}</title> : null}
      {iconShape(name)}
    </svg>
  );
}
