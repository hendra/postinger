# Platform App Review Readiness (Postinger)

Concise readiness checklist for Facebook, Instagram, Threads, TikTok, YouTube/Google, and Pinterest. Uses existing env/config conventions; confirm final production URLs before submission.

## Public URLs (confirm env)

- Website (current deployment): `https://postinger-website.nicholash3ndra.workers.dev`
- Terms: `https://postinger-website.nicholash3ndra.workers.dev/syarat-ketentuan`
- Privacy Policy: `https://postinger-website.nicholash3ndra.workers.dev/kebijakan-privasi`
- Data Deletion Instructions: `https://postinger-website.nicholash3ndra.workers.dev/penghapusan-data`
- API base (env `API_PUBLIC_URL`): example local `http://localhost:8789`; production must be set to deployed API origin.

## OAuth redirect / callback URLs (configured by code)

All social OAuth callbacks use: `${API_PUBLIC_URL}/v1/social-accounts/callback/:platform`

- Facebook: `${API_PUBLIC_URL}/v1/social-accounts/callback/facebook`
- Instagram: `${API_PUBLIC_URL}/v1/social-accounts/callback/instagram`
- Threads: `${API_PUBLIC_URL}/v1/social-accounts/callback/threads`
- TikTok: `${API_PUBLIC_URL}/v1/social-accounts/callback/tiktok`
- YouTube/Google: `${API_PUBLIC_URL}/v1/social-accounts/callback/youtube`
- Pinterest: `${API_PUBLIC_URL}/v1/social-accounts/callback/pinterest`

## Meta webhooks/callbacks (implemented in API)

- Deauthorization callback URL: `${API_PUBLIC_URL}/v1/webhooks/meta/deauthorization` (POST, signed_request verified)
- Data deletion callback URL: `${API_PUBLIC_URL}/v1/webhooks/meta/data-deletion` (POST, signed_request verified; returns confirmation code + status URL)
- Data deletion status URL: `${API_PUBLIC_URL}/v1/webhooks/meta/data-deletion-status?id=<code>` (GET, public)

## Per-platform matrix

| Platform | Implemented features (repo) | OAuth permissions/scopes (code) | Permission justification | Data deletion mechanism | Reviewer test flow (suggested) | Demo video checklist | Remaining external prerequisites |
|---|---|---|---|---|---|---|---|
| Facebook | OAuth connect, account/page selection, encrypted token storage, publish/schedule via API worker, disconnect, Meta deauth/data-deletion callback endpoint | `pages_show_list,pages_read_engagement,pages_manage_posts,business_management` | Show manageable Pages; publish/schedule posts to user-selected Page | Disconnect in Postinger clears tokens and best-effort local revoke; Meta data-deletion callback revokes matching stored FB/IG/Threads connections by user id; manual deletion request via email/page | Connect Facebook Page; create draft/scheduled post; show publish result; disconnect account; show deletion instructions | Login, connect Facebook, select Page, compose, schedule/publish, show published result, disconnect/revoke, show privacy/terms/deletion pages | Meta App Review/business verification, configure valid production redirect/callback URLs, verify deauth/data deletion callback in Meta dashboard, reviewer test users/assets |
| Instagram | OAuth connect (Meta Instagram Login flow), account selection, publish/schedule, disconnect | `instagram_business_basic,instagram_business_content_publish` | Identify connected IG business/creator account; publish media/content user requested | Same as Meta callback/disconnect; manual request page/email | Connect IG account; create/schedule/publish post; disconnect | Connect IG, select account, compose media/caption, publish/schedule, show result, disconnect, show legal pages | Meta App Review, IG professional account requirements, production URLs, callback config verification |
| Threads | OAuth connect, token exchange/refresh, publish/schedule code path exists; platform currently gated unavailable (pending approval) | `threads_basic,threads_content_publish,threads_manage_insights` (reduce if insights not needed for approval) | Basic profile for connection; publish user-requested Threads posts; insights only if used | Disconnect clears tokens; Meta callback revokes matching Threads records by platform user id; manual request | If enabled in approved env: connect Threads, publish/schedule, disconnect | Show connect, consent, publish/schedule, result, disconnect; clearly label pending-approval features | Threads/Meta app access approval, confirm minimal scopes, production URL verification, confirm AI disclosure requirements for API version used |
| TikTok | OAuth connect, creator info fetch, server-side privacy/creator constraint validation, publish/schedule, disconnect | `user.info.basic,video.upload,video.publish` | Identify creator account; upload/publish video user requested with selected settings | Disconnect clears tokens; manual request page/email; no provider webhook implemented (not assumed) | Connect TikTok, fetch creator info, select privacy/settings, publish/schedule, disconnect | Show account, creator constraints/privacy options, explicit user action before publish, result, disconnect, legal pages | TikTok app review/Content Posting/Direct Post audit as applicable, production redirect domain verification, reviewer account/video, confirm required UX notices match current TikTok rules |
| YouTube/Google | Google OAuth connect, channel fetch, encrypted token storage/refresh, upload/publish/schedule, disconnect with Google token revocation best-effort | `openid email profile https://www.googleapis.com/auth/youtube.upload` | Identify Google user/channel; upload video/content to YouTube only on user instruction | Disconnect from Postinger revokes Google token best-effort and clears local tokens; manual request page/email; Google-initiated revocation outside Postinger requires manual/email follow-up (no webhook receiver) | Connect Google/YouTube, show channel, upload/schedule/publish, disconnect, show Google permissions revoke path | Show OAuth consent, YouTube terms/privacy links, upload screen, publish action, disconnect, data deletion page | Google OAuth verification, YouTube API compliance/audit if required, production redirect URLs, privacy policy/terms on verified domain, handle external revocation notifications/process gap |
| Pinterest | OAuth connect, board listing, publish/schedule code path exists with board/link validation; platform currently gated unavailable (pending approval) | `boards:read,pins:read,pins:write,user_accounts:read` | Read boards/account for destination selection; create Pins user requested | Disconnect clears tokens; manual request page/email; no provider webhook implemented (not assumed) | If enabled: connect Pinterest, select board, create/schedule Pin, disconnect | Show board selection, Pin preview/fields, publish action, disconnect, legal pages | Pinterest API access approval, production redirect domain verification, reviewer demo, confirm Pin/board authorization UX |

## Notes / gaps to report honestly

- Meta callback verifies `signed_request` HMAC-SHA256 and revokes matching FB/IG/Threads social account records by platform user id; it does not claim full business-system user mapping for all asset types.
- No Google/TikTok/Pinterest provider deauthorization webhook is implemented because provider-specific push callbacks were not verified/available in codebase; disconnect + manual deletion flow documented.
- Threads and Pinterest are present in code but marked unavailable pending API approval.
- Do not submit app review or claim approval before owner completes external verification.
