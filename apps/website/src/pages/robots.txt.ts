export const prerender = true;

const disallowed = ["/api/", "/_astro/", "/cdn-cgi/"];

export async function GET() {
  const site = (import.meta.env.SITE || import.meta.env.PUBLIC_SITE_URL || 'https://jadwaloka-website.nicholash3ndra.workers.dev').replace(/\/$/, '');
  const lines = ["User-agent: *", "Allow: /"];
  for (const path of disallowed) lines.push(`Disallow: ${path}`);
  lines.push("", `Sitemap: ${site}/sitemap.xml`, "");
  return new Response(lines.join("\n"), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
