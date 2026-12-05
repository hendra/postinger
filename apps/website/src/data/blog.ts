export type BlogPost = {
  slug: string;
  title: string;
  description: string;
  datePublished: string;
  dateModified?: string;
  readTime: string;
  category: string;
  author: string;
};

export const blogPosts: BlogPost[] = [
  {
    slug: 'cara-jadwalkan-tiktok',
    title: 'Cara Jadwalkan TikTok: Panduan Lengkap 2026 (Tanpa Ribet)',
    description: 'Cara menjadwalkan TikTok agar konsisten posting tiap hari, pakai Postinger atau TikTok Studio. Langkah, jam terbaik, dan template.',
    datePublished: '2026-12-03',
    readTime: '7 menit',
    category: 'TikTok',
    author: 'Tim Postinger.id',
  },
  {
    slug: 'cara-jadwalkan-instagram-reels',
    title: 'Cara Jadwalkan Instagram Reels Otomatis (2026)',
    description: 'Jadwalkan Reels, Feed, dan Story Instagram otomatis tanpa harus online jam 19:00. Panduan + checklist.',
    datePublished: '2026-12-02',
    readTime: '6 menit',
    category: 'Instagram',
    author: 'Tim Postinger.id',
  },
  {
    slug: 'jam-terbaik-posting-2026',
    title: 'Jam Terbaik Posting TikTok & Instagram 2026 [Data Indonesia]',
    description: 'Kapan audiens Indonesia paling aktif? Data jam terbaik posting TikTok & Instagram 2026 + cara cek jam terbaik akunmu.',
    datePublished: '2026-12-01',
    readTime: '5 menit',
    category: 'Analitik',
    author: 'Tim Postinger.id',
  },
  {
    slug: 'ai-caption-bahasa-indonesia',
    title: 'AI Caption Bahasa Indonesia: Status Fitur Postinger',
    description: 'Fitur AI Caption belum tersedia di MVP. Lihat fokus produk saat ini dan yang bisa kamu lakukan sekarang.',
    datePublished: '2026-11-28',
    readTime: '2 menit',
    category: 'Update',
    author: 'Tim Postinger.id',
  },
];

export function getBlogPost(slug: string) {
  return blogPosts.find((p) => p.slug === slug);
}

export function formatBlogDate(iso: string) {
  try {
    return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
  } catch {
    return iso;
  }
}
