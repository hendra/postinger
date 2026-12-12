export type SeedEnv = 'development' | 'staging';

export interface DemoSeedConfig {
  supabaseUrl: string;
  serviceRoleKey: string;
  demoEmail: string;
  demoPassword: string;
  seedEnv: string;
}

export interface DemoSeedSummary {
  userId: string;
  workspaceId: string;
  email: string;
  accounts: number;
  posts: number;
  targets: number;
  analytics: number;
  templates: number;
}

const ALLOWED_ENVS = new Set<SeedEnv>(['development', 'staging']);

export const DEMO_WORKSPACE_ID = 'de000000-0000-4000-8000-000000000001';

export const DEMO_ACCOUNT_IDS = {
  youtube: 'de000001-0000-4000-8000-000000000001',
  instagram: 'de000001-0000-4000-8000-000000000002',
  facebook: 'de000001-0000-4000-8000-000000000003',
  tiktok: 'de000001-0000-4000-8000-000000000004',
  threads: 'de000001-0000-4000-8000-000000000005',
  pinterest: 'de000001-0000-4000-8000-000000000006',
} as const;

export const DEMO_POST_IDS = {
  published: 'de000002-0000-4000-8000-000000000001',
  failed: 'de000002-0000-4000-8000-000000000002',
  partial: 'de000002-0000-4000-8000-000000000003',
  cancelledFutureA: 'de000002-0000-4000-8000-000000000004',
  cancelledFutureB: 'de000002-0000-4000-8000-000000000005',
  publishedB: 'de000002-0000-4000-8000-000000000006',
  failedB: 'de000002-0000-4000-8000-000000000007',
  partialB: 'de000002-0000-4000-8000-000000000008',
  draft: 'de000002-0000-4000-8000-000000000009',
  draftRejected: 'de000002-0000-4000-8000-000000000010',
} as const;

export const DEMO_TARGET_IDS = {
  publishedYt: 'de000003-0000-4000-8000-000000000001',
  publishedIg: 'de000003-0000-4000-8000-000000000002',
  failedFb: 'de000003-0000-4000-8000-000000000003',
  partialTt: 'de000003-0000-4000-8000-000000000004',
  partialTh: 'de000003-0000-4000-8000-000000000005',
  cancelledA: 'de000003-0000-4000-8000-000000000006',
  cancelledB: 'de000003-0000-4000-8000-000000000007',
  publishedBFb: 'de000003-0000-4000-8000-000000000008',
  failedBPin: 'de000003-0000-4000-8000-000000000009',
  partialBYt: 'de000003-0000-4000-8000-000000000010',
  partialBIg: 'de000003-0000-4000-8000-000000000011',
} as const;

export const DEMO_TEMPLATE_IDS = {
  promo: 'de000004-0000-4000-8000-000000000001',
  edukasi: 'de000004-0000-4000-8000-000000000002',
  update: 'de000004-0000-4000-8000-000000000003',
} as const;

function required(name: string, value: string | undefined): string {
  const v = (value ?? '').trim();
  if (!v) throw new Error(`Missing required environment variable: ${name}`);
  return v;
}

export function parseDemoSeedConfig(env: Record<string, string | undefined>): DemoSeedConfig {
  const config = {
    supabaseUrl: required('SUPABASE_URL', env.SUPABASE_URL),
    serviceRoleKey: required('SUPABASE_SERVICE_ROLE_KEY', env.SUPABASE_SERVICE_ROLE_KEY),
    demoEmail: required('DEMO_EMAIL', env.DEMO_EMAIL),
    demoPassword: required('DEMO_PASSWORD', env.DEMO_PASSWORD),
    seedEnv: required('DEMO_SEED_ENV', env.DEMO_SEED_ENV),
  };
  assertAllowedSeedEnv(config.seedEnv);
  return config;
}

export function assertAllowedSeedEnv(seedEnv: string): asserts seedEnv is SeedEnv {
  if (seedEnv === 'production') {
    throw new Error('Refusing to seed demo data in production.');
  }
  if (!ALLOWED_ENVS.has(seedEnv as SeedEnv)) {
    throw new Error(`Invalid DEMO_SEED_ENV "${seedEnv}". Allowed: development, staging.`);
  }
}

function iso(daysFromNow: number, hourUtc = 9): string {
  const d = new Date();
  d.setUTCSeconds(0, 0);
  d.setUTCMilliseconds(0);
  d.setUTCDate(d.getUTCDate() + daysFromNow);
  d.setUTCHours(hourUtc, 0, 0, 0);
  return d.toISOString();
}

export function buildDemoSeedData(
  userId: string,
  email: string,
  workspaceId = DEMO_WORKSPACE_ID,
  now = new Date().toISOString()
) {
  const workspace = {
    id: workspaceId,
    name: 'Demo Creator Workspace',
    slug: `personal-${userId.replace(/-/g, '')}`,
    owner_user_id: userId,
    is_personal: true,
    plan: 'pro',
    plan_status: 'active',
    updated_at: now,
  };

  const accounts = [
    { id: DEMO_ACCOUNT_IDS.youtube, user_id: userId, workspace_id: workspaceId, platform: 'youtube', platform_account_id: 'demo-youtube-channel', account_name: 'Demo YouTube', avatar_url: null, status: 'expired', encrypted_access_token: null, encrypted_refresh_token: null, token_expires_at: null, pending_group_id: null, updated_at: now },
    { id: DEMO_ACCOUNT_IDS.instagram, user_id: userId, workspace_id: workspaceId, platform: 'instagram', platform_account_id: 'demo-instagram-ig', account_name: 'Demo Instagram', avatar_url: null, status: 'expired', encrypted_access_token: null, encrypted_refresh_token: null, token_expires_at: null, pending_group_id: null, updated_at: now },
    { id: DEMO_ACCOUNT_IDS.facebook, user_id: userId, workspace_id: workspaceId, platform: 'facebook', platform_account_id: 'demo-facebook-page', account_name: 'Demo Facebook Page', avatar_url: null, status: 'expired', encrypted_access_token: null, encrypted_refresh_token: null, token_expires_at: null, pending_group_id: null, updated_at: now },
    { id: DEMO_ACCOUNT_IDS.tiktok, user_id: userId, workspace_id: workspaceId, platform: 'tiktok', platform_account_id: 'demo-tiktok-user', account_name: 'Demo TikTok', avatar_url: null, status: 'expired', encrypted_access_token: null, encrypted_refresh_token: null, token_expires_at: null, pending_group_id: null, updated_at: now },
    { id: DEMO_ACCOUNT_IDS.threads, user_id: userId, workspace_id: workspaceId, platform: 'threads', platform_account_id: 'demo-threads-user', account_name: 'Demo Threads', avatar_url: null, status: 'expired', encrypted_access_token: null, encrypted_refresh_token: null, token_expires_at: null, pending_group_id: null, updated_at: now },
    { id: DEMO_ACCOUNT_IDS.pinterest, user_id: userId, workspace_id: workspaceId, platform: 'pinterest', platform_account_id: 'demo-pinterest-user', account_name: 'Demo Pinterest', avatar_url: null, status: 'expired', encrypted_access_token: null, encrypted_refresh_token: null, token_expires_at: null, pending_group_id: null, updated_at: now },
  ];

  const posts = [
    { id: DEMO_POST_IDS.published, user_id: userId, workspace_id: workspaceId, caption: 'Promo pagi: kopi susu gula aren favorit, siap nemenin mulai hari kamu. #kopilokal #umkm', media_asset_ids: [], scheduled_at: iso(-3, 2), status: 'published', platform_options: {}, submitted_by: null, submitted_at: null, reviewed_by: null, reviewed_at: null, rejection_reason: null, locked_at: iso(-3, 2), finalized_at: iso(-3, 2), failure_notified_at: null, updated_at: now },
    { id: DEMO_POST_IDS.failed, user_id: userId, workspace_id: workspaceId, caption: 'Tips packing pesanan biar aman sampai tujuan. Simpan dulu ya! #tipsumkm #packing', media_asset_ids: [], scheduled_at: iso(-2, 4), status: 'failed', platform_options: {}, submitted_by: null, submitted_at: null, reviewed_by: null, reviewed_at: null, rejection_reason: null, locked_at: iso(-2, 4), finalized_at: iso(-2, 4), failure_notified_at: iso(-2, 4), updated_at: now },
    { id: DEMO_POST_IDS.partial, user_id: userId, workspace_id: workspaceId, caption: 'Menu baru minggu ini sudah hadir. Coba varian favoritmu dan kasih tahu pendapatmu.', media_asset_ids: [], scheduled_at: iso(-1, 6), status: 'partial_failed', platform_options: {}, submitted_by: null, submitted_at: null, reviewed_by: null, reviewed_at: null, rejection_reason: null, locked_at: iso(-1, 6), finalized_at: iso(-1, 6), failure_notified_at: iso(-1, 6), updated_at: now },
    { id: DEMO_POST_IDS.cancelledFutureA, user_id: userId, workspace_id: workspaceId, caption: 'Rencana konten: behind the scene proses produksi hari Jumat. #behindthescene', media_asset_ids: [], scheduled_at: iso(2, 3), status: 'cancelled', platform_options: {}, submitted_by: null, submitted_at: null, reviewed_by: null, reviewed_at: null, rejection_reason: null, locked_at: null, finalized_at: iso(-1, 1), failure_notified_at: null, updated_at: now },
    { id: DEMO_POST_IDS.cancelledFutureB, user_id: userId, workspace_id: workspaceId, caption: 'Draft promo akhir pekan (dibatalkan untuk revisi visual). #promoakhirpekan', media_asset_ids: [], scheduled_at: iso(5, 5), status: 'cancelled', platform_options: {}, submitted_by: null, submitted_at: null, reviewed_by: null, reviewed_at: null, rejection_reason: null, locked_at: null, finalized_at: iso(-1, 1), failure_notified_at: null, updated_at: now },
    { id: DEMO_POST_IDS.publishedB, user_id: userId, workspace_id: workspaceId, caption: 'Terima kasih sudah order hari ini! Besok kami buka lagi jam 08.00 WIB. #terimakasih', media_asset_ids: [], scheduled_at: iso(-5, 11), status: 'published', platform_options: {}, submitted_by: null, submitted_at: null, reviewed_by: null, reviewed_at: null, rejection_reason: null, locked_at: iso(-5, 11), finalized_at: iso(-5, 11), failure_notified_at: null, updated_at: now },
    { id: DEMO_POST_IDS.failedB, user_id: userId, workspace_id: workspaceId, caption: 'Pengingat: stok terbatas untuk produk edisi Ramadan. Jangan sampai kehabisan.', media_asset_ids: [], scheduled_at: iso(-4, 12), status: 'failed', platform_options: {}, submitted_by: null, submitted_at: null, reviewed_by: null, reviewed_at: null, rejection_reason: null, locked_at: iso(-4, 12), finalized_at: iso(-4, 12), failure_notified_at: iso(-4, 12), updated_at: now },
    { id: DEMO_POST_IDS.partialB, user_id: userId, workspace_id: workspaceId, caption: 'Cerita pelanggan: "Pesanannya rapi dan cepat sampai." Terima kasih dukungannya!', media_asset_ids: [], scheduled_at: iso(-6, 7), status: 'partial_failed', platform_options: {}, submitted_by: null, submitted_at: null, reviewed_by: null, reviewed_at: null, rejection_reason: null, locked_at: iso(-6, 7), finalized_at: iso(-6, 7), failure_notified_at: iso(-6, 7), updated_at: now },
    { id: DEMO_POST_IDS.draft, user_id: userId, workspace_id: workspaceId, caption: 'Ide konten minggu depan: tutorial racik kopi susu di rumah pakai bahan sederhana. #tutorialkopi', media_asset_ids: [], scheduled_at: null, status: 'draft', platform_options: { youtube: { title: 'Tutorial Racik Kopi Susu', privacyStatus: 'public' } }, submitted_by: null, submitted_at: null, reviewed_by: null, reviewed_at: null, rejection_reason: null, locked_at: null, finalized_at: null, failure_notified_at: null, updated_at: now },
    { id: DEMO_POST_IDS.draftRejected, user_id: userId, workspace_id: workspaceId, caption: 'Promo bundling hemat akhir bulan untuk reseller.', media_asset_ids: [], scheduled_at: null, status: 'draft', platform_options: {}, submitted_by: userId, submitted_at: iso(-1, 2), reviewed_by: userId, reviewed_at: iso(-1, 3), rejection_reason: 'Tambahkan detail harga promo dan CTA sebelum dijadwalkan.', locked_at: null, finalized_at: null, failure_notified_at: null, updated_at: now },
  ];

  const targets = [
    { id: DEMO_TARGET_IDS.publishedYt, post_id: DEMO_POST_IDS.published, user_id: userId, workspace_id: workspaceId, social_account_id: DEMO_ACCOUNT_IDS.youtube, platform: 'youtube', status: 'published', attempts: 1, next_retry_at: null, external_post_id: 'demo-yt-001', last_error: null, published_at: iso(-3, 2), platform_options: { youtube: { title: 'Promo Kopi Pagi', privacyStatus: 'public' } }, locked_at: iso(-3, 2), updated_at: now },
    { id: DEMO_TARGET_IDS.publishedIg, post_id: DEMO_POST_IDS.published, user_id: userId, workspace_id: workspaceId, social_account_id: DEMO_ACCOUNT_IDS.instagram, platform: 'instagram', status: 'published', attempts: 1, next_retry_at: null, external_post_id: 'demo-ig-001', last_error: null, published_at: iso(-3, 2), platform_options: {}, locked_at: iso(-3, 2), updated_at: now },
    { id: DEMO_TARGET_IDS.failedFb, post_id: DEMO_POST_IDS.failed, user_id: userId, workspace_id: workspaceId, social_account_id: DEMO_ACCOUNT_IDS.facebook, platform: 'facebook', status: 'failed', attempts: 3, next_retry_at: null, external_post_id: null, last_error: 'Token akses kedaluwarsa. Hubungkan ulang akun.', published_at: null, platform_options: {}, locked_at: iso(-2, 4), updated_at: now },
    { id: DEMO_TARGET_IDS.partialTt, post_id: DEMO_POST_IDS.partial, user_id: userId, workspace_id: workspaceId, social_account_id: DEMO_ACCOUNT_IDS.tiktok, platform: 'tiktok', status: 'published', attempts: 1, next_retry_at: null, external_post_id: 'demo-tt-001', last_error: null, published_at: iso(-1, 6), platform_options: { tiktok: { privacyLevel: 'SELF_ONLY' } }, locked_at: iso(-1, 6), updated_at: now },
    { id: DEMO_TARGET_IDS.partialTh, post_id: DEMO_POST_IDS.partial, user_id: userId, workspace_id: workspaceId, social_account_id: DEMO_ACCOUNT_IDS.threads, platform: 'threads', status: 'failed', attempts: 2, next_retry_at: null, external_post_id: null, last_error: 'Media tidak valid untuk Threads.', published_at: null, platform_options: { threads: {} }, locked_at: iso(-1, 6), updated_at: now },
    { id: DEMO_TARGET_IDS.cancelledA, post_id: DEMO_POST_IDS.cancelledFutureA, user_id: userId, workspace_id: workspaceId, social_account_id: DEMO_ACCOUNT_IDS.instagram, platform: 'instagram', status: 'cancelled', attempts: 0, next_retry_at: null, external_post_id: null, last_error: null, published_at: null, platform_options: {}, locked_at: null, updated_at: now },
    { id: DEMO_TARGET_IDS.cancelledB, post_id: DEMO_POST_IDS.cancelledFutureB, user_id: userId, workspace_id: workspaceId, social_account_id: DEMO_ACCOUNT_IDS.facebook, platform: 'facebook', status: 'cancelled', attempts: 0, next_retry_at: null, external_post_id: null, last_error: null, published_at: null, platform_options: {}, locked_at: null, updated_at: now },
    { id: DEMO_TARGET_IDS.publishedBFb, post_id: DEMO_POST_IDS.publishedB, user_id: userId, workspace_id: workspaceId, social_account_id: DEMO_ACCOUNT_IDS.facebook, platform: 'facebook', status: 'published', attempts: 1, next_retry_at: null, external_post_id: 'demo-fb-001', last_error: null, published_at: iso(-5, 11), platform_options: {}, locked_at: iso(-5, 11), updated_at: now },
    { id: DEMO_TARGET_IDS.failedBPin, post_id: DEMO_POST_IDS.failedB, user_id: userId, workspace_id: workspaceId, social_account_id: DEMO_ACCOUNT_IDS.pinterest, platform: 'pinterest', status: 'failed', attempts: 3, next_retry_at: null, external_post_id: null, last_error: 'Board Pinterest tidak ditemukan.', published_at: null, platform_options: { pinterest: { boardId: 'demo-board', link: 'https://jadwaloka.id' } }, locked_at: iso(-4, 12), updated_at: now },
    { id: DEMO_TARGET_IDS.partialBYt, post_id: DEMO_POST_IDS.partialB, user_id: userId, workspace_id: workspaceId, social_account_id: DEMO_ACCOUNT_IDS.youtube, platform: 'youtube', status: 'published', attempts: 1, next_retry_at: null, external_post_id: 'demo-yt-002', last_error: null, published_at: iso(-6, 7), platform_options: { youtube: { title: 'Cerita Pelanggan', privacyStatus: 'public' } }, locked_at: iso(-6, 7), updated_at: now },
    { id: DEMO_TARGET_IDS.partialBIg, post_id: DEMO_POST_IDS.partialB, user_id: userId, workspace_id: workspaceId, social_account_id: DEMO_ACCOUNT_IDS.instagram, platform: 'instagram', status: 'failed', attempts: 2, next_retry_at: null, external_post_id: null, last_error: 'Batas API Instagram tercapai sementara.', published_at: null, platform_options: {}, locked_at: iso(-6, 7), updated_at: now },
  ];

  const analytics = [
    { post_target_id: DEMO_TARGET_IDS.publishedYt, post_id: DEMO_POST_IDS.published, workspace_id: workspaceId, social_account_id: DEMO_ACCOUNT_IDS.youtube, platform: 'youtube', views: 1840, impressions: 4210, reach: 3100, likes: 164, comments: 23, shares: 18, saves: null, raw_metrics: {}, sync_status: 'ok', last_error: null, fetched_at: now, updated_at: now },
    { post_target_id: DEMO_TARGET_IDS.publishedIg, post_id: DEMO_POST_IDS.published, workspace_id: workspaceId, social_account_id: DEMO_ACCOUNT_IDS.instagram, platform: 'instagram', views: 1290, impressions: 3450, reach: 2780, likes: 245, comments: 31, shares: 27, saves: 64, raw_metrics: {}, sync_status: 'ok', last_error: null, fetched_at: now, updated_at: now },
    { post_target_id: DEMO_TARGET_IDS.partialTt, post_id: DEMO_POST_IDS.partial, workspace_id: workspaceId, social_account_id: DEMO_ACCOUNT_IDS.tiktok, platform: 'tiktok', views: 4620, impressions: 5100, reach: 4400, likes: 389, comments: 42, shares: 53, saves: 91, raw_metrics: {}, sync_status: 'ok', last_error: null, fetched_at: now, updated_at: now },
    { post_target_id: DEMO_TARGET_IDS.publishedBFb, post_id: DEMO_POST_IDS.publishedB, workspace_id: workspaceId, social_account_id: DEMO_ACCOUNT_IDS.facebook, platform: 'facebook', views: 920, impressions: 2150, reach: 1740, likes: 88, comments: 14, shares: 11, saves: null, raw_metrics: {}, sync_status: 'ok', last_error: null, fetched_at: now, updated_at: now },
    { post_target_id: DEMO_TARGET_IDS.partialBYt, post_id: DEMO_POST_IDS.partialB, workspace_id: workspaceId, social_account_id: DEMO_ACCOUNT_IDS.youtube, platform: 'youtube', views: 2310, impressions: 5400, reach: 3980, likes: 205, comments: 29, shares: 24, saves: null, raw_metrics: {}, sync_status: 'ok', last_error: null, fetched_at: now, updated_at: now },
  ];

  const templates = [
    { id: DEMO_TEMPLATE_IDS.promo, user_id: userId, workspace_id: workspaceId, title: 'Promo Harian', caption: 'Promo hari ini: [nama produk] spesial untuk kamu. Pesan sekarang sebelum habis!', hashtags: '#promo #umkm #tokolokal', updated_at: now },
    { id: DEMO_TEMPLATE_IDS.edukasi, user_id: userId, workspace_id: workspaceId, title: 'Tips Edukasi', caption: 'Tips singkat untuk [topik]. Simpan postingan ini biar gampang dicari lagi.', hashtags: '#tips #edukasi #umkmindonesia', updated_at: now },
    { id: DEMO_TEMPLATE_IDS.update, user_id: userId, workspace_id: workspaceId, title: 'Update Toko', caption: 'Update dari [nama toko]: kami buka jam [jam] hari ini. Sampai jumpa!', hashtags: '#update #infotoko #bisnislokal', updated_at: now },
  ];

  const profile = {
    id: userId,
    email,
    full_name: 'Demo Creator',
    role: 'user',
    timezone: 'Asia/Jakarta',
    active_workspace_id: workspaceId,
    updated_at: now,
  };

  return { workspace, profile, accounts, posts, targets, analytics, templates };
}
