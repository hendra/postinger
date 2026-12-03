import type { Context } from 'hono';

function getDefaultCache(): Cache | undefined {
  if (typeof caches === 'undefined') {
    return undefined;
  }
  return (caches as unknown as { default?: Cache }).default;
}

async function computeEtag(body: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < 16; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return `"${hex}"`;
}

/**
 * Returns a JSON response with ETag + Cache-Control headers and optional Cloudflare Edge Cache lookup.
 */
export async function cachedJsonResponse(
  c: Context,
  data: unknown,
  options: { maxAge?: number; sMaxAge?: number } = {}
): Promise<Response> {
  const maxAge = options.maxAge ?? 60;
  const sMaxAge = options.sMaxAge ?? maxAge;
  const cacheControl = `public, max-age=${maxAge}, s-maxage=${sMaxAge}`;

  const cache = getDefaultCache();
  const cacheKey = c.req.url;
  if (cache && c.req.method === 'GET') {
    const cached = await cache.match(cacheKey);
    if (cached) {
      const ifNoneMatch = c.req.header('If-None-Match');
      const cachedEtag = cached.headers.get('ETag');
      if (ifNoneMatch && cachedEtag && ifNoneMatch === cachedEtag) {
        return new Response(null, { status: 304, headers: cached.headers });
      }
      return cached;
    }
  }

  const body = JSON.stringify(data);
  const etag = await computeEtag(body);

  if (c.req.header('If-None-Match') === etag) {
    return new Response(null, {
      status: 304,
      headers: {
        ETag: etag,
        'Cache-Control': cacheControl,
      },
    });
  }

  const response = new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=UTF-8',
      'Cache-Control': cacheControl,
      ETag: etag,
    },
  });

  if (cache && c.req.method === 'GET') {
    const ctx = (c as unknown as { executionCtx?: { waitUntil: (p: Promise<unknown>) => void } })
      .executionCtx;
    if (ctx?.waitUntil) {
      ctx.waitUntil(cache.put(cacheKey, response.clone()));
    } else {
      await cache.put(cacheKey, response.clone());
    }
  }

  return response;
}
