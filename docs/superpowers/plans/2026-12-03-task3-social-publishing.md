# Task 3: Social Publishing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add social account OAuth, per-target publishing, retries, media cleanup, and admin tooling to `apps/api` so scheduled posts publish to YouTube, Instagram, Facebook, and TikTok on the free-tier stack.

**Architecture:** OAuth connect/callback routes store encrypted tokens in Supabase. A per-target claim RPC feeds a cron Worker that publishes through four platform adapters, refreshes tokens lazily, and finalizes posts. Reconciliation, cleanup, and failure-email sweeps make the cron crash-safe.

**Tech Stack:** bun workspaces, Turborepo, Hono, `@supabase/supabase-js`, `aws4fetch`, Zod, Vitest, Cloudflare Workers, Wrangler.

**Spec:** `docs/superpowers/specs/2026-12-03-task3-social-publishing-design.md`

## Global Constraints

- $0/month only: Workers Free (10 ms CPU, 100k requests/day, 5 cron triggers), Supabase Free, Brevo Free (300/day), Tigris Free (5 GB).
- Phase 1 platforms: `youtube`, `instagram`, `facebook`, `tiktok`.
- One active account per platform; 15 scheduled posts per user per UTC month.
- Media: one image ≤ 10 MB or one video ≤ 50 MB per post. Media is single-use.
- All UI copy, errors, and emails are Bahasa Indonesia.
- Never return `encrypted_access_token` or `encrypted_refresh_token` from any API response.
- YouTube uploads use the separate 100-calls/day `videos.insert` bucket; a quota error is a deferral, not an attempt.
- OAuth state is AES-GCM encrypted, expires in 10 minutes, and carries the TikTok PKCE verifier.
- Failed/partial-failed media is retained 7 days for admin retry; published/cancelled media is deleted.
- Cron runs every minute; the 15-minute wall-time limit is the budget for streaming YouTube uploads.

## Review Focus

1. **A YouTube target with an image or no media** must be rejected at `POST /v1/posts`, not fail later in the cron.
2. **A Meta callback with zero or multiple Pages/IG accounts** must never create a broken connected account; zero redirects with a Bahasa error, multiple go to the picker.
3. **A retry after partial success** must not re-publish targets that already succeeded.
4. **A crash after the last target update** must not leave the post stuck in `processing`; the next cron tick reconciles and sends the failure email once.
5. **Cancelling a processing post** must be rejected while a target is in flight, so media cannot be deleted mid-publish.

---

### Task 1: Shared Post Options, Media Rules, and Messages

**Files:**
- Modify: `packages/shared/src/constants.ts`
- Modify: `packages/shared/src/schemas.ts`
- Modify: `packages/shared/src/schemas.test.ts`

**Interfaces:**
- Produces: `YouTubeOptionsSchema`, `TikTokOptionsSchema`, `PlatformOptionsSchema`, `YouTubeOptions`, `TikTokOptions`, `PlatformOptions`.
- Produces: `mediaRequirementError(platforms: readonly Phase1Platform[], contentType: string | null): string | null`.
- Produces: `CreatePostSchema` with `platformOptions` and unique `targetAccountIds`.
- Produces: new `MESSAGES_ID` keys: `PLATFORM_OPTIONS_REQUIRED`, `TIKTOK_PRIVACY_REQUIRED`, `MEDIA_REQUIRED`, `MEDIA_TYPE_MISMATCH`, `MEDIA_UPLOAD_INCOMPLETE`, `MEDIA_ALREADY_ATTACHED`, `ACCOUNT_IN_USE`, `POST_IN_PROGRESS`, `POST_NOT_CANCELLABLE`, `MEDIA_EXPIRED`, `OAUTH_DENIED`, `OAUTH_STATE_INVALID`, `OAUTH_EXCHANGE_FAILED`, `NO_SOCIAL_ACCOUNTS`.

- [ ] **Step 1: Write the failing tests**

Add to `packages/shared/src/schemas.test.ts`:

```ts
import {
  CreatePostSchema,
  MESSAGES_ID,
  PlatformOptionsSchema,
  mediaRequirementError,
} from './index';

const UUID = '550e8400-e29b-41d4-a716-446655440000';

describe('PlatformOptionsSchema', () => {
  it('rejects youtube options without a title', () => {
    expect(PlatformOptionsSchema.safeParse({ youtube: {} }).success).toBe(false);
  });

  it('rejects tiktok options without privacyLevel', () => {
    expect(PlatformOptionsSchema.safeParse({ tiktok: {} }).success).toBe(false);
  });

  it('accepts the Phase 1 option set', () => {
    expect(
      PlatformOptionsSchema.safeParse({
        youtube: { title: 'Cara bikin konten', privacyStatus: 'private' },
        tiktok: { privacyLevel: 'SELF_ONLY', disableComment: true },
      }).success
    ).toBe(true);
  });
});

describe('CreatePostSchema platform options and uniqueness', () => {
  it('rejects duplicate targetAccountIds', () => {
    const res = CreatePostSchema.safeParse({
      caption: 'Halo',
      scheduledAt: '2026-12-10T10:00:00Z',
      targetAccountIds: [UUID, UUID],
    });
    expect(res.success).toBe(false);
  });

  it('rejects more than one media asset', () => {
    const res = CreatePostSchema.safeParse({
      caption: 'Halo',
      scheduledAt: '2026-12-10T10:00:00Z',
      targetAccountIds: [UUID],
      mediaAssetIds: [UUID, '550e8400-e29b-41d4-a716-446655440001'],
    });
    expect(res.success).toBe(false);
  });

  it('accepts platformOptions keyed by platform', () => {
    const res = CreatePostSchema.safeParse({
      caption: 'Halo',
      scheduledAt: '2026-12-10T10:00:00Z',
      targetAccountIds: [UUID],
      platformOptions: { youtube: { title: 'Judul', privacyStatus: 'public' } },
    });
    expect(res.success).toBe(true);
  });
});

describe('mediaRequirementError', () => {
  it('rejects YouTube with an image', () => {
    expect(mediaRequirementError(['youtube'], 'image/jpeg')).toBe(
      MESSAGES_ID.MEDIA_TYPE_MISMATCH
    );
  });

  it('rejects Instagram with no media', () => {
    expect(mediaRequirementError(['instagram'], null)).toBe(MESSAGES_ID.MEDIA_REQUIRED);
  });

  it('allows Facebook with no media', () => {
    expect(mediaRequirementError(['facebook'], null)).toBeNull();
  });

  it('allows a video for mixed YouTube and Instagram', () => {
    expect(mediaRequirementError(['youtube', 'instagram'], 'video/mp4')).toBeNull();
  });

  it('rejects an image for mixed YouTube and Instagram', () => {
    expect(mediaRequirementError(['youtube', 'instagram'], 'image/png')).toBe(
      MESSAGES_ID.MEDIA_TYPE_MISMATCH
    );
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun run --filter @jadwaloka/shared test`

Expected: FAIL — `PlatformOptionsSchema` and `mediaRequirementError` are not exported.

- [ ] **Step 3: Implement the shared schemas and messages**

In `packages/shared/src/constants.ts`, add the message keys with Bahasa Indonesia copy. In `packages/shared/src/schemas.ts`:

```ts
export const YouTubeOptionsSchema = z.object({
  title: z.string().trim().min(1).max(100),
  description: z.string().max(5000).optional(),
  privacyStatus: z.enum(['public', 'unlisted', 'private']).default('private'),
});

export const TikTokOptionsSchema = z.object({
  privacyLevel: z.enum([
    'PUBLIC_TO_EVERYONE',
    'MUTUAL_FOLLOW_FRIENDS',
    'FOLLOWER_OF_CREATOR',
    'SELF_ONLY',
  ]),
  disableComment: z.boolean().default(false),
  disableDuet: z.boolean().default(false),
  disableStitch: z.boolean().default(false),
});

export const PlatformOptionsSchema = z
  .object({
    youtube: YouTubeOptionsSchema.optional(),
    tiktok: TikTokOptionsSchema.optional(),
    instagram: z.object({}).optional(),
    facebook: z.object({}).optional(),
  })
  .strict();

export type YouTubeOptions = z.infer<typeof YouTubeOptionsSchema>;
export type TikTokOptions = z.infer<typeof TikTokOptionsSchema>;
export type PlatformOptions = z.infer<typeof PlatformOptionsSchema>;

const IMAGE_TYPES = new Set<string>(ALLOWED_IMAGE_MIME_TYPES);
const VIDEO_TYPES = new Set<string>(ALLOWED_VIDEO_MIME_TYPES);

export function mediaRequirementError(
  platforms: readonly Phase1Platform[],
  contentType: string | null
): string | null {
  const needsVideo = platforms.some((p) => p === 'youtube' || p === 'tiktok');
  const needsMedia = needsVideo || platforms.includes('instagram');
  const isVideo = contentType !== null && VIDEO_TYPES.has(contentType);
  const isImage = contentType !== null && IMAGE_TYPES.has(contentType);

  if (needsMedia && contentType === null) return MESSAGES_ID.MEDIA_REQUIRED;
  if (needsVideo && !isVideo) return MESSAGES_ID.MEDIA_TYPE_MISMATCH;
  if (platforms.includes('instagram') && !isVideo && !isImage) {
    return MESSAGES_ID.MEDIA_TYPE_MISMATCH;
  }
  return null;
}
```

Add `platformOptions: PlatformOptionsSchema.optional().default({})` to `CreatePostSchema`, and a `.refine` that rejects duplicate `targetAccountIds`. Keep `mediaAssetIds` at max 1.

- [ ] **Step 4: Run tests to verify they pass**

Run: `bun run --filter @jadwaloka/shared test`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/constants.ts packages/shared/src/schemas.ts packages/shared/src/schemas.test.ts
git commit -m "feat(shared): add platform post options and media rules"
```

---

### Task 2: Database Migration, RPCs, and Types

**Files:**
- Create: `packages/db/supabase/migrations/0002_task3_social_publishing.sql`
- Create: `packages/db/supabase/tests/0002_task3.sql`
- Modify: `packages/db/src/types.ts`

**Interfaces:**
- Produces: columns `post_targets.platform_options`, `post_targets.locked_at`, `social_accounts.pending_group_id`, `media_assets.attached_post_id`, `posts.finalized_at`, `posts.failure_notified_at`.
- Produces: status values `social_accounts.status = 'pending'`, `media_assets.status in ('pending','attached','deleted')`.
- Produces: `claim_due_targets(p_limit int)` returns `setof post_targets`.
- Produces: `finalize_post(p_post_id uuid)` returns `{ status: PostStatus, terminal: boolean, transitioned: boolean, media_asset_ids: string[] }`.
- Produces: `Database['public']['Functions']['claim_due_targets']` and `['finalize_post']` types.

- [ ] **Step 1: Write the failing SQL test**

Create `packages/db/supabase/tests/0002_task3.sql`:

```sql
begin;
set local session_replication_role = replica;

do $$ begin
  if not exists (select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'post_targets'
      and column_name = 'platform_options') then
    raise exception 'post_targets.platform_options missing';
  end if;
  if not exists (select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'media_assets'
      and column_name = 'attached_post_id') then
    raise exception 'media_assets.attached_post_id missing';
  end if;
  if not exists (select 1 from pg_proc where proname = 'claim_due_targets') then
    raise exception 'claim_due_targets missing';
  end if;
  if not exists (select 1 from pg_proc where proname = 'finalize_post') then
    raise exception 'finalize_post missing';
  end if;
end $$;

insert into public.social_accounts
  (id, user_id, platform, platform_account_id, account_name, encrypted_access_token)
values
  ('11111111-1111-4111-8111-111111111111',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   'instagram', 'ig-test', 'Test IG', 'v1:iv:cipher');

insert into public.posts (id, user_id, caption, scheduled_at, status)
values
  ('22222222-2222-4222-8222-222222222222',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   'Test', now() - interval '1 minute', 'scheduled');

insert into public.post_targets
  (id, post_id, user_id, social_account_id, platform, status, platform_options)
values
  ('33333333-3333-4333-8333-333333333333',
   '22222222-2222-4222-8222-222222222222',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   '11111111-1111-4111-8111-111111111111',
   'instagram', 'pending', '{}');

do $$ declare claimed int; polled text; final jsonb; begin
  select count(*) into claimed from public.claim_due_targets(10);
  if claimed <> 1 then raise exception 'claim_due_targets claimed %', claimed; end if;

  select status into polled from public.post_targets
   where id = '33333333-3333-4333-8333-333333333333';
  if polled <> 'processing' then raise exception 'target not processing: %', polled; end if;

  update public.post_targets set status = 'published'
   where id = '33333333-3333-4333-8333-333333333333';

  select public.finalize_post('22222222-2222-4222-8222-222222222222') into final;
  if final ->> 'status' <> 'published' or not (final ->> 'terminal')::boolean then
    raise exception 'finalize_post returned %', final;
  end if;
end $$;

rollback;
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `psql "$TEST_DATABASE_URL" -f packages/db/supabase/tests/0002_task3.sql`

Expected: FAIL — `post_targets.platform_options missing`.

- [ ] **Step 3: Write the migration and update the types**

Migration contents:

- Extend `social_accounts` status check to include `'pending'`; add `pending_group_id uuid`; indexes `idx_social_accounts_pending_group` and `idx_social_accounts_user_status`.
- Extend `media_assets` status check to `('pending','attached','deleted')`; add `attached_post_id uuid references public.posts(id) on delete set null`; indexes `idx_media_assets_status_created` and `idx_media_assets_attached_post`.
- Add `post_targets.platform_options jsonb not null default '{}'`, `post_targets.locked_at timestamptz`, and `idx_post_targets_claim`.
- Add `posts.finalized_at timestamptz`, `posts.failure_notified_at timestamptz`.
- `claim_due_targets(p_limit int default 20)`: `security definer`, `set search_path = public`, `revoke all ... from public, anon, authenticated`, `grant execute ... to service_role`. Claim pending due targets and stale processing targets with `for update skip locked`, set target `processing`/`locked_at`, and set parent posts from `scheduled` to `processing`.
- `finalize_post(p_post_id uuid)`: `security definer`, lock the post row, compute the status, set `finalized_at` on the transition, and return `jsonb` with `status`, `terminal`, `transitioned`, `media_asset_ids`. Grant only to `service_role`.

Update `packages/db/src/types.ts` with the new columns, status unions, and function signatures.

- [ ] **Step 4: Run the SQL test to verify it passes**

Run: `psql "$TEST_DATABASE_URL" -f packages/db/supabase/tests/0002_task3.sql`

Expected: PASS — no exceptions.

- [ ] **Step 5: Run typecheck**

Run: `bun run --filter @jadwaloka/db typecheck`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/db/supabase/migrations/0002_task3_social_publishing.sql packages/db/supabase/tests/0002_task3.sql packages/db/src/types.ts
git commit -m "feat(db): add social publishing columns, claim targets, and finalize post"
```

---

### Task 3: OAuth State and Provider Library

**Files:**
- Create: `apps/api/src/lib/oauth-state.ts`
- Create: `apps/api/src/lib/oauth.ts`
- Create: `apps/api/src/lib/oauth.test.ts`
- Modify: `apps/api/src/types.ts`

**Interfaces:**
- Produces: `OAuthStatePayload = { purpose: 'oauth_state'; userId: string; platform: Platform; exp: number; nonce: string; codeVerifier?: string }`.
- Produces: `encodeOAuthState(payload, key): Promise<string>`, `decodeOAuthState(state, key, now = Date.now()): Promise<OAuthStatePayload | null>`.
- Produces: `generateCodeVerifier(): string`, `codeChallengeS256(verifier): Promise<string>`.
- Produces: `buildOAuthUrl(platform, state, env, redirectUri, codeVerifier?): string`.
- Produces: `exchangeOAuthCode(platform, code, env, redirectUri, codeVerifier?): Promise<OAuthTokens>`.
- Produces: `refreshOAuthToken(platform, refreshToken, env): Promise<OAuthTokens>`.
- Produces: `discoverAccounts(platform, tokens, env): Promise<OAuthAccountCandidate[]>`.
- Produces: `OAuthTokens = { accessToken: string; refreshToken: string | null; expiresAt: string | null }`.
- Produces: `OAuthAccountCandidate = { platformAccountId: string; accountName: string; avatarUrl: string | null; accessToken: string; refreshToken: string | null; expiresAt: string | null }`.
- Env additions: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `META_APP_ID`, `META_APP_SECRET`, `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`.

- [ ] **Step 1: Write the failing tests**

Create `apps/api/src/lib/oauth.test.ts` covering:

```ts
it('round-trips encrypted state', async () => {
  const state = await encodeOAuthState(payload, KEY);
  await expect(decodeOAuthState(state, KEY, NOW)).resolves.toEqual(payload);
});

it('rejects tampered state', async () => {
  const state = await encodeOAuthState(payload, KEY);
  await expect(decodeOAuthState(`${state}x`, KEY, NOW)).resolves.toBeNull();
});

it('rejects expired state', async () => {
  const state = await encodeOAuthState(payload, KEY);
  await expect(decodeOAuthState(state, KEY, payload.exp + 1)).resolves.toBeNull();
});

it('builds the YouTube consent URL with offline access', async () => {
  const url = new URL(buildOAuthUrl('youtube', 'state-1', ENV, 'https://api.test/cb'));
  expect(url.origin).toBe('https://accounts.google.com');
  expect(url.searchParams.get('access_type')).toBe('offline');
  expect(url.searchParams.get('prompt')).toBe('consent');
  expect(url.searchParams.get('scope')).toContain('youtube.upload');
});

it('builds a TikTok PKCE URL', async () => {
  const verifier = generateCodeVerifier();
  const url = new URL(
    buildOAuthUrl('tiktok', 'state-1', ENV, 'https://api.test/cb', verifier)
  );
  expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  expect(url.searchParams.get('code_challenge')).toBe(await codeChallengeS256(verifier));
});

it('maps a YouTube token response', async () => {
  mockFetch({ access_token: 'a', refresh_token: 'r', expires_in: 3600 });
  await expect(exchangeOAuthCode('youtube', 'code', ENV, 'https://api.test/cb')).resolves.toMatchObject({
    accessToken: 'a',
    refreshToken: 'r',
  });
});

it('discovers multiple Meta Pages and Instagram accounts', async () => {
  mockFetch({ data: [pageWithIg, pageWithoutIg] });
  await expect(discoverAccounts('facebook', tokens, ENV)).resolves.toHaveLength(2);
  await expect(discoverAccounts('instagram', tokens, ENV)).resolves.toEqual([
    expect.objectContaining({ platformAccountId: 'ig-1', accountName: 'ig-name' }),
  ]);
});
```

Also cover YouTube channel discovery, TikTok user info, and refresh responses.

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun run --filter @jadwaloka/api test -- src/lib/oauth.test.ts`

Expected: FAIL — modules not found.

- [ ] **Step 3: Implement the OAuth state and provider library**

- `oauth-state.ts`: use `encryptToken`/`decryptToken` with a `purpose` check and `exp <= now` rejection. Encode to base64url.
- `oauth.ts`: constants `META_GRAPH_VERSION = 'v21.0'`, provider URLs, form/JSON helpers. Implement the exact endpoints and field mappings from the spec. Throw `OAuthProviderError` with a stable `code` on non-OK responses.
- Add the six OAuth env vars to `Env` in `apps/api/src/types.ts`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `bun run --filter @jadwaloka/api test -- src/lib/oauth.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/lib/oauth-state.ts apps/api/src/lib/oauth.ts apps/api/src/lib/oauth.test.ts apps/api/src/types.ts
git commit -m "feat(api): add OAuth state, provider URLs, exchange, and discovery"
```

---

### Task 4: Social Account Routes

**Files:**
- Create: `apps/api/src/routes/social-accounts.ts`
- Create: `apps/api/src/routes/social-accounts.test.ts`
- Create: `apps/api/src/test/helpers.ts`
- Modify: `apps/api/src/index.ts`

**Interfaces:**
- Consumes: Task 3 OAuth functions, `encryptToken`, `authMiddleware`, `createSupabaseAdmin`.
- Produces: `socialAccountRoutes` Hono with:
  - `GET /` → `{ accounts }`
  - `GET /connect/:platform` → `{ url }`
  - `GET /callback/:platform` → 302 to the app
  - `POST /:id/activate` → `{ account }`
  - `DELETE /:id` → `{ ok: true }`

- [ ] **Step 1: Write the failing route tests**

Create `apps/api/src/test/helpers.ts` with the `createBuilder` pattern from `api.test.ts`, plus `TEST_ENV` including `FRONTEND_APP_URL: 'https://app.jadwaloka.test'` and OAuth credentials.

Create `apps/api/src/routes/social-accounts.test.ts` covering:

- `GET /connect/youtube` returns `{ url }` containing Google and the encrypted state.
- `GET /connect/youtube` returns `409` with `QUOTA_ACCOUNTS_EXCEEDED` when an active YouTube account exists.
- `GET /callback/youtube?state=bad&code=x` redirects to `https://app.jadwaloka.test/accounts?error=oauth_state_invalid`.
- A single YouTube candidate inserts a `connected` account and redirects to `?connected=youtube`.
- Two Meta candidates insert `pending` rows and redirect to `?connect_group=<uuid>`.
- Zero candidates redirect to `?error=no_accounts`.
- `GET /?status=pending&group=<id>` returns pending candidates without token fields.
- `POST /:id/activate` connects one candidate, deletes its siblings, and returns safe fields.
- `POST /:id/activate` returns `409` when an active account already exists.
- `DELETE /:id` returns `409` when pending/processing targets exist.
- `DELETE /:id` sets `revoked`, clears token columns, and returns `{ ok: true }` otherwise.

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun run --filter @jadwaloka/api test -- src/routes/social-accounts.test.ts`

Expected: FAIL — route module not found.

- [ ] **Step 3: Implement the routes**

Mount `socialAccountRoutes` at `/v1/social-accounts` in `apps/api/src/index.ts`.

Implementation rules:

- `connect` checks active accounts (`connected`, `expired`, `error`) for the platform; `409` if any.
- TikTok generates a verifier, puts it in the encrypted state, and passes it to `buildOAuthUrl`.
- `callback` is public. It reads `error` first, then validates state, then exchanges and discovers.
- Single candidate: upsert by `(user_id, platform, platform_account_id)` with `status = 'connected'`, `pending_group_id = null`.
- Multiple candidates: upsert each with `status = 'pending'` and a fresh `pending_group_id`; redirect with the group.
- `activate` checks quota, updates the candidate to `connected`, and deletes the other rows in the same group.
- `delete` soft-revokes and clears encrypted tokens; it does not delete history rows.
- Never select token columns into a response.

- [ ] **Step 4: Run tests to verify they pass**

Run: `bun run --filter @jadwaloka/api test -- src/routes/social-accounts.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/routes/social-accounts.ts apps/api/src/routes/social-accounts.test.ts apps/api/src/test/helpers.ts apps/api/src/index.ts
git commit -m "feat(api): add social account connect, callback, activation, and revoke"
```

---

### Task 5: Posts API — Options, Atomic Media Attach, and Cancel Rules

**Files:**
- Modify: `apps/api/src/routes/posts.ts`
- Create: `apps/api/src/routes/posts.test.ts`
- Modify: `apps/api/src/lib/tigris.ts`
- Create: `apps/api/src/lib/tigris.test.ts`

**Interfaces:**
- Produces: `headTigrisObject(params: DeleteObjectParams): Promise<boolean>` in `lib/tigris.ts`.
- Consumes: `CreatePostSchema`, `mediaRequirementError`, `PlatformOptionsSchema`.
- `POST /v1/posts` stores `platform_options` on each target and attaches at most one media asset.
- `DELETE /v1/posts/:id` implements the cancel rules.

- [ ] **Step 1: Write the failing tests**

`tigris.test.ts`: `headTigrisObject` returns `true` for `200`, `false` for `404`, and throws for `500`.

`posts.test.ts` covers:

- YouTube target without `platformOptions.youtube.title` → `400` `PLATFORM_OPTIONS_REQUIRED`.
- TikTok target without `platformOptions.tiktok.privacyLevel` → `400` `TIKTOK_PRIVACY_REQUIRED`.
- Options for a platform not in the target list → `400`.
- YouTube target with an image → `400` `MEDIA_TYPE_MISMATCH`.
- Instagram target with no media → `400` `MEDIA_REQUIRED`.
- Facebook target with no media → `201`.
- Asset with `status != 'pending'` → `409` `MEDIA_ALREADY_ATTACHED`.
- HEAD returns `false` → `400` `MEDIA_UPLOAD_INCOMPLETE`.
- Atomic attach update returns no row → `409` `MEDIA_ALREADY_ATTACHED`.
- Target insert failure rolls the asset back to `pending`/`attached_post_id = null`.
- `DELETE` on `scheduled` → `cancelled`.
- `DELETE` on `processing` with one `processing` target → `409` `POST_IN_PROGRESS`.
- `DELETE` on `partial_failed` → `cancelled`, published targets remain `published`.
- `DELETE` on `published` → `409` `POST_NOT_CANCELLABLE`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun run --filter @jadwaloka/api test -- src/routes/posts.test.ts src/lib/tigris.test.ts`

Expected: FAIL.

- [ ] **Step 3: Implement the route and HEAD helper**

Order inside `POST /v1/posts`:

1. Validate the schema.
2. Fetch target accounts (`id, platform, status`); require all connected and owned.
3. Validate platform options presence and relevance.
4. If media is present: fetch the asset (`id, user_id, object_key, content_type, status`), require `pending`, run `mediaRequirementError`, and HEAD the object.
5. Insert the post.
6. Atomically claim the asset: `update media_assets set status='attached', attached_post_id=<post.id> where id=<asset.id> and user_id=<user.id> and status='pending' returning id`.
7. Insert targets with `platform_options = platformOptions[platform] ?? {}`.
8. On any failure after step 5, roll the asset back to `pending`/`attached_post_id = null` and delete the post.
9. If no media, still run `mediaRequirementError` with `null`; YouTube/TikTok/Instagram reject it.

`DELETE` rules are exactly the spec's cancel section. Use `coalesce(finalized_at, now())` and leave published targets untouched. Do not delete media in the route.

- [ ] **Step 4: Run tests to verify they pass**

Run: `bun run --filter @jadwaloka/api test -- src/routes/posts.test.ts src/lib/tigris.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/routes/posts.ts apps/api/src/routes/posts.test.ts apps/api/src/lib/tigris.ts apps/api/src/lib/tigris.test.ts
git commit -m "feat(api): validate platform options, attach media atomically, and cancel safely"
```

---

### Task 6: Platform Publishers

**Files:**
- Create: `apps/api/src/publishers/types.ts`
- Create: `apps/api/src/publishers/http.ts`
- Create: `apps/api/src/publishers/youtube.ts`
- Create: `apps/api/src/publishers/instagram.ts`
- Create: `apps/api/src/publishers/facebook.ts`
- Create: `apps/api/src/publishers/tiktok.ts`
- Create: `apps/api/src/publishers/index.ts`
- Create: `apps/api/src/publishers/publishers.test.ts`

**Interfaces:**
- Produces: `PublisherError` with `{ retryable: boolean; status?: number; code?: string; deferral?: 'youtube_quota' }`.
- Produces: `PublishInput = { platform: Platform; accessToken: string; platformAccountId: string; caption: string; options: Record<string, unknown>; media: { url: string; contentType: string; sizeBytes: number } | null }`.
- Produces: `SocialPublisher = { publish(input: PublishInput): Promise<{ externalPostId: string }> }`.
- Produces: `getPublisher(platform: Platform): SocialPublisher`.

- [ ] **Step 1: Write the failing publisher tests**

Use `vi.stubGlobal('fetch', ...)` and assert the request sequence:

- YouTube: init request contains `uploadType=resumable`, the title/privacy metadata, and `X-Upload-Content-Length`; the PUT uses the `Location` header; returns `{ externalPostId: 'vid-1' }`.
- YouTube `403` with reason `quotaExceeded` throws `PublisherError` with `deferral === 'youtube_quota'`.
- Instagram: container → status poll → publish; returns the published media ID.
- Facebook: `/feed` for text, `/photos` for image, `/videos` for video.
- TikTok: init → status poll; returns `publicaly_available_post_id[0]` or the publish ID.
- Meta HTTP `400` with code `4` is retryable; code `100` is not.
- TikTok `rate_limit_exceeded` is retryable; `invalid_params` is not.

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun run --filter @jadwaloka/api test -- src/publishers/publishers.test.ts`

Expected: FAIL — publishers not found.

- [ ] **Step 3: Implement the publishers**

- `http.ts`: `readProviderError(res)` returns `{ status, code, message, body }`; `parseJson(res)`.
- `youtube.ts`: resumable init, stream `fetch(media.url).body` into the `Location` PUT with `Content-Length`, parse the video resource.
- `instagram.ts`: create container, poll `status_code` every 5 s up to 24 times, then publish.
- `facebook.ts`: choose `/feed`, `/photos`, or `/videos` from the media type.
- `tiktok.ts`: `PULL_FROM_URL` init, poll `status/fetch` every 5 s up to 24 times.
- `index.ts`: `getPublisher` switch.
- `types.ts`: `PublisherError` and interfaces.

- [ ] **Step 4: Run tests to verify they pass**

Run: `bun run --filter @jadwaloka/api test -- src/publishers/publishers.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/publishers
git commit -m "feat(api): add YouTube, Instagram, Facebook, and TikTok publishers"
```

---

### Task 7: Cron Publisher, Reconciliation, and Cleanup

**Files:**
- Create: `apps/api/src/cron/publisher.ts`
- Create: `apps/api/src/cron/publisher.test.ts`
- Create: `apps/api/src/cron/time.ts`
- Create: `apps/api/src/cron/time.test.ts`
- Modify: `apps/api/src/index.ts`

**Interfaces:**
- Produces: `runScheduledPublisher(env: Env): Promise<{ claimed: number; published: number; failed: number; deferred: number; cleaned: number }>`.
- Produces: `nextPacificMidnight(now?: Date): string`.
- `apps/api/src/index.ts` exports `default { fetch: app.fetch, scheduled }`.

- [ ] **Step 1: Write the failing tests**

`time.test.ts`:

```ts
it('returns the next midnight Pacific in UTC', () => {
  expect(nextPacificMidnight(new Date('2026-12-03T12:00:00Z'))).toBe(
    '2026-12-04T08:00:00.000Z'
  );
});
```

`publisher.test.ts` covers:

- Empty `claim_due_targets` makes no publisher calls but still runs sweeps.
- Success updates the target to `published`, inserts a success log, and calls `finalize_post`.
- Retryable failure sets `pending`, `next_retry_at`, and increments attempts.
- Exhausted target (`attempts >= 3`) sets `failed`.
- Non-retryable failure sets `failed`.
- YouTube quota deferral sets `pending`, `next_retry_at` to the next Pacific midnight, and leaves attempts unchanged.
- Token refresh failure marks the account `expired` and fails the target non-retryably.
- Reconciliation finalizes a `processing` post whose targets are all terminal.
- Failure email is sent once and sets `failure_notified_at`.
- Media cleanup deletes published/cancelled media and keeps failed media younger than 7 days.
- Pending social accounts and media assets older than 24 hours are pruned.

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun run --filter @jadwaloka/api test -- src/cron`

Expected: FAIL.

- [ ] **Step 3: Implement the cron**

`runScheduledPublisher`:

1. Create the service-role Supabase client.
2. `claim_due_targets(20)`.
3. If targets were claimed, fetch targets with embedded posts and accounts, fetch media assets by ID, decrypt tokens, refresh when expiring, call `getPublisher`, and update each target/log.
4. Call `finalize_post` for each touched post.
5. Run `reconcileProcessingPosts`, `cleanupTerminalMedia`, `notifyFailures`, and `prunePending`.
6. Return counters.

Use a chunked `Promise.all` with size 4. Use `nextPacificMidnight` for quota deferrals. Backoff: 1 min, 5 min, 15 min.

Add `scheduled` to the default export in `apps/api/src/index.ts`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `bun run --filter @jadwaloka/api test -- src/cron`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/cron apps/api/src/index.ts
git commit -m "feat(api): add cron publisher, reconciliation, and cleanup sweeps"
```

---

### Task 8: Admin Routes

**Files:**
- Create: `apps/api/src/routes/admin.ts`
- Create: `apps/api/src/routes/admin.test.ts`
- Modify: `apps/api/src/index.ts`

**Interfaces:**
- Produces: `adminRoutes` Hono with:
  - `GET /stats`
  - `GET /users?q=&limit=&offset=`
  - `GET /posts?status=&platform=&userId=&limit=&offset=`
  - `POST /posts/:id/retry`
  - `GET /logs?type=email|publish&limit=50`

- [ ] **Step 1: Write the failing tests**

Cover:

- `GET /stats` returns `403` for `role = 'user'` and `200` for `role = 'admin'`.
- `GET /users?q=halo` returns safe profile fields and strips nothing sensitive.
- `GET /posts?status=failed&platform=youtube` applies both filters and embeds safe target/account metadata.
- `POST /posts/:id/retry` resets only failed targets, sets the post to `processing`, and returns the count.
- `POST /posts/:id/retry` returns `409` `MEDIA_EXPIRED` when the attached media was deleted.
- `GET /logs?type=email` returns email logs; `type=publish` returns publish logs.

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun run --filter @jadwaloka/api test -- src/routes/admin.test.ts`

Expected: FAIL.

- [ ] **Step 3: Implement the admin routes**

Mount `adminRoutes` at `/v1/admin` with `authMiddleware` and `adminMiddleware`.

- Stats uses `rpc('get_admin_stats')`.
- Users uses `profiles` with `id, email, full_name, role, created_at`; sanitize `q` by removing `,()` before the `or` filter.
- Posts embeds `post_targets` and safe `social_accounts` fields; filters by status/platform/user.
- Retry checks `status in ('failed','partial_failed')`, checks the attached media still exists, resets failed targets to `pending` with `attempts = 0`, `next_retry_at = now()`, `locked_at = null`, and sets the post to `processing` with `finalized_at = null`, `failure_notified_at = null`.
- Logs selects the requested log table with a limit.

- [ ] **Step 4: Run tests to verify they pass**

Run: `bun run --filter @jadwaloka/api test -- src/routes/admin.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/routes/admin.ts apps/api/src/routes/admin.test.ts apps/api/src/index.ts
git commit -m "feat(api): add admin stats, users, posts, retry, and logs"
```

---

### Task 9: Wire Routes, Env Docs, and Full Verification

**Files:**
- Modify: `apps/api/src/index.ts` (mount remaining routes if not already mounted)
- Modify: `apps/api/src/types.ts` (final env list)
- Create: `apps/api/.dev.vars.example`
- Modify: `apps/api/wrangler.toml` (comments only for required secrets)

- [ ] **Step 1: Verify all routes are mounted**

`apps/api/src/index.ts` must include:

```ts
app.route('/v1/social-accounts', socialAccountRoutes);
app.route('/v1/admin', adminRoutes);
```

and the default export must include both `fetch` and `scheduled`.

- [ ] **Step 2: Write the env example**

`apps/api/.dev.vars.example` lists:

```text
SUPABASE_URL=
SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
TOKEN_ENCRYPTION_KEY=
TIGRIS_ACCESS_KEY_ID=
TIGRIS_SECRET_ACCESS_KEY=
TIGRIS_BUCKET=
BREVO_API_KEY=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
META_APP_ID=
META_APP_SECRET=
TIKTOK_CLIENT_KEY=
TIKTOK_CLIENT_SECRET=
FRONTEND_APP_URL=https://app.jadwaloka.id
FRONTEND_ADMIN_URL=https://admin.jadwaloka.id
FRONTEND_SITE_URL=https://jadwaloka.id
```

- [ ] **Step 3: Run the full test and typecheck suite**

Run: `bunx turbo test typecheck`

Expected: all packages pass.

- [ ] **Step 4: Run the API Wrangler dry-run**

Run: `(cd apps/api && bunx wrangler deploy --dry-run)`

Expected: exit 0.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/index.ts apps/api/src/types.ts apps/api/.dev.vars.example apps/api/wrangler.toml
git commit -m "chore(api): wire social publishing routes, env example, and verification"
```

---

## Manual Verification

- Apply `0002_task3_social_publishing.sql` to a Supabase test project and run `packages/db/supabase/tests/0002_task3.sql`.
- Spike a real 50 MB Tigris → Worker → YouTube resumable upload; confirm the cron invocation stays within 15 minutes and the Worker memory limit.
- Connect test Google, Meta, and TikTok apps; confirm redirect URIs, scopes, long-lived Meta tokens, and TikTok PKCE.
- Confirm `media.jadwaloka.id` is CNAMEd to Tigris and verified for TikTok `PULL_FROM_URL`.
- Confirm the YouTube 100-uploads/day bucket and the `quotaExceeded` response shape.
- Confirm the Meta app review, Google OAuth verification/YouTube audit, and TikTok app audit before public launch.
