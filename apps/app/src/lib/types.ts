import type { PlanId, PostStatus } from '@jadwaloka/shared';

export type { PostStatus };
export type Platform = 'youtube' | 'instagram' | 'facebook' | 'tiktok' | 'threads' | 'pinterest';
export type WorkspaceRole = 'owner' | 'admin' | 'member';

export interface PostTargetAnalytics {
  views: number | null;
  impressions: number | null;
  reach: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  sync_status: 'ok' | 'pending' | 'permission_required' | 'unavailable' | 'error';
  fetched_at: string | null;
}

export interface AnalyticsOverviewResponse {
  range: '7d' | '30d' | '90d';
  from: string;
  to: string;
  totals: { publishedPosts: number; publishedTargets: number; views: number | null; impressions: number | null; reach: number | null; likes: number | null; comments: number | null; shares: number | null; saves: number | null; lastSyncedAt: string | null };
  byPlatform: Array<Record<string, number | string | null>>;
  topPosts: Array<{ post_id: string; post_target_id: string; platform: Platform; posts?: { caption?: string; scheduled_at?: string }; views: number | null; impressions: number | null; reach: number | null; likes: number | null; comments: number | null; shares: number | null; saves: number | null; [key: string]: unknown }>;
  syncHealth: { permissionRequired: number };
}

export interface Profile {
  id: string;
  email: string;
  full_name: string | null;
  role: 'user' | 'admin';
  timezone: string;
  created_at: string;
  updated_at: string;
}

export interface SocialAccount {
  id: string;
  platform: Platform;
  platform_account_id: string;
  account_name: string | null;
  avatar_url: string | null;
  status: 'pending' | 'connected' | 'expired' | 'error' | 'revoked';
  token_expires_at: string | null;
  pending_group_id?: string | null;
  daily_published_today?: number;
  daily_publish_limit?: number | null;
}

export interface PostTarget {
  id: string;
  post_id: string;
  social_account_id: string;
  platform: Platform;
  status: 'pending' | 'processing' | 'published' | 'failed' | 'cancelled' | 'paused';
  attempts: number;
  next_retry_at: string | null;
  external_post_id: string | null;
  last_error: string | null;
  published_at: string | null;
  platform_options?: Record<string, unknown>;
  social_accounts?: SocialAccount;
  post_target_analytics?: PostTargetAnalytics | null;
}

export interface Post {
  id: string;
  user_id?: string;
  caption: string;
  media_asset_ids: string[];
  scheduled_at: string | null;
  status: PostStatus;
  platform_options?: PlatformOptions;
  submitted_by?: string | null;
  submitted_at?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  rejection_reason?: string | null;
  created_at: string;
  updated_at: string;
  post_targets: PostTarget[];
}

export type PostItem = Post;

export interface WorkspaceContextInfo {
  id: string;
  name: string;
  role: WorkspaceRole;
  isReadOnly?: boolean;
}

export interface MeResponse {
  profile: Profile;
  workspace?: WorkspaceContextInfo;
}

export interface PresignResponse {
  asset: { id: string; object_key: string; content_type: string; size_bytes: number; status: string };
  uploadUrl: string;
  publicUrl: string;
  expiresIn: number;
}

export interface CaptionTemplate {
  id: string;
  user_id: string;
  title: string;
  caption: string;
  hashtags: string | null;
  created_at: string;
  updated_at: string;
}

export interface MediaAsset {
  id: string;
  user_id: string;
  object_key: string;
  content_type: string;
  size_bytes: number;
  status: 'pending' | 'attached' | 'deleting' | 'deleted';
  attached_post_id?: string | null;
  created_at: string;
  previewUrl?: string | null;
}


export interface Workspace {
  id: string;
  name: string;
  isPersonal: boolean;
  ownerUserId: string;
  role: WorkspaceRole;
  plan?: PlanId;
}

export interface WorkspaceMember {
  userId: string;
  role: WorkspaceRole;
  status: string;
  email: string | null;
  fullName: string | null;
  createdAt: string;
}

export interface WorkspaceInvitation {
  id: string;
  email: string;
  role: 'admin' | 'member';
  status: string;
  expires_at: string;
  created_at: string;
  accepted_at?: string | null;
}

export interface AgentToken {
  id: string;
  name: string;
  token_prefix: string;
  scopes: string[];
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
  created_by: string;
}

export interface OAuthGrant {
  id: string;
  client_id: string;
  client_name: string;
  scopes: string[];
  created_by: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface TikTokCreatorInfo {
  creatorNickname: string | null;
  privacyLevelOptions: string[];
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  maxVideoPostDurationSec: number;
}

export type PlatformOptions = {
  youtube?: { title: string; description?: string; privacyStatus?: 'public' | 'unlisted' | 'private'; selfDeclaredMadeForKids?: boolean; tags?: string[]; captionOverride?: string };
  tiktok?: { privacyLevel: 'PUBLIC_TO_EVERYONE' | 'MUTUAL_FOLLOW_FRIENDS' | 'FOLLOWER_OF_CREATOR' | 'SELF_ONLY'; disableComment?: boolean; disableDuet?: boolean; disableStitch?: boolean; commercialContent?: 'none' | 'your_brand' | 'branded_content' | 'both'; musicConsent?: boolean; captionOverride?: string };
  instagram?: { mode?: 'feed' | 'reel' | 'story'; altText?: string; captionOverride?: string };
  facebook?: { mode?: 'post' | 'reel' | 'story'; captionOverride?: string };
  threads?: { replyControl?: 'everyone' | 'accounts_you_follow' | 'mentioned_only'; altText?: string; topicTag?: string; captionOverride?: string };
  pinterest?: { boardId: string; link: string; title?: string; altText?: string; captionOverride?: string };
};
