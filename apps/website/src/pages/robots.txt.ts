export const prerender = true;

export async function GET() {
  const txt = `User-agent: *\nAllow: /\n\nSitemap: https://postinger.id/sitemap.xml\n`;
  return new Response(txt, { headers: { 'Content-Type': 'text/plain' } });
}
