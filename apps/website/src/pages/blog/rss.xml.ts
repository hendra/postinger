export const prerender = true;
import { blogPosts } from '../../data/blog';

export async function GET() {
  const items = blogPosts
    .map(
      (p) =>
        `<item><title><![CDATA[${p.title}]]></title><link>https://postinger.id/blog/${p.slug}</link><guid>https://postinger.id/blog/${p.slug}</guid><pubDate>${new Date(p.datePublished).toUTCString()}</pubDate><description><![CDATA[${p.description}]]></description></item>`,
    )
    .join('');
  const xml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>Blog Postinger.id</title><link>https://postinger.id/blog</link><description>Panduan scheduling TikTok, Instagram, dan update produk Postinger</description><language>id-ID</language><atom:link href="https://postinger.id/blog/rss.xml" rel="self" type="application/rss+xml"/>${items}</channel></rss>`;
  return new Response(xml, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
}
