export const prerender = true;

const site = 'https://postinger.id';
const staticRoutes = ['', '/harga', '/blog', '/kebijakan-privasi', '/syarat-ketentuan'];
const blogPosts = [
  { slug: 'cara-jadwalkan-tiktok', date: '2026-12-03' },
  { slug: 'cara-jadwalkan-instagram-reels', date: '2026-12-02' },
  { slug: 'jam-terbaik-posting-2026', date: '2026-12-01' },
  { slug: 'ai-caption-bahasa-indonesia', date: '2026-11-28' },
];

export async function GET() {
  const urls = [
    ...staticRoutes.map((r) => ({
      loc: `${site}${r || '/'}`,
      lastmod: '2026-12-03',
      changefreq: 'weekly',
      priority: r === '' ? '1.0' : '0.8',
    })),
    ...blogPosts.map((p) => ({
      loc: `${site}/blog/${p.slug}`,
      lastmod: p.date,
      changefreq: 'monthly',
      priority: '0.7',
    })),
  ];
  const xml = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls
    .map(
      (u) =>
        `<url><loc>${u.loc}</loc><lastmod>${u.lastmod}</lastmod><changefreq>${u.changefreq}</changefreq><priority>${u.priority}</priority></url>`,
    )
    .join('')}</urlset>`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml', 'Cache-Control': 'public, max-age=3600' } });
}
