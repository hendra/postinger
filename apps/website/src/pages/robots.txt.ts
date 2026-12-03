export const prerender = true;
export async function GET(){
  const txt = `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /dashboard\n\nSitemap: https://postinger.id/sitemap.xml`;
  return new Response(txt, { headers:{ 'Content-Type':'text/plain' } });
}
