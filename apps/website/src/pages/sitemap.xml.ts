export const prerender = true;
import { blogPosts } from '../data/blog';

const site = (import.meta.env.SITE || import.meta.env.PUBLIC_SITE_URL || 'https://postinger-website.nicholash3ndra.workers.dev').replace(/\/$/, '');
const staticRoutes = ['', '/harga', '/blog', '/kebijakan-privasi', '/syarat-ketentuan', '/penghapusan-data'];

export async function GET() {
  const urls = [
    ...staticRoutes.map((r) => ({
      loc: `${site}${r || '/'}`,
      lastmod: r === '/kebijakan-privasi' || r === '/syarat-ketentuan' || r === '/penghapusan-data' ? '2026-12-11' : '2026-12-03',
      changefreq: 'weekly',
      priority: r === '' ? '1.0' : '0.8',
    })),
    ...blogPosts.map((p) => ({
      loc: `${site}/blog/${p.slug}`,
      lastmod: p.datePublished,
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
