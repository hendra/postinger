export const prerender = true;

const AUTH_PATHS = ["/login", "/signin", "/signup", "/register"];

export async function GET() {
  const lines = ["User-agent: *", "Allow: /"];
  for (const path of AUTH_PATHS) lines.push(`Disallow: ${path}`);
  lines.push("", "Sitemap: https://postinger.id/sitemap.xml", "");
  return new Response(lines.join("\n"), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
