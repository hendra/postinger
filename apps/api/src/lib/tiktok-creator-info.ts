import { MESSAGES_ID } from '@postinger/shared';

export type TikTokCreatorConstraints = {
  creatorNickname: string | null;
  privacyLevelOptions: string[];
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  maxVideoPostDurationSec: number;
};

export function normalizeTikTokCreatorInfo(data: any): TikTokCreatorConstraints {
  return {
    creatorNickname: data?.creator_nickname ?? null,
    privacyLevelOptions: Array.isArray(data?.privacy_level_options) ? data.privacy_level_options.filter((v: unknown) => typeof v === 'string') : [],
    commentDisabled: Boolean(data?.comment_disabled),
    duetDisabled: Boolean(data?.duet_disabled),
    stitchDisabled: Boolean(data?.stitch_disabled),
    maxVideoPostDurationSec: typeof data?.max_video_post_duration_sec === 'number' ? data.max_video_post_duration_sec : 600,
  };
}

export async function fetchTikTokCreatorInfo(accessToken: string): Promise<TikTokCreatorConstraints> {
  const res = await fetch('https://open.tiktokapis.com/v2/post/publish/creator_info/query/', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
    },
  });
  const body = await res.json().catch(() => ({} as any)) as any;
  if (!res.ok || body?.error?.code !== 'ok') {
    throw new Error(MESSAGES_ID.OAUTH_FAILED);
  }
  return normalizeTikTokCreatorInfo(body?.data ?? {});
}

export function validateTikTokCreatorConstraints(
  opts: { privacyLevel?: string; disableComment?: boolean; disableDuet?: boolean; disableStitch?: boolean },
  creator: TikTokCreatorConstraints,
  mediaDurationSeconds?: number,
): string | null {
  if (opts.privacyLevel && creator.privacyLevelOptions.length > 0 && !creator.privacyLevelOptions.includes(opts.privacyLevel)) {
    return MESSAGES_ID.TIKTOK_PRIVACY_REQUIRED;
  }
  if (creator.commentDisabled && opts.disableComment !== true) {
    return MESSAGES_ID.INVALID_INPUT;
  }
  if (creator.duetDisabled && opts.disableDuet !== true) {
    return MESSAGES_ID.INVALID_INPUT;
  }
  if (creator.stitchDisabled && opts.disableStitch !== true) {
    return MESSAGES_ID.INVALID_INPUT;
  }
  if (typeof mediaDurationSeconds === 'number') {
    // Approved product scope caps TikTok at 10 minutes even when the creator
    // account allows longer uploads. Use the stricter of the two limits.
    const productMax = 600;
    const effectiveMax = Math.min(creator.maxVideoPostDurationSec, productMax);
    if (mediaDurationSeconds > effectiveMax) {
      return MESSAGES_ID.TIKTOK_VIDEO_DURATION_INVALID;
    }
  }
  return null;
}
