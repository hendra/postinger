/// <reference path="../.astro/types.d.ts" />
/// <reference types="astro/client" />

// Cloudflare Worker runtime types
type Runtime = import('@astrojs/cloudflare').Runtime<Env>;

declare namespace App {
  interface Locals extends Runtime {}
}

interface Env {
  ASSETS: Fetcher;
  PUBLIC_SITE_URL: string;
  // Add your bindings here:
  // DB: D1Database;
  // CACHE: KVNamespace;
}
