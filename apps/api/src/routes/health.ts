import { Hono } from 'hono';
import { cachedJsonResponse } from '../lib/cache';
import type { AppEnv } from '../types';

export const healthRoutes = new Hono<AppEnv>();

healthRoutes.get('/', (c) => {
  return cachedJsonResponse(
    c,
    {
      ok: true,
      service: 'postinger-api',
      timestamp: new Date().toISOString(),
    },
    { maxAge: 60, sMaxAge: 60 }
  );
});
