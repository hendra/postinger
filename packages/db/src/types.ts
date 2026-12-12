export type Platform = 'youtube' | 'instagram' | 'facebook' | 'tiktok' | 'threads' | 'pinterest';

export type ProfileRole = 'user' | 'admin';

export type WorkspacePlan = 'free' | 'plus' | 'pro' | 'standard';

export type WorkspacePlanStatus = 'active' | 'trialing' | 'expired';

export type SocialAccountStatus = 'connected' | 'expired' | 'revoked' | 'error' | 'pending';

export type MediaAssetStatus = 'pending' | 'attached' | 'deleting' | 'deleted';

export type PostStatus =
  | 'draft'
  | 'pending_approval'
  | 'scheduled'
  | 'processing'
  | 'published'
  | 'partial_failed'
  | 'failed'
  | 'cancelled';

export type PostTargetStatus = 'pending' | 'processing' | 'published' | 'failed' | 'cancelled' | 'paused';

export interface AdminStats {
  total_users: number;
  total_posts: number;
  draft_posts: number;
  pending_approval_posts: number;
  scheduled_posts: number;
  published_posts: number;
  failed_posts: number;
  total_social_accounts: number;
  total_subscribers: number;
  emails_sent_30d: number;
}

export interface AdminPublisherHealth {
  pending_due_targets: number;
  stale_processing_targets: number;
  failed_targets: number;
  published_24h: number;
  failed_24h: number;
  failed_by_platform: Partial<Record<Platform, number>>;
}

export interface AdminPostIdRow {
  post_id: string | null;
  total_count: number;
}

export interface FinalizePostResult {
  status: PostStatus;
  terminal: boolean;
  transitioned: boolean;
  media_asset_ids: string[];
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
          timezone: string;
          active_workspace_id: string | null;
          trial_used_plans: string[];
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          email: string;
          full_name?: string | null;
          role?: ProfileRole;
          timezone?: string;
          active_workspace_id?: string | null;
          trial_used_plans?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          email?: string;
          full_name?: string | null;
          role?: ProfileRole;
          timezone?: string;
          active_workspace_id?: string | null;
          trial_used_plans?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      caption_templates: {
        Row: {
          id: string;
          user_id: string;
          workspace_id: string;
          title: string;
          caption: string;
          hashtags: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          workspace_id: string;
          title: string;
          caption: string;
          hashtags?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          workspace_id?: string;
          title?: string;
          caption?: string;
          hashtags?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      social_accounts: {
        Row: {
          id: string;
          user_id: string;
          workspace_id: string;
          platform: Platform;
          platform_account_id: string;
          account_name: string;
          avatar_url: string | null;
          status: SocialAccountStatus;
          encrypted_access_token: string | null;
          encrypted_refresh_token: string | null;
          token_expires_at: string | null;
          pending_group_id: string | null;
          provider_app: string | null;
          provider_authorizing_user_id: string | null;
          last_auth_verified_at: string | null;
          auth_verification_next_at: string | null;
          auth_verification_fail_count: number;
          revoked_at: string | null;
          revocation_source: string | null;
          deletion_deadline_at: string | null;
          deletion_completed_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          workspace_id: string;
          platform: Platform;
          platform_account_id: string;
          account_name: string;
          avatar_url?: string | null;
          status?: SocialAccountStatus;
          encrypted_access_token?: string | null;
          encrypted_refresh_token?: string | null;
          token_expires_at?: string | null;
          pending_group_id?: string | null;
          provider_app?: string | null;
          provider_authorizing_user_id?: string | null;
          last_auth_verified_at?: string | null;
          auth_verification_next_at?: string | null;
          auth_verification_fail_count?: number;
          revoked_at?: string | null;
          revocation_source?: string | null;
          deletion_deadline_at?: string | null;
          deletion_completed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          workspace_id?: string;
          platform?: Platform;
          platform_account_id?: string;
          account_name?: string;
          avatar_url?: string | null;
          status?: SocialAccountStatus;
          encrypted_access_token?: string | null;
          encrypted_refresh_token?: string | null;
          token_expires_at?: string | null;
          pending_group_id?: string | null;
          provider_app?: string | null;
          provider_authorizing_user_id?: string | null;
          last_auth_verified_at?: string | null;
          auth_verification_next_at?: string | null;
          auth_verification_fail_count?: number;
          revoked_at?: string | null;
          revocation_source?: string | null;
          deletion_deadline_at?: string | null;
          deletion_completed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      media_assets: {
        Row: {
          id: string;
          user_id: string;
          workspace_id: string;
          object_key: string;
          content_type: string;
          size_bytes: number;
          status: MediaAssetStatus;
          attached_post_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          workspace_id: string;
          object_key: string;
          content_type: string;
          size_bytes: number;
          status?: MediaAssetStatus;
          attached_post_id?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          workspace_id?: string;
          object_key?: string;
          content_type?: string;
          size_bytes?: number;
          status?: MediaAssetStatus;
          attached_post_id?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      posts: {
        Row: {
          id: string;
          user_id: string;
          workspace_id: string;
          caption: string;
          media_asset_ids: string[];
          scheduled_at: string | null;
          daily_quota_usage_date: string | null;
          status: PostStatus;
          platform_options: Record<string, unknown>;
          submitted_by: string | null;
          submitted_at: string | null;
          reviewed_by: string | null;
          reviewed_at: string | null;
          rejection_reason: string | null;
          locked_at: string | null;
          created_at: string;
          updated_at: string;
          finalized_at: string | null;
          failure_notified_at: string | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          workspace_id: string;
          caption?: string;
          media_asset_ids?: string[];
          scheduled_at?: string | null;
          daily_quota_usage_date?: string | null;
          status?: PostStatus;
          platform_options?: Record<string, unknown>;
          submitted_by?: string | null;
          submitted_at?: string | null;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          rejection_reason?: string | null;
          locked_at?: string | null;
          created_at?: string;
          updated_at?: string;
          finalized_at?: string | null;
          failure_notified_at?: string | null;
        };
        Update: {
          id?: string;
          user_id?: string;
          workspace_id?: string;
          caption?: string;
          media_asset_ids?: string[];
          scheduled_at?: string | null;
          daily_quota_usage_date?: string | null;
          status?: PostStatus;
          platform_options?: Record<string, unknown>;
          submitted_by?: string | null;
          submitted_at?: string | null;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          rejection_reason?: string | null;
          locked_at?: string | null;
          created_at?: string;
          updated_at?: string;
          finalized_at?: string | null;
          failure_notified_at?: string | null;
        };
        Relationships: [];
      };
      post_targets: {
        Row: {
          id: string;
          post_id: string;
          user_id: string;
          workspace_id: string;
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
          platform_options: Record<string, unknown>;
          locked_at: string | null;
          provider_started_at: string | null;
          claim_token: string | null;
          daily_slot_day_utc: string | null;
          ambiguous_outcome: boolean;
        };
        Insert: {
          id?: string;
          post_id: string;
          user_id: string;
          workspace_id: string;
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
          platform_options?: Record<string, unknown>;
          locked_at?: string | null;
          provider_started_at?: string | null;
          claim_token?: string | null;
          daily_slot_day_utc?: string | null;
          ambiguous_outcome?: boolean;
        };
        Update: {
          id?: string;
          post_id?: string;
          user_id?: string;
          workspace_id?: string;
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
          platform_options?: Record<string, unknown>;
          locked_at?: string | null;
          provider_started_at?: string | null;
          claim_token?: string | null;
          daily_slot_day_utc?: string | null;
          ambiguous_outcome?: boolean;
        };
        Relationships: [];
      };
      post_target_analytics: {
        Row: {
          post_target_id: string;
          post_id: string;
          workspace_id: string;
          social_account_id: string;
          platform: Platform;
          views: number | null;
          impressions: number | null;
          reach: number | null;
          likes: number | null;
          comments: number | null;
          shares: number | null;
          saves: number | null;
          raw_metrics: Record<string, unknown>;
          sync_status: 'ok' | 'pending' | 'permission_required' | 'unavailable' | 'error';
          last_error: string | null;
          fetched_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          post_target_id: string;
          post_id: string;
          workspace_id: string;
          social_account_id: string;
          platform: Platform;
          views?: number | null;
          impressions?: number | null;
          reach?: number | null;
          likes?: number | null;
          comments?: number | null;
          shares?: number | null;
          saves?: number | null;
          raw_metrics?: Record<string, unknown>;
          sync_status?: 'ok' | 'pending' | 'permission_required' | 'unavailable' | 'error';
          last_error?: string | null;
          fetched_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          post_target_id?: string;
          post_id?: string;
          workspace_id?: string;
          social_account_id?: string;
          platform?: Platform;
          views?: number | null;
          impressions?: number | null;
          reach?: number | null;
          likes?: number | null;
          comments?: number | null;
          shares?: number | null;
          saves?: number | null;
          raw_metrics?: Record<string, unknown>;
          sync_status?: 'ok' | 'pending' | 'permission_required' | 'unavailable' | 'error';
          last_error?: string | null;
          fetched_at?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      publish_logs: {
        Row: {
          id: string;
          workspace_id: string;
          post_id: string;
          post_target_id: string;
          platform: string;
          status: 'success' | 'failed' | 'deferred';
          attempt: number;
          response_code: number | null;
          error_message: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          workspace_id: string;
          post_id: string;
          post_target_id: string;
          platform: string;
          status: 'success' | 'failed' | 'deferred';
          attempt: number;
          response_code?: number | null;
          error_message?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          workspace_id?: string;
          post_id?: string;
          post_target_id?: string;
          platform?: string;
          status?: 'success' | 'failed' | 'deferred';
          attempt?: number;
          response_code?: number | null;
          error_message?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      bulk_imports: {
        Row: {
          id: string;
          user_id: string;
          workspace_id: string;
          idempotency_key: string;
          file_name: string;
          file_hash: string;
          status: 'processing' | 'completed' | 'completed_with_errors' | 'failed';
          total_rows: number;
          created_count: number;
          failed_count: number;
          duplicate_count: number;
          error_summary: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          workspace_id: string;
          idempotency_key: string;
          file_name: string;
          file_hash: string;
          status?: 'processing' | 'completed' | 'completed_with_errors' | 'failed';
          total_rows?: number;
          created_count?: number;
          failed_count?: number;
          duplicate_count?: number;
          error_summary?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          workspace_id?: string;
          idempotency_key?: string;
          file_name?: string;
          file_hash?: string;
          status?: 'processing' | 'completed' | 'completed_with_errors' | 'failed';
          total_rows?: number;
          created_count?: number;
          failed_count?: number;
          duplicate_count?: number;
          error_summary?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      bulk_import_rows: {
        Row: {
          id: string;
          import_id: string;
          user_id: string;
          workspace_id: string;
          row_number: number;
          row_key: string;
          status: 'created' | 'rejected' | 'duplicate' | 'failed';
          post_id: string | null;
          error_message: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          import_id: string;
          user_id: string;
          workspace_id: string;
          row_number: number;
          row_key: string;
          status: 'created' | 'rejected' | 'duplicate' | 'failed';
          post_id?: string | null;
          error_message?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          import_id?: string;
          user_id?: string;
          workspace_id?: string;
          row_number?: number;
          row_key?: string;
          status?: 'created' | 'rejected' | 'duplicate' | 'failed';
          post_id?: string | null;
          error_message?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };

      billing_accounts: {
        Row: {
          id: string;
          owner_user_id: string;
          plan: WorkspacePlan;
          plan_status: WorkspacePlanStatus;
          trial_started_at: string | null;
          trial_ends_at: string | null;
          plan_expires_at: string | null;
          trial_used_plans: string[];
          billing_mode: 'manual' | 'automatic';
          billing_interval: 'monthly' | 'yearly' | null;
          current_period_start: string | null;
          current_period_end: string | null;
          next_billing_at: string | null;
          cancel_at_period_end: boolean;
          grace_period_ends_at: string | null;
          pending_downgrade_plan: WorkspacePlan | null;
          scheduled_plan_id: 'free' | 'plus' | 'pro' | null;
          provider: string | null;
          provider_customer_id: string | null;
          provider_subscription_id: string | null;
          last_payment_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          owner_user_id: string;
          plan?: WorkspacePlan;
          plan_status?: WorkspacePlanStatus;
          trial_started_at?: string | null;
          trial_ends_at?: string | null;
          plan_expires_at?: string | null;
          trial_used_plans?: string[];
          billing_mode?: 'manual' | 'automatic';
          billing_interval?: 'monthly' | 'yearly' | null;
          current_period_start?: string | null;
          current_period_end?: string | null;
          next_billing_at?: string | null;
          cancel_at_period_end?: boolean;
          grace_period_ends_at?: string | null;
          pending_downgrade_plan?: WorkspacePlan | null;
          scheduled_plan_id?: 'free' | 'plus' | 'pro' | null;
          provider?: string | null;
          provider_customer_id?: string | null;
          provider_subscription_id?: string | null;
          last_payment_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          owner_user_id?: string;
          plan?: WorkspacePlan;
          plan_status?: WorkspacePlanStatus;
          trial_started_at?: string | null;
          trial_ends_at?: string | null;
          plan_expires_at?: string | null;
          trial_used_plans?: string[];
          billing_mode?: 'manual' | 'automatic';
          billing_interval?: 'monthly' | 'yearly' | null;
          current_period_start?: string | null;
          current_period_end?: string | null;
          next_billing_at?: string | null;
          cancel_at_period_end?: boolean;
          grace_period_ends_at?: string | null;
          pending_downgrade_plan?: WorkspacePlan | null;
          scheduled_plan_id?: 'free' | 'plus' | 'pro' | null;
          provider?: string | null;
          provider_customer_id?: string | null;
          provider_subscription_id?: string | null;
          last_payment_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      billing_payments: {
        Row: {
          id: string;
          billing_account_id: string;
          workspace_id: string | null;
          created_by_user_id: string | null;
          provider: string;
          provider_order_id: string;
          provider_transaction_id: string | null;
          provider_payment_type: string | null;
          provider_subscription_id: string | null;
          idempotency_key: string | null;
          plan_id: 'plus' | 'pro';
          billing_interval: 'monthly' | 'yearly';
          billing_mode: 'manual' | 'automatic';
          amount_idr: number;
          currency: 'IDR';
          status: 'pending' | 'processing' | 'succeeded' | 'failed' | 'expired' | 'canceled' | 'refunded' | 'partially_refunded';
          checkout_url: string | null;
          snap_token: string | null;
          snap_redirect_url: string | null;
          expires_at: string | null;
          paid_at: string | null;
          period_start: string | null;
          period_end: string | null;
          failure_reason: string | null;
          raw_provider_response: Record<string, unknown>;
          metadata: Record<string, unknown>;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          billing_account_id: string;
          workspace_id?: string | null;
          created_by_user_id?: string | null;
          provider?: string;
          provider_order_id: string;
          provider_transaction_id?: string | null;
          provider_payment_type?: string | null;
          provider_subscription_id?: string | null;
          idempotency_key?: string | null;
          plan_id: 'plus' | 'pro';
          billing_interval: 'monthly' | 'yearly';
          billing_mode: 'manual' | 'automatic';
          amount_idr: number;
          currency?: 'IDR';
          status?: 'pending' | 'processing' | 'succeeded' | 'failed' | 'expired' | 'canceled' | 'refunded' | 'partially_refunded';
          checkout_url?: string | null;
          snap_token?: string | null;
          snap_redirect_url?: string | null;
          expires_at?: string | null;
          paid_at?: string | null;
          period_start?: string | null;
          period_end?: string | null;
          failure_reason?: string | null;
          raw_provider_response?: Record<string, unknown>;
          metadata?: Record<string, unknown>;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database['public']['Tables']['billing_payments']['Insert']>;
        Relationships: [];
      };
      billing_webhook_events: {
        Row: {
          id: string;
          provider: string;
          event_key: string;
          provider_order_id: string | null;
          provider_transaction_id: string | null;
          payment_id: string | null;
          payload: Record<string, unknown>;
          processing_status: 'received' | 'processing' | 'processed' | 'ignored' | 'failed';
          error_message: string | null;
          received_at: string;
          processed_at: string | null;
        };
        Insert: {
          id?: string;
          provider: string;
          event_key: string;
          provider_order_id?: string | null;
          provider_transaction_id?: string | null;
          payment_id?: string | null;
          payload?: Record<string, unknown>;
          processing_status?: 'received' | 'processing' | 'processed' | 'ignored' | 'failed';
          error_message?: string | null;
          received_at?: string;
          processed_at?: string | null;
        };
        Update: Partial<Database['public']['Tables']['billing_webhook_events']['Insert']>;
        Relationships: [];
      };
      billing_daily_publication_usage: {
        Row: {
          billing_account_id: string;
          usage_date: string;
          publication_count: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          billing_account_id: string;
          usage_date: string;
          publication_count?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          billing_account_id?: string;
          usage_date?: string;
          publication_count?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      billing_quota_reservations: {
        Row: {
          id: string;
          billing_account_id: string;
          quota_kind: 'monthly_publications' | 'active_scheduled_publications';
          period_key: string;
          reservation_key: string;
          amount: number;
          status: 'reserved' | 'released' | 'consumed';
          meta: Record<string, unknown>;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          billing_account_id: string;
          quota_kind: 'monthly_publications' | 'active_scheduled_publications';
          period_key: string;
          reservation_key: string;
          amount: number;
          status?: 'reserved' | 'released' | 'consumed';
          meta?: Record<string, unknown>;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          billing_account_id?: string;
          quota_kind?: 'monthly_publications' | 'active_scheduled_publications';
          period_key?: string;
          reservation_key?: string;
          amount?: number;
          status?: 'reserved' | 'released' | 'consumed';
          meta?: Record<string, unknown>;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      workspaces: {
        Row: {
          id: string;
          name: string;
          slug: string;
          owner_user_id: string;
          is_personal: boolean;
          billing_account_id: string | null;
          plan: WorkspacePlan;
          plan_status: WorkspacePlanStatus;
          trial_started_at: string | null;
          trial_ends_at: string | null;
          plan_expires_at: string | null;
          trial_used_plans: string[];
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          slug: string;
          owner_user_id: string;
          is_personal?: boolean;
          billing_account_id?: string | null;
          plan?: WorkspacePlan;
          plan_status?: WorkspacePlanStatus;
          trial_started_at?: string | null;
          trial_ends_at?: string | null;
          plan_expires_at?: string | null;
          trial_used_plans?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          slug?: string;
          owner_user_id?: string;
          is_personal?: boolean;
          billing_account_id?: string | null;
          plan?: WorkspacePlan;
          plan_status?: WorkspacePlanStatus;
          trial_started_at?: string | null;
          trial_ends_at?: string | null;
          plan_expires_at?: string | null;
          trial_used_plans?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      workspace_daily_post_usage: {
        Row: {
          workspace_id: string;
          usage_date: string;
          post_count: number;
          updated_at: string;
        };
        Insert: {
          workspace_id: string;
          usage_date: string;
          post_count?: number;
          updated_at?: string;
        };
        Update: {
          workspace_id?: string;
          usage_date?: string;
          post_count?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      workspace_members: {
        Row: { workspace_id: string; user_id: string; role: 'owner'|'admin'|'member'; status: 'active'; created_at: string; updated_at: string };
        Insert: { workspace_id: string; user_id: string; role: 'owner'|'admin'|'member'; status?: 'active'; created_at?: string; updated_at?: string };
        Update: { workspace_id?: string; user_id?: string; role?: 'owner'|'admin'|'member'; status?: 'active'; created_at?: string; updated_at?: string };
        Relationships: [];
      };
      workspace_invitations: {
        Row: { id: string; workspace_id: string; email: string; role: 'admin'|'member'; token_hash: string; invited_by: string; status: 'pending'|'accepted'|'revoked'|'expired'; expires_at: string; accepted_by: string | null; accepted_at: string | null; created_at: string; updated_at: string };
        Insert: { id?: string; workspace_id: string; email: string; role: 'admin'|'member'; token_hash: string; invited_by: string; status?: 'pending'|'accepted'|'revoked'|'expired'; expires_at: string; accepted_by?: string | null; accepted_at?: string | null; created_at?: string; updated_at?: string };
        Update: { id?: string; workspace_id?: string; email?: string; role?: 'admin'|'member'; token_hash?: string; invited_by?: string; status?: 'pending'|'accepted'|'revoked'|'expired'; expires_at?: string; accepted_by?: string | null; accepted_at?: string | null; created_at?: string; updated_at?: string };
        Relationships: [];
      };
      workspace_agent_tokens: {
        Row: { id: string; workspace_id: string; created_by: string; name: string; token_hash: string; token_prefix: string; scopes: string[]; last_used_at: string | null; expires_at: string | null; revoked_at: string | null; created_at: string; updated_at: string };
        Insert: { id?: string; workspace_id: string; created_by: string; name: string; token_hash: string; token_prefix: string; scopes: string[]; last_used_at?: string | null; expires_at?: string | null; revoked_at?: string | null; created_at?: string; updated_at?: string };
        Update: { id?: string; workspace_id?: string; created_by?: string; name?: string; token_hash?: string; token_prefix?: string; scopes?: string[]; last_used_at?: string | null; expires_at?: string | null; revoked_at?: string | null; created_at?: string; updated_at?: string };
        Relationships: [];
      };
      workspace_audit_logs: {
        Row: { id: string; workspace_id: string; actor_user_id: string | null; token_id: string | null; oauth_grant_id: string | null; action: string; target_type: string | null; target_id: string | null; status: 'success'|'failure'; error_category: string | null; metadata: Record<string, unknown>; created_at: string };
        Insert: { id?: string; workspace_id: string; actor_user_id?: string | null; token_id?: string | null; oauth_grant_id?: string | null; action: string; target_type?: string | null; target_id?: string | null; status: 'success'|'failure'; error_category?: string | null; metadata?: Record<string, unknown>; created_at?: string };
        Update: { id?: string; workspace_id?: string; actor_user_id?: string | null; token_id?: string | null; oauth_grant_id?: string | null; action?: string; target_type?: string | null; target_id?: string | null; status?: 'success'|'failure'; error_category?: string | null; metadata?: Record<string, unknown>; created_at?: string };
        Relationships: [];
      };
      mcp_oauth_clients: {
        Row: {
          id: string;
          client_id: string;
          client_secret_hash: string | null;
          client_name: string;
          redirect_uris: string[];
          token_endpoint_auth_method: 'none' | 'client_secret_post';
          grant_types: string[];
          response_types: string[];
          scope: string | null;
          unused_expires_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          client_id: string;
          client_secret_hash?: string | null;
          client_name: string;
          redirect_uris: string[];
          token_endpoint_auth_method: 'none' | 'client_secret_post';
          grant_types: string[];
          response_types: string[];
          scope?: string | null;
          unused_expires_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          client_id?: string;
          client_secret_hash?: string | null;
          client_name?: string;
          redirect_uris?: string[];
          token_endpoint_auth_method?: 'none' | 'client_secret_post';
          grant_types?: string[];
          response_types?: string[];
          scope?: string | null;
          unused_expires_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      mcp_oauth_codes: {
        Row: {
          id: string;
          code_hash: string;
          client_id: string;
          user_id: string;
          workspace_id: string;
          scopes: string[];
          redirect_uri: string;
          code_challenge: string;
          resource: string | null;
          expires_at: string;
          used_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          code_hash: string;
          client_id: string;
          user_id: string;
          workspace_id: string;
          scopes: string[];
          redirect_uri: string;
          code_challenge: string;
          resource?: string | null;
          expires_at: string;
          used_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          code_hash?: string;
          client_id?: string;
          user_id?: string;
          workspace_id?: string;
          scopes?: string[];
          redirect_uri?: string;
          code_challenge?: string;
          resource?: string | null;
          expires_at?: string;
          used_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      mcp_oauth_grants: {
        Row: {
          id: string;
          client_id: string;
          user_id: string;
          workspace_id: string;
          scopes: string[];
          last_used_at: string | null;
          revoked_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          client_id: string;
          user_id: string;
          workspace_id: string;
          scopes: string[];
          last_used_at?: string | null;
          revoked_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          client_id?: string;
          user_id?: string;
          workspace_id?: string;
          scopes?: string[];
          last_used_at?: string | null;
          revoked_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      mcp_oauth_tokens: {
        Row: {
          id: string;
          grant_id: string;
          access_token_hash: string;
          refresh_token_hash: string;
          access_expires_at: string;
          refresh_expires_at: string;
          rotated_at: string | null;
          revoked_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          grant_id: string;
          access_token_hash: string;
          refresh_token_hash: string;
          access_expires_at: string;
          refresh_expires_at: string;
          rotated_at?: string | null;
          revoked_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          grant_id?: string;
          access_token_hash?: string;
          refresh_token_hash?: string;
          access_expires_at?: string;
          refresh_expires_at?: string;
          rotated_at?: string | null;
          revoked_at?: string | null;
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
      api_rate_limits: {
        Row: {
          rate_key: string;
          window_start: string;
          request_count: number;
        };
        Insert: {
          rate_key: string;
          window_start: string;
          request_count?: number;
        };
        Update: {
          rate_key?: string;
          window_start?: string;
          request_count?: number;
        };
        Relationships: [];
      };
      api_idempotency_keys: {
        Row: {
          id: string;
          token_id: string;
          idempotency_key: string;
          request_hash: string;
          status: 'in_progress' | 'completed';
          response_status: number | null;
          response_body: Record<string, unknown> | null;
          created_at: string;
          expires_at: string;
        };
        Insert: {
          id?: string;
          token_id: string;
          idempotency_key: string;
          request_hash: string;
          status: 'in_progress' | 'completed';
          response_status?: number | null;
          response_body?: Record<string, unknown> | null;
          created_at?: string;
          expires_at: string;
        };
        Update: {
          id?: string;
          token_id?: string;
          idempotency_key?: string;
          request_hash?: string;
          status?: 'in_progress' | 'completed';
          response_status?: number | null;
          response_body?: Record<string, unknown> | null;
          created_at?: string;
          expires_at?: string;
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
      claim_due_targets: {
        Args: { p_limit?: number };
        Returns: Database['public']['Tables']['post_targets']['Row'][];
      };
      claim_due_post_targets: {
        Args: { p_post_id: string; p_claim_token: string; p_limit?: number };
        Returns: Database['public']['Tables']['post_targets']['Row'][];
      };
      resolve_ambiguous_publish_target: {
        Args: { p_target_id: string; p_expected_locked_at: string | null; p_error: string };
        Returns: boolean;
      };
      confirm_published_target: {
        Args: { p_target_id: string; p_expected_locked_at: string; p_external_post_id: string | null };
        Returns: boolean;
      };
      finalize_post: {
        Args: { p_post_id: string };
        Returns: FinalizePostResult;
      };
      get_admin_stats: {
        Args: Record<string, never>;
        Returns: AdminStats;
      };
      get_admin_publisher_health: {
        Args: Record<string, never>;
        Returns: AdminPublisherHealth;
      };
      admin_update_workspace_plan: {
        Args: { p_workspace_id: string; p_plan: string; p_plan_status: string; p_update_payload: Record<string, unknown> };
        Returns: boolean;
      };
      admin_list_post_ids: {
        Args: {
          p_status?: string | null;
          p_platform?: string | null;
          p_user_id?: string | null;
          p_limit?: number;
          p_offset?: number;
        };
        Returns: AdminPostIdRow[];
      };
      increment_api_rate_limit: {
        Args: { p_rate_key: string; p_limit: number; p_window_seconds: number };
        Returns: {
          allowed: boolean;
          current_count: number;
          remaining: number;
          reset_at: string;
        }[];
      };
      acquire_idempotency_key: {
        Args: { p_token_id: string; p_key: string; p_request_hash: string; p_ttl_seconds: number };
        Returns: {
          state: 'acquired' | 'in_progress' | 'completed' | 'mismatch';
          response_status: number | null;
          response_body: Record<string, unknown> | null;
        }[];
      };
      reserve_workspace_daily_post: {
        Args: { p_workspace_id: string; p_usage_date: string; p_limit: number | null };
        Returns: {
          allowed: boolean;
          current_count: number;
        }[];
      };
      reserve_workspace_daily_publications: {
        Args: { p_workspace_id: string; p_usage_date: string; p_limit: number | null; p_amount: number };
        Returns: {
          allowed: boolean;
          current_count: number;
          remaining: number;
        }[];
      };
      release_workspace_daily_post: {
        Args: { p_workspace_id: string; p_usage_date: string };
        Returns: number;
      };
      release_workspace_daily_publications: {
        Args: { p_workspace_id: string; p_usage_date: string; p_amount: number };
        Returns: number;
      };
      reserve_billing_daily_publication: {
        Args: { p_billing_account_id: string; p_usage_date: string; p_limit: number | null };
        Returns: {
          allowed: boolean;
          current_count: number;
          remaining: number;
        }[];
      };
      reserve_billing_daily_publications: {
        Args: { p_billing_account_id: string; p_usage_date: string; p_limit: number | null; p_amount: number };
        Returns: {
          allowed: boolean;
          current_count: number;
          remaining: number;
        }[];
      };
      release_billing_daily_publication: {
        Args: { p_billing_account_id: string; p_usage_date: string };
        Returns: number;
      };
      release_billing_daily_publications: {
        Args: { p_billing_account_id: string; p_usage_date: string; p_amount: number };
        Returns: number;
      };
      reserve_billing_quota_slots: {
        Args: { p_billing_account_id: string; p_quota_kind: string; p_period_key: string; p_limit: number; p_amount: number; p_reservation_key: string; p_count_mode?: string };
        Returns: { allowed: boolean; current_count: number; remaining: number; already_applied: boolean }[];
      };
      release_billing_quota_slots: {
        Args: { p_reservation_key: string };
        Returns: { released: boolean; billing_account_id: string | null; quota_kind: string | null; period_key: string | null; amount: number }[];
      };
      consume_billing_quota_slots: {
        Args: { p_reservation_key: string };
        Returns: { consumed: boolean; billing_account_id: string | null; quota_kind: string | null; period_key: string | null; amount: number }[];
      };
      check_billing_publication_quota: {
        Args: { p_billing_account_id: string; p_quota_kind: string; p_limit: number; p_amount?: number; p_month_start?: string | null; p_month_end?: string | null };
        Returns: { allowed: boolean; current_count: number; remaining: number }[];
      };
      finalize_billing_quota_slots_for_post: {
        Args: { p_post_id: string; p_outcome?: string };
        Returns: number;
      };
      apply_billing_payment_success: {
        Args: {
          p_payment_id: string;
          p_provider_transaction_id: string | null;
          p_provider_payment_type: string | null;
          p_paid_at: string | null;
          p_period_start: string | null;
          p_period_end: string | null;
          p_raw?: Record<string, unknown>;
        };
        Returns: { applied: boolean; billing_account_id: string; plan_id: string; billing_interval: string; billing_mode: string }[];
      };
      apply_due_billing_plan_changes: {
        Args: { p_limit?: number };
        Returns: { applied: boolean; billing_account_id: string; plan_id: string; effective_at: string }[];
      };
      increment_monthly_api_quota: {
        Args: {
          p_rate_key: string;
          p_limit: number;
          p_month_start: string;
          p_month_end: string;
        };
        Returns: {
          allowed: boolean;
          current_count: number;
          remaining: number;
          reset_at: string;
        }[];
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}
