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
  email: string;
  accounts: number;
  posts: number;
  targets: number;
  templates: number;
}

const ALLOWED_ENVS = new Set<SeedEnv>(['development', 'staging']);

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

export function buildDemoSeedData(userId: string, email: string, now = new Date().toISOString()) {
  const accounts = [
    { id: DEMO_ACCOUNT_IDS.youtube, user_id: userId, platform: 'youtube', platform_account_id: 'demo-youtube-channel', account_name: 'Demo YouTube', avatar_url: null, status: 'expired', encrypted_access_token: null, encrypted_refresh_token: null, token_expires_at: null, pending_group_id: null, updated_at: now },
    { id: DEMO_ACCOUNT_IDS.instagram, user_id: userId, platform: 'instagram', platform_account_id: 'demo-instagram-ig', account_name: 'Demo Instagram', avatar_url: null, status: 'expired', encrypted_access_token: null, encrypted_refresh_token: null, token_expires_at: null, pending_group_id: null, updated_at: now },
    { id: DEMO_ACCOUNT_IDS.facebook, user_id: userId, platform: 'facebook', platform_account_id: 'demo-facebook-page', account_name: 'Demo Facebook Page', avatar_url: null, status: 'expired', encrypted_access_token: null, encrypted_refresh_token: null, token_expires_at: null, pending_group_id: null, updated_at: now },
    { id: DEMO_ACCOUNT_IDS.tiktok, user_id: userId, platform: 'tiktok', platform_account_id: 'demo-tiktok-user', account_name: 'Demo TikTok', avatar_url: null, status: 'expired', encrypted_access_token: null, encrypted_refresh_token: null, token_expires_at: null, pending_group_id: null, updated_at: now },
    { id: DEMO_ACCOUNT_IDS.threads, user_id: userId, platform: 'threads', platform_account_id: 'demo-threads-user', account_name: 'Demo Threads', avatar_url: null, status: 'expired', encrypted_access_token: null, encrypted_refresh_token: null, token_expires_at: null, pending_group_id: null, updated_at: now },
    { id: DEMO_ACCOUNT_IDS.pinterest, user_id: userId, platform: 'pinterest', platform_account_id: 'demo-pinterest-user', account_name: 'Demo Pinterest', avatar_url: null, status: 'expired', encrypted_access_token: null, encrypted_refresh_token: null, token_expires_at: null, pending_group_id: null, updated_at: now },
  ];

  const posts = [
    { id: DEMO_POST_IDS.published, user_id: userId, caption: 'Promo pagi: kopi susu gula aren favorit, siap nemenin mulai hari kamu. #kopilokal #umkm', media_asset_ids: [], scheduled_at: iso(-3, 2), status: 'published', locked_at: iso(-3, 2), finalized_at: iso(-3, 2), failure_notified_at: null, updated_at: now },
    { id: DEMO_POST_IDS.failed, user_id: userId, caption: 'Tips packing pesanan biar aman sampai tujuan. Simpan dulu ya! #tipsumkm #packing', media_asset_ids: [], scheduled_at: iso(-2, 4), status: 'failed', locked_at: iso(-2, 4), finalized_at: iso(-2, 4), failure_notified_at: iso(-2, 4), updated_at: now },
    { id: DEMO_POST_IDS.partial, user_id: userId, caption: 'Menu baru minggu ini sudah hadir. Coba varian favoritmu dan kasih tahu pendapatmu.', media_asset_ids: [], scheduled_at: iso(-1, 6), status: 'partial_failed', locked_at: iso(-1, 6), finalized_at: iso(-1, 6), failure_notified_at: iso(-1, 6), updated_at: now },
    { id: DEMO_POST_IDS.cancelledFutureA, user_id: userId, caption: 'Rencana konten: behind the scene proses produksi hari Jumat. #behindthescene', media_asset_ids: [], scheduled_at: iso(2, 3), status: 'cancelled', locked_at: null, finalized_at: iso(-1, 1), failure_notified_at: null, updated_at: now },
    { id: DEMO_POST_IDS.cancelledFutureB, user_id: userId, caption: 'Draft promo akhir pekan (dibatalkan untuk revisi visual). #promoakhirpekan', media_asset_ids: [], scheduled_at: iso(5, 5), status: 'cancelled', locked_at: null, finalized_at: iso(-1, 1), failure_notified_at: null, updated_at: now },
    { id: DEMO_POST_IDS.publishedB, user_id: userId, caption: 'Terima kasih sudah order hari ini! Besok kami buka lagi jam 08.00 WIB. #terimakasih', media_asset_ids: [], scheduled_at: iso(-5, 11), status: 'published', locked_at: iso(-5, 11), finalized_at: iso(-5, 11), failure_notified_at: null, updated_at: now },
    { id: DEMO_POST_IDS.failedB, user_id: userId, caption: 'Pengingat: stok terbatas untuk produk edisi Ramadan. Jangan sampai kehabisan.', media_asset_ids: [], scheduled_at: iso(-4, 12), status: 'failed', locked_at: iso(-4, 12), finalized_at: iso(-4, 12), failure_notified_at: iso(-4, 12), updated_at: now },
    { id: DEMO_POST_IDS.partialB, user_id: userId, caption: 'Cerita pelanggan: "Pesanannya rapi dan cepat sampai." Terima kasih dukungannya!', media_asset_ids: [], scheduled_at: iso(-6, 7), status: 'partial_failed', locked_at: iso(-6, 7), finalized_at: iso(-6, 7), failure_notified_at: iso(-6, 7), updated_at: now },
  ];

  const targets = [
    { id: DEMO_TARGET_IDS.publishedYt, post_id: DEMO_POST_IDS.published, user_id: userId, social_account_id: DEMO_ACCOUNT_IDS.youtube, platform: 'youtube', status: 'published', attempts: 1, next_retry_at: null, external_post_id: 'demo-yt-001', last_error: null, published_at: iso(-3, 2), platform_options: { youtube: { title: 'Promo Kopi Pagi', privacyStatus: 'public' } }, locked_at: iso(-3, 2), updated_at: now },
    { id: DEMO_TARGET_IDS.publishedIg, post_id: DEMO_POST_IDS.published, user_id: userId, social_account_id: DEMO_ACCOUNT_IDS.instagram, platform: 'instagram', status: 'published', attempts: 1, next_retry_at: null, external_post_id: 'demo-ig-001', last_error: null, published_at: iso(-3, 2), platform_options: {}, locked_at: iso(-3, 2), updated_at: now },
    { id: DEMO_TARGET_IDS.failedFb, post_id: DEMO_POST_IDS.failed, user_id: userId, social_account_id: DEMO_ACCOUNT_IDS.facebook, platform: 'facebook', status: 'failed', attempts: 3, next_retry_at: null, external_post_id: null, last_error: 'Token akses kedaluwarsa. Hubungkan ulang akun.', published_at: null, platform_options: {}, locked_at: iso(-2, 4), updated_at: now },
    { id: DEMO_TARGET_IDS.partialTt, post_id: DEMO_POST_IDS.partial, user_id: userId, social_account_id: DEMO_ACCOUNT_IDS.tiktok, platform: 'tiktok', status: 'published', attempts: 1, next_retry_at: null, external_post_id: 'demo-tt-001', last_error: null, published_at: iso(-1, 6), platform_options: { tiktok: { privacyLevel: 'SELF_ONLY' } }, locked_at: iso(-1, 6), updated_at: now },
    { id: DEMO_TARGET_IDS.partialTh, post_id: DEMO_POST_IDS.partial, user_id: userId, social_account_id: DEMO_ACCOUNT_IDS.threads, platform: 'threads', status: 'failed', attempts: 2, next_retry_at: null, external_post_id: null, last_error: 'Media tidak valid untuk Threads.', published_at: null, platform_options: { threads: {} }, locked_at: iso(-1, 6), updated_at: now },
    { id: DEMO_TARGET_IDS.cancelledA, post_id: DEMO_POST_IDS.cancelledFutureA, user_id: userId, social_account_id: DEMO_ACCOUNT_IDS.instagram, platform: 'instagram', status: 'cancelled', attempts: 0, next_retry_at: null, external_post_id: null, last_error: null, published_at: null, platform_options: {}, locked_at: null, updated_at: now },
    { id: DEMO_TARGET_IDS.cancelledB, post_id: DEMO_POST_IDS.cancelledFutureB, user_id: userId, social_account_id: DEMO_ACCOUNT_IDS.facebook, platform: 'facebook', status: 'cancelled', attempts: 0, next_retry_at: null, external_post_id: null, last_error: null, published_at: null, platform_options: {}, locked_at: null, updated_at: now },
    { id: DEMO_TARGET_IDS.publishedBFb, post_id: DEMO_POST_IDS.publishedB, user_id: userId, social_account_id: DEMO_ACCOUNT_IDS.facebook, platform: 'facebook', status: 'published', attempts: 1, next_retry_at: null, external_post_id: 'demo-fb-001', last_error: null, published_at: iso(-5, 11), platform_options: {}, locked_at: iso(-5, 11), updated_at: now },
    { id: DEMO_TARGET_IDS.failedBPin, post_id: DEMO_POST_IDS.failedB, user_id: userId, social_account_id: DEMO_ACCOUNT_IDS.pinterest, platform: 'pinterest', status: 'failed', attempts: 3, next_retry_at: null, external_post_id: null, last_error: 'Board Pinterest tidak ditemukan.', published_at: null, platform_options: { pinterest: { boardId: 'demo-board', link: 'https://postinger.id' } }, locked_at: iso(-4, 12), updated_at: now },
    { id: DEMO_TARGET_IDS.partialBYt, post_id: DEMO_POST_IDS.partialB, user_id: userId, social_account_id: DEMO_ACCOUNT_IDS.youtube, platform: 'youtube', status: 'published', attempts: 1, next_retry_at: null, external_post_id: 'demo-yt-002', last_error: null, published_at: iso(-6, 7), platform_options: { youtube: { title: 'Cerita Pelanggan', privacyStatus: 'public' } }, locked_at: iso(-6, 7), updated_at: now },
    { id: DEMO_TARGET_IDS.partialBIg, post_id: DEMO_POST_IDS.partialB, user_id: userId, social_account_id: DEMO_ACCOUNT_IDS.instagram, platform: 'instagram', status: 'failed', attempts: 2, next_retry_at: null, external_post_id: null, last_error: 'Batas API Instagram tercapai sementara.', published_at: null, platform_options: {}, locked_at: iso(-6, 7), updated_at: now },
  ];

  const templates = [
    { id: DEMO_TEMPLATE_IDS.promo, user_id: userId, title: 'Promo Harian', caption: 'Promo hari ini: [nama produk] spesial untuk kamu. Pesan sekarang sebelum habis!', hashtags: '#promo #umkm #tokolokal', updated_at: now },
    { id: DEMO_TEMPLATE_IDS.edukasi, user_id: userId, title: 'Tips Edukasi', caption: 'Tips singkat untuk [topik]. Simpan postingan ini biar gampang dicari lagi.', hashtags: '#tips #edukasi #umkmindonesia', updated_at: now },
    { id: DEMO_TEMPLATE_IDS.update, user_id: userId, title: 'Update Toko', caption: 'Update dari [nama toko]: kami buka jam [jam] hari ini. Sampai jumpa!', hashtags: '#update #infotoko #bisnislokal', updated_at: now },
  ];

  const profile = {
    id: userId,
    email,
    full_name: 'Demo Creator',
    role: 'user',
    timezone: 'Asia/Jakarta',
    updated_at: now,
  };

  return { profile, accounts, posts, targets, templates };
}
