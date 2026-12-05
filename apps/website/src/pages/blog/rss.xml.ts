export const prerender = true;
const posts=[
 {slug:'cara-jadwalkan-tiktok',title:'Cara Jadwalkan TikTok: Panduan Lengkap 2026',desc:'Cara menjadwalkan TikTok agar konsisten posting tiap hari.',date:'2026-12-03'},
 {slug:'cara-jadwalkan-instagram-reels',title:'Cara Jadwalkan Instagram Reels Otomatis (2026)',desc:'Jadwalkan Reels otomatis tanpa online jam 19:00.',date:'2026-12-02'},
 {slug:'jam-terbaik-posting-2026',title:'Jam Terbaik Posting TikTok & Instagram 2026',desc:'Data jam terbaik posting Indonesia 2026.',date:'2026-12-01'},
 {slug:'ai-caption-bahasa-indonesia',title:'AI Caption Bahasa Indonesia: Status Fitur Postinger',desc:'Fitur AI Caption belum tersedia di MVP Postinger.',date:'2026-11-28'},
];
export async function GET(){
  const items = posts.map(p=>`<item><title><![CDATA[${p.title}]]></title><link>https://postinger.id/blog/${p.slug}</link><guid>https://postinger.id/blog/${p.slug}</guid><pubDate>${new Date(p.date).toUTCString()}</pubDate><description><![CDATA[${p.desc}]]></description></item>`).join('');
  const xml=`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>Blog Postinger.id</title><link>https://postinger.id/blog</link><description>Panduan scheduling TikTok, Instagram, dan update produk Postinger</description><language>id-ID</language><atom:link href="https://postinger.id/blog/rss.xml" rel="self" type="application/rss+xml"/>${items}</channel></rss>`;
  return new Response(xml,{headers:{'Content-Type':'application/rss+xml; charset=utf-8','Cache-Control':'public, max-age=3600'}});
}
