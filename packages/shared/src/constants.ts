export const PHASE1_PLATFORMS = ['youtube', 'instagram', 'facebook', 'tiktok', 'threads', 'pinterest'] as const;

export type Phase1Platform = (typeof PHASE1_PLATFORMS)[number];

export const POST_STATUSES = [
  'draft',
  'pending_approval',
  'scheduled',
  'processing',
  'published',
  'partial_failed',
  'failed',
  'cancelled',
] as const;

export type PostStatus = (typeof POST_STATUSES)[number];

export const PLATFORM_LABELS: Record<Phase1Platform, string> = {
  youtube: 'YouTube',
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  threads: 'Threads',
  pinterest: 'Pinterest',
} as const;

export const MAX_BULK_CSV_ROWS = 20;
export const ANALYTICS_SYNC_COOLDOWN_MS = 5 * 60 * 1000;

export const MAX_CAROUSEL_ITEMS = 10;

export const FREE_TIER_QUOTAS = {
  maxAccountsPerPlatform: 3,
  /** null = unlimited scheduled content (no monthly quota). */
  maxScheduledPostsPerMonth: null as number | null,
  maxUploadsPending: 10,  // Max pending (unattached) uploads per user
  maxVideoBytes: 52428800, // 50 MB
  maxImageBytes: 10485760, // 10 MB
} as const;

/** Plan-level publication/storage/API/AI limits (source of truth: packages/shared/src/plans.ts). */
export const PLAN_QUOTA_COPY = {
  free: { dailyPublications: 10, monthlyPublications: 100, activeScheduled: 30, aiCredits: 30, apiRequests: 5000, storageMb: 500 },
  plus: { dailyPublications: 100, monthlyPublications: 3000, activeScheduled: 300, aiCredits: 300, apiRequests: 30000, storageMb: 5120 },
  pro: { dailyPublications: 300, monthlyPublications: 9000, activeScheduled: 1000, aiCredits: 1000, apiRequests: 100000, storageMb: 20480 },
} as const;

export const DAILY_PUBLISH_LIMITS: Record<Phase1Platform, number> = {
  youtube: 2,
  instagram: 5,
  facebook: 5,
  tiktok: 3,
  // Threads/Pinterest: conservative free-tier defaults; keep aligned with product policy.
  threads: 5,
  pinterest: 5,
} as const;

export function getDailyPublishLimit(platform: Phase1Platform): number {
  return DAILY_PUBLISH_LIMITS[platform];
}

export function getMaxAccountsPerPlatform(_platform: Phase1Platform): number {
  return FREE_TIER_QUOTAS.maxAccountsPerPlatform;
}

export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const ALLOWED_VIDEO_MIME_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'] as const;
export const ALLOWED_MEDIA_MIME_TYPES = [
  ...ALLOWED_IMAGE_MIME_TYPES,
  ...ALLOWED_VIDEO_MIME_TYPES,
] as const;

export const TIMEZONES = {
  'Asia/Jakarta': { label: 'WIB', name: 'WIB — Jakarta (UTC+7)', offset: '+07:00' },
  'Asia/Makassar': { label: 'WITA', name: 'WITA — Makassar (UTC+8)', offset: '+08:00' },
  'Asia/Jayapura': { label: 'WIT', name: 'WIT — Jayapura (UTC+9)', offset: '+09:00' },
} as const;
export type TimezoneId = keyof typeof TIMEZONES;
export const DEFAULT_TIMEZONE: TimezoneId = 'Asia/Jakarta';
export const TIMEZONE_IDS = Object.keys(TIMEZONES) as TimezoneId[];

export const MESSAGES_ID = {
  UNAUTHORIZED: 'Sesi tidak valid atau sudah berakhir. Silakan masuk kembali.',
  FORBIDDEN: 'Anda tidak memiliki izin untuk mengakses sumber daya ini.',
  INVALID_INPUT: 'Data yang dikirim tidak valid.',
  ANALYTICS_SYNC_COOLDOWN: 'Data analitik baru saja diperbarui. Coba lagi dalam beberapa menit.',
  ANALYTICS_PERMISSION_REQUIRED: 'Hubungkan ulang akun sosial media di menu Akun Sosial untuk mengaktifkan izin analitik.',
  INVALID_EMAIL: 'Format alamat email tidak valid.',
  INVALID_SCHEDULED_AT: 'Format waktu jadwal harus berupa tanggal ISO 8601 yang valid.',
  RESUME_REQUIRES_RESCHEDULE: 'Target yang sudah lewat jadwal harus dijadwalkan ulang sebelum dilanjutkan.',
  TARGET_ACCOUNTS_REQUIRED: 'Pilih minimal satu akun sosial media tujuan.',
  UNSUPPORTED_MIME_TYPE:
    'Format file tidak didukung. Gunakan JPG, PNG, WebP, MP4, MOV, atau WebM.',
  FILE_TOO_LARGE_IMAGE: 'Ukuran gambar maksimal 10 MB untuk paket Gratis.',
  FILE_TOO_LARGE_VIDEO: 'Ukuran video maksimal 50 MB untuk paket Gratis.',
  QUOTA_UPLOADS_EXCEEDED:
    'Kuota upload tercapai. Hapus media yang tidak terpakai atau buat postingan dahulu.',
  QUOTA_ACCOUNTS_EXCEEDED:
    'Batas akun media sosial pada paket Anda sudah tercapai. Upgrade paket untuk menghubungkan lebih banyak akun.',
  QUOTA_SOCIAL_PLATFORM_EXCEEDED:
    'Batas akun untuk platform ini pada paket Anda sudah tercapai. Putuskan akun lain atau upgrade paket.',
  PLATFORM_UNAVAILABLE:
    'Platform ini belum tersedia untuk koneksi atau publikasi baru.',
  PUBLISHING_MODE_INVALID:
    'Mode publikasi untuk platform ini tidak didukung atau tidak sesuai dengan media yang dipilih.',
  INSTAGRAM_STORY_MEDIA_INVALID:
    'Instagram Story membutuhkan tepat satu foto atau satu video.',
  FACEBOOK_STORY_MEDIA_INVALID:
    'Facebook Story membutuhkan tepat satu foto atau satu video tanpa tautan.',
  FACEBOOK_REEL_VIDEO_REQUIRED:
    'Facebook Reel membutuhkan tepat satu video.',
  YOUTUBE_SHORTS_ORIENTATION_INVALID:
    'YouTube Shorts membutuhkan video berorientasi vertikal atau persegi.',
  YOUTUBE_SHORTS_DURATION_INVALID:
    'Durasi video YouTube Shorts maksimal 3 menit.',
  QUOTA_USERS_EXCEEDED:
    'Batas anggota tim pada paket Anda sudah tercapai. Upgrade paket untuk menambah anggota tim.',
  QUOTA_WORKSPACES_EXCEEDED:
    'Batas workspace pada paket Anda sudah tercapai. Upgrade paket untuk membuat workspace tambahan.',
  WORKSPACE_READ_ONLY:
    'Workspace ini melebihi batas paket dan hanya dapat dibaca. Upgrade paket atau hapus workspace berlebih untuk mengaktifkan kembali.',
  QUOTA_POSTS_DAILY_EXCEEDED:
    'Kuota publikasi harian pada paket Anda sudah tercapai. Upgrade paket untuk mendapatkan kuota publikasi lebih banyak.',
  QUOTA_POSTS_MONTHLY_EXCEEDED:
    'Kuota publikasi bulanan pada paket Anda sudah tercapai. Upgrade paket untuk mendapatkan kuota publikasi lebih banyak.',
  QUOTA_SCHEDULED_ACTIVE_EXCEEDED:
    'Batas publikasi terjadwal aktif pada paket Anda sudah tercapai. Selesaikan, batalkan, atau upgrade paket untuk menjadwalkan lebih banyak konten.',
  QUOTA_STORAGE_EXCEEDED:
    'Penyimpanan media Anda sudah penuh. Hapus media yang tidak digunakan atau upgrade paket untuk menambah kapasitas.',
  QUOTA_AI_CREDITS_EXCEEDED:
    'Kredit AI Anda telah habis. Upgrade paket untuk mendapatkan lebih banyak kredit AI setiap bulan.',
  QUOTA_API_KEYS_EXCEEDED:
    'Batas API key aktif pada paket Anda sudah tercapai. Cabut API key yang tidak dipakai atau upgrade paket untuk menambah kapasitas.',
  QUOTA_API_MONTHLY_EXCEEDED:
    'Kuota permintaan API bulanan Anda telah habis. Upgrade paket untuk mendapatkan kuota API lebih besar.',
  TRIAL_NOT_ELIGIBLE:
    'Uji coba gratis 14 hari untuk paket ini sudah pernah digunakan.',
  TRIAL_ALREADY_ACTIVE:
    'Workspace ini sudah menggunakan paket berbayar atau uji coba yang sedang aktif.',
  DAILY_PUBLISH_LIMIT_REACHED:
    'Batas publikasi harian untuk akun ini sudah tercapai. Coba lagi setelah kuota harian reset.',
  PROVIDER_RATE_LIMITED:
    'Platform tujuan sedang membatasi permintaan. Postingan akan dicoba lagi nanti.',
  PROVIDER_QUOTA_EXHAUSTED:
    'Kuota API platform tujuan sedang habis. Postingan akan dicoba lagi setelah kuota tersedia.',
  MEDIA_OWNERSHIP_INVALID: 'Media yang dipilih tidak ditemukan atau bukan milik akun Anda.',
  MEDIA_REQUIRED: 'Platform yang dipilih memerlukan media. Unggah satu foto atau video.',
  MEDIA_TYPE_MISMATCH: 'Jenis media tidak cocok untuk platform yang dipilih.',
  MEDIA_VIDEO_REQUIRED: 'Platform yang dipilih membutuhkan file video (MP4/MOV/WebM).',
  YOUTUBE_VIDEO_REQUIRED: 'YouTube membutuhkan file video (MP4/MOV/WebM).',
  YOUTUBE_IMAGE_NOT_SUPPORTED: 'YouTube belum mendukung posting gambar. Unggah video untuk YouTube.',
  TIKTOK_VIDEO_REQUIRED: 'TikTok membutuhkan file video (MP4/MOV/WebM).',
  INSTAGRAM_MEDIA_REQUIRED: 'Instagram membutuhkan satu foto atau video.',
  MEDIA_UPLOAD_INCOMPLETE: 'Unggahan media belum selesai. Silakan unggah ulang.',
  MEDIA_ALREADY_ATTACHED: 'Media ini sudah dipakai pada postingan lain.',
  MEDIA_EXPIRED: 'Media sudah kedaluwarsa. Silakan unggah ulang.',
  PLATFORM_OPTIONS_REQUIRED:
    'Lengkapi pengaturan khusus untuk setiap platform yang dipilih.',
  YOUTUBE_TITLE_INVALID: 'Judul video wajib diisi, maksimal 100 karakter.',
  YOUTUBE_DESCRIPTION_TOO_LONG: 'Deskripsi video maksimal 5000 karakter.',
  YOUTUBE_PRIVACY_INVALID: 'Status privasi video tidak valid.',
  TIKTOK_PRIVACY_REQUIRED: 'Pilih tingkat privasi untuk postingan TikTok.',
  THREADS_MEDIA_REQUIRED: 'Threads membutuhkan satu gambar atau video untuk posting media.',
  THREADS_IMAGE_NOT_SUPPORTED: 'Threads tidak mendukung tipe media ini. Gunakan JPG, PNG, WebP, MP4, MOV, atau WebM.',
  PINTEREST_BOARD_REQUIRED: 'Pilih board Pinterest tujuan.',
  PINTEREST_LINK_REQUIRED: 'Link tujuan Pinterest wajib diisi.',
  PINTEREST_LINK_INVALID: 'Link tujuan Pinterest harus berupa URL https:// yang valid.',
  PINTEREST_MEDIA_REQUIRED: 'Pinterest membutuhkan satu gambar atau video.',
  PINTEREST_IMAGE_NOT_SUPPORTED: 'Pinterest tidak mendukung tipe media ini. Gunakan JPG, PNG, WebP, MP4, MOV, atau WebM.',
  CAPTION_REQUIRED: 'Caption wajib diisi.',
  ACCOUNT_IN_USE: 'Akun sosial media ini sedang dipakai pada postingan lain.',
  POST_IN_PROGRESS: 'Postingan sedang diproses dan tidak dapat diubah.',
  POST_NOT_CANCELLABLE: 'Postingan ini tidak dapat dibatalkan.',
  DRAFT_SAVED: 'Draf postingan berhasil disimpan.',
  SUBMITTED_FOR_APPROVAL: 'Postingan berhasil diajukan untuk persetujuan.',
  POST_APPROVED: 'Postingan berhasil disetujui.',
  POST_REJECTED: 'Postingan dikembalikan ke draf.',
  APPROVAL_REQUIRED:
    'Anggota tim harus mengajukan postingan untuk persetujuan sebelum dijadwalkan atau dipublikasikan.',
  DRAFT_EMPTY: 'Isi caption atau unggah minimal satu media untuk menyimpan draf.',
  OAUTH_DENIED: 'Izin akses ke akun sosial media ditolak.',
  OAUTH_STATE_INVALID:
    'Sesi koneksi akun tidak valid atau sudah berakhir. Silakan coba lagi.',
  OAUTH_EXCHANGE_FAILED: 'Gagal menghubungkan akun sosial media. Silakan coba lagi.',
  NO_SOCIAL_ACCOUNTS: 'Belum ada akun sosial media yang terhubung.',
  SUBSCRIBE_SUCCESS: 'Terima kasih! Email Anda telah terdaftar.',
  INTERNAL_ERROR: 'Terjadi kesalahan pada server. Silakan coba beberapa saat lagi.',
  OAUTH_FAILED: 'Koneksi akun gagal. Silakan coba lagi.',
  INSTAGRAM_IMAGE_JPEG_ONLY: 'Instagram untuk gambar hanya mendukung format JPEG (.jpg/.jpeg).',
  INSTAGRAM_IMAGE_TOO_LARGE: 'Ukuran gambar Instagram maksimal 8 MB.',
  INSTAGRAM_ASPECT_RATIO_INVALID: 'Rasio aspek gambar Instagram harus antara 4:5 sampai 1.91:1.',
  INSTAGRAM_IMAGE_MIN_WIDTH: 'Lebar gambar Instagram minimal 320 piksel.',
  INSTAGRAM_VIDEO_DURATION_INVALID: 'Durasi video Instagram harus antara 3 detik sampai 15 menit.',
  INSTAGRAM_HASHTAG_LIMIT: 'Instagram maksimal 30 hashtag per caption.',
  FACEBOOK_VIDEO_TOO_LONG: 'Durasi video Facebook maksimal 4 jam.',
  TIKTOK_CAPTION_TOO_LONG: 'Caption TikTok maksimal 2.200 karakter.',
  TIKTOK_RESOLUTION_TOO_LOW: 'Resolusi video TikTok minimal 360x360 piksel.',
  TIKTOK_VIDEO_DURATION_INVALID: 'Durasi video TikTok tidak sesuai batas akun/platform.',
  TIKTOK_BRANDED_SELF_ONLY_CONFLICT: 'Konten branded TikTok tidak boleh memakai privasi "Hanya Saya".',
  TIKTOK_MUSIC_CONSENT_REQUIRED: 'Konfirmasi penggunaan musik TikTok wajib dicentang.',
  YOUTUBE_VIDEO_DURATION_INVALID: 'Durasi video YouTube tidak valid.',
  YOUTUBE_TAGS_TOO_LONG: 'Total panjang tag YouTube maksimal 500 karakter.',
  THREADS_CAPTION_TOO_LONG: 'Caption Threads maksimal 500 karakter.',
  THREADS_IMAGE_TOO_LARGE: 'Ukuran gambar Threads maksimal 8 MB.',
  THREADS_IMAGE_MIN_WIDTH: 'Lebar gambar Threads minimal 320 piksel.',
  THREADS_ASPECT_RATIO_INVALID: 'Rasio aspek media Threads maksimal 10:1.',
  THREADS_VIDEO_TOO_LONG: 'Durasi video Threads maksimal 5 menit.',
  THREADS_TOPIC_TAG_INVALID: 'Topic tag Threads harus 1-50 karakter dan tidak boleh mengandung titik (.) atau ampersand (&).',
  PINTEREST_DESCRIPTION_TOO_LONG: 'Deskripsi Pinterest maksimal 500 karakter.',
  PINTEREST_IMAGE_MIN_SIZE: 'Ukuran gambar Pinterest minimal 100x100 piksel.',
  PINTEREST_VIDEO_DURATION_INVALID: 'Durasi video Pinterest harus antara 4 detik sampai 15 menit.',
  PINTEREST_ALT_TEXT_TOO_LONG: 'Alt text Pinterest maksimal 500 karakter.',
  ALT_TEXT_TOO_LONG: 'Alt text maksimal 1.000 karakter.',
  CAROUSEL_PLATFORM_NOT_SUPPORTED: 'Carousel hanya didukung untuk Instagram dan Pinterest.',
  CAROUSEL_TOO_MANY_ITEMS: 'Carousel maksimal 10 item media.',
  PINTEREST_CAROUSEL_MAX_ITEMS: 'Carousel Pinterest maksimal 5 gambar.',
  PINTEREST_CAROUSEL_IMAGE_ONLY: 'Carousel Pinterest hanya mendukung gambar (tanpa video).',
  INVALID_MEDIA_URL: 'Tautan media harus berupa URL HTTPS yang valid.',
} as const;
