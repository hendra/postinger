export type Platform = 'youtube' | 'instagram' | 'facebook' | 'tiktok';

export type ProfileRole = 'user' | 'admin';

export type SocialAccountStatus = 'connected' | 'expired' | 'revoked' | 'error';

export type MediaAssetStatus = 'pending' | 'uploaded' | 'deleted';

export type PostStatus =
  | 'scheduled'
  | 'processing'
  | 'published'
  | 'partial_failed'
  | 'failed'
  | 'cancelled';

export type PostTargetStatus = 'pending' | 'processing' | 'published' | 'failed' | 'cancelled';

export interface AdminStats {
  total_users: number;
  total_posts: number;
  scheduled_posts: number;
  published_posts: number;
  failed_posts: number;
  total_social_accounts: number;
  total_subscribers: number;
  emails_sent_30d: number;
}

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          email: string;
          full_name: string | null;
          role: ProfileRole;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          email: string;
          full_name?: string | null;
          role?: ProfileRole;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          email?: string;
          full_name?: string | null;
          role?: ProfileRole;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      social_accounts: {
        Row: {
          id: string;
          user_id: string;
          platform: Platform;
          platform_account_id: string;
          account_name: string;
          avatar_url: string | null;
          status: SocialAccountStatus;
          encrypted_access_token: string;
          encrypted_refresh_token: string | null;
          token_expires_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          platform: Platform;
          platform_account_id: string;
          account_name: string;
          avatar_url?: string | null;
          status?: SocialAccountStatus;
          encrypted_access_token: string;
          encrypted_refresh_token?: string | null;
          token_expires_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          platform?: Platform;
          platform_account_id?: string;
          account_name?: string;
          avatar_url?: string | null;
          status?: SocialAccountStatus;
          encrypted_access_token?: string;
          encrypted_refresh_token?: string | null;
          token_expires_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      media_assets: {
        Row: {
          id: string;
          user_id: string;
          object_key: string;
          content_type: string;
          size_bytes: number;
          status: MediaAssetStatus;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          object_key: string;
          content_type: string;
          size_bytes: number;
          status?: MediaAssetStatus;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          object_key?: string;
          content_type?: string;
          size_bytes?: number;
          status?: MediaAssetStatus;
          created_at?: string;
        };
        Relationships: [];
      };
      posts: {
        Row: {
          id: string;
          user_id: string;
          caption: string;
          media_asset_ids: string[];
          scheduled_at: string;
          status: PostStatus;
          locked_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          caption?: string;
          media_asset_ids?: string[];
          scheduled_at: string;
          status?: PostStatus;
          locked_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          caption?: string;
          media_asset_ids?: string[];
          scheduled_at?: string;
          status?: PostStatus;
          locked_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      post_targets: {
        Row: {
          id: string;
          post_id: string;
          user_id: string;
          social_account_id: string;
          platform: Platform;
          status: PostTargetStatus;
          attempts: number;
          next_retry_at: string | null;
          external_post_id: string | null;
          last_error: string | null;
          published_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          post_id: string;
          user_id: string;
          social_account_id: string;
          platform: Platform;
          status?: PostTargetStatus;
          attempts?: number;
          next_retry_at?: string | null;
          external_post_id?: string | null;
          last_error?: string | null;
          published_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          post_id?: string;
          user_id?: string;
          social_account_id?: string;
          platform?: Platform;
          status?: PostTargetStatus;
          attempts?: number;
          next_retry_at?: string | null;
          external_post_id?: string | null;
          last_error?: string | null;
          published_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      publish_logs: {
        Row: {
          id: string;
          post_id: string;
          post_target_id: string;
          platform: string;
          status: 'success' | 'failed';
          attempt: number;
          response_code: number | null;
          error_message: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          post_id: string;
          post_target_id: string;
          platform: string;
          status: 'success' | 'failed';
          attempt: number;
          response_code?: number | null;
          error_message?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          post_id?: string;
          post_target_id?: string;
          platform?: string;
          status?: 'success' | 'failed';
          attempt?: number;
          response_code?: number | null;
          error_message?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      email_logs: {
        Row: {
          id: string;
          recipient: string;
          template_name: string;
          subject: string;
          status: 'sent' | 'failed';
          provider_message_id: string | null;
          error_message: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          recipient: string;
          template_name: string;
          subject: string;
          status: 'sent' | 'failed';
          provider_message_id?: string | null;
          error_message?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          recipient?: string;
          template_name?: string;
          subject?: string;
          status?: 'sent' | 'failed';
          provider_message_id?: string | null;
          error_message?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      newsletter_subscribers: {
        Row: {
          id: string;
          email: string;
          source: string;
          status: 'subscribed' | 'unsubscribed';
          created_at: string;
        };
        Insert: {
          id?: string;
          email: string;
          source?: string;
          status?: 'subscribed' | 'unsubscribed';
          created_at?: string;
        };
        Update: {
          id?: string;
          email?: string;
          source?: string;
          status?: 'subscribed' | 'unsubscribed';
          created_at?: string;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      claim_due_posts: {
        Args: { p_limit?: number };
        Returns: Database['public']['Tables']['posts']['Row'][];
      };
      get_admin_stats: {
        Args: Record<string, never>;
        Returns: AdminStats;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}
