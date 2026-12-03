export const PHASE1_PLATFORMS = ['youtube', 'instagram', 'facebook', 'tiktok'] as const;

export type Phase1Platform = (typeof PHASE1_PLATFORMS)[number];

export const FREE_TIER_QUOTAS = {
  maxAccountsPerPlatform: 1,
  maxScheduledPostsPerMonth: 15,
  maxVideoBytes: 52428800, // 50 MB
  maxImageBytes: 10485760, // 10 MB
} as const;

export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const ALLOWED_VIDEO_MIME_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'] as const;
export const ALLOWED_MEDIA_MIME_TYPES = [
  ...ALLOWED_IMAGE_MIME_TYPES,
  ...ALLOWED_VIDEO_MIME_TYPES,
] as const;

export const MESSAGES_ID = {
  UNAUTHORIZED: 'Sesi tidak valid atau sudah berakhir. Silakan masuk kembali.',
  FORBIDDEN: 'Anda tidak memiliki izin untuk mengakses sumber daya ini.',
  INVALID_INPUT: 'Data yang dikirim tidak valid.',
  INVALID_EMAIL: 'Format alamat email tidak valid.',
  INVALID_SCHEDULED_AT: 'Format waktu jadwal harus berupa tanggal ISO 8601 yang valid.',
  TARGET_ACCOUNTS_REQUIRED: 'Pilih minimal satu akun sosial media tujuan.',
  UNSUPPORTED_MIME_TYPE:
    'Format file tidak didukung. Gunakan JPG, PNG, WebP, MP4, MOV, atau WebM.',
  FILE_TOO_LARGE_IMAGE: 'Ukuran gambar maksimal 10 MB untuk paket Gratis.',
  FILE_TOO_LARGE_VIDEO: 'Ukuran video maksimal 50 MB untuk paket Gratis.',
  QUOTA_POSTS_EXCEEDED:
    'Kuota 15 postingan terjadwal bulan ini sudah habis. Hapus jadwal yang ada atau tunggu bulan depan.',
  QUOTA_ACCOUNTS_EXCEEDED:
    'Paket Gratis maksimal menghubungkan 1 akun per platform sosial media.',
  MEDIA_OWNERSHIP_INVALID: 'Media yang dipilih tidak ditemukan atau bukan milik akun Anda.',
  SUBSCRIBE_SUCCESS: 'Terima kasih! Email Anda telah terdaftar.',
  INTERNAL_ERROR: 'Terjadi kesalahan pada server. Silakan coba beberapa saat lagi.',
} as const;
