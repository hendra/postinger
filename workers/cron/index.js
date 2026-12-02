// Postinger Cron Worker — separate tiny Worker that triggers auto-publish every 5 min
// Deploy: cd workers/cron && npx wrangler deploy
// It just fetches https://postinger.id/api/cron/publish with CRON_SECRET
// Why separate? Astro Worker (main) serves pages. Cron Worker is the scheduler.
export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      const res = await fetch(`${env.PUBLIC_SITE_URL || 'https://postinger.id'}/api/cron/publish`, {
        headers: { 'x-cron-secret': env.CRON_SECRET || '' }
      });
      console.log('[cron] publish', res.status, await res.text().then(t=>t.slice(0,500)));
    })());
  },
  async fetch() {
    return new Response('Postinger Cron Worker — runs every 5 min via scheduled()', { headers:{'Content-Type':'text/plain'} });
  }
};
