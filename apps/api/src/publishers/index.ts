import type { Platform } from '@postinger/shared';
import type { SocialPublisher } from './types';
import { youtubePublisher } from './youtube';
import { instagramPublisher } from './instagram';
import { facebookPublisher } from './facebook';
import { tiktokPublisher } from './tiktok';
import { threadsPublisher } from './threads';
import { pinterestPublisher } from './pinterest';

export * from './types';

export function getPublisher(platform: Platform): SocialPublisher {
  switch (platform) {
    case 'youtube': return youtubePublisher;
    case 'instagram': return instagramPublisher;
    case 'facebook': return facebookPublisher;
    case 'tiktok': return tiktokPublisher;
    case 'threads': return threadsPublisher;
    case 'pinterest': return pinterestPublisher;
  }
}
