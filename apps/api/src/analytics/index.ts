import type { Platform } from '@jadwaloka/shared';
import { META_GRAPH_API } from '../lib/oauth';
import { AnalyticsFetchError, emptyMetrics, type AnalyticsFetchInput, type AnalyticsFetchResult, type AnalyticsFetcher } from './types';

export * from './types';

const GRAPH = META_GRAPH_API;

async function readBody(response: Response): Promise<Record<string, any>> {
  return await response.json().catch(() => ({})) as Record<string, any>;
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function providerError(response: Response, body: Record<string, any>): AnalyticsFetchError {
  if (response.status === 401 || response.status === 403) {
    return new AnalyticsFetchError('Provider analytics permission required', { code: 'permission_required', retryable: false, status: response.status });
  }
  if (response.status === 404) {
    return new AnalyticsFetchError('Published media is unavailable', { code: 'unavailable', retryable: false, status: response.status });
  }
  if (response.status === 429) {
    return new AnalyticsFetchError('Provider analytics rate limited', { code: 'rate_limited', retryable: true, status: response.status });
  }
  return new AnalyticsFetchError(String(body?.error?.message ?? 'Provider analytics request failed'), { code: 'provider_error', retryable: response.status >= 500, status: response.status });
}

async function request(url: string, init: RequestInit): Promise<Record<string, any>> {
  const response = await fetch(url, init);
  const body = await readBody(response);
  if (!response.ok) throw providerError(response, body);
  return body;
}

async function youtube(input: AnalyticsFetchInput): Promise<AnalyticsFetchResult> {
  const body = await request(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${encodeURIComponent(input.externalPostId)}`, {
    headers: { Authorization: `Bearer ${input.accessToken}` },
  });
  const item = body.items?.[0];
  if (!item) throw new AnalyticsFetchError('Published media is unavailable', { code: 'unavailable', retryable: false, status: 404 });
  return {
    metrics: { ...emptyMetrics(), views: numberOrNull(item.statistics?.viewCount), likes: numberOrNull(item.statistics?.likeCount), comments: numberOrNull(item.statistics?.commentCount) },
    raw: { statistics: item.statistics ?? {} },
  };
}

async function tiktok(input: AnalyticsFetchInput): Promise<AnalyticsFetchResult> {
  const body = await request('https://open.tiktokapis.com/v2/video/query/?fields=id,view_count,like_count,comment_count,share_count', {
    method: 'POST',
    headers: { Authorization: `Bearer ${input.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ filters: { video_ids: [input.externalPostId] } }),
  });
  const video = body.data?.videos?.[0];
  if (!video) throw new AnalyticsFetchError('Published media is unavailable', { code: 'unavailable', retryable: false, status: 404 });
  return { metrics: { ...emptyMetrics(), views: numberOrNull(video.view_count), likes: numberOrNull(video.like_count), comments: numberOrNull(video.comment_count), shares: numberOrNull(video.share_count) }, raw: { video } };
}

async function threads(input: AnalyticsFetchInput): Promise<AnalyticsFetchResult> {
  const body = await request(`${'https://graph.threads.net/v1.0'}/${encodeURIComponent(input.externalPostId)}/insights?metric=views,likes,replies,reposts,quotes`, {
    headers: { Authorization: `Bearer ${input.accessToken}` },
  });
  const values = Object.fromEntries((body.data ?? []).map((entry: any) => [entry.name, numberOrNull(entry.values?.[0]?.value)]));
  const reposts = values.reposts ?? null;
  const quotes = values.quotes ?? null;
  return { metrics: { ...emptyMetrics(), views: values.views ?? null, likes: values.likes ?? null, comments: values.replies ?? null, shares: reposts === null && quotes === null ? null : (reposts ?? 0) + (quotes ?? 0) }, raw: { metrics: values } };
}

async function pinterest(input: AnalyticsFetchInput): Promise<AnalyticsFetchResult> {
  const endDate = new Date();
  const end = endDate.toISOString().slice(0, 10);
  const minStart = new Date(endDate);
  minStart.setUTCDate(minStart.getUTCDate() - 89);
  let start = input.publishedAt ? new Date(input.publishedAt) : new Date(endDate);
  if (Number.isNaN(start.getTime()) || start > endDate) start = new Date(endDate);
  if (start < minStart) start = minStart;
  const startDate = start.toISOString().slice(0, 10);
  const body = await request(`https://api.pinterest.com/v5/pins/${encodeURIComponent(input.externalPostId)}/analytics?start_date=${startDate}&end_date=${end}&metric_types=IMPRESSION,SAVE,PIN_CLICK,OUTBOUND_CLICK`, {
    headers: { Authorization: `Bearer ${input.accessToken}` },
  });
  const metrics = body.all?.['YOUR_PIN'] ?? body.all ?? body;
  return { metrics: { ...emptyMetrics(), impressions: numberOrNull(metrics.IMPRESSION), saves: numberOrNull(metrics.SAVE) }, raw: { metrics } };
}

async function meta(input: AnalyticsFetchInput): Promise<AnalyticsFetchResult> {
  const fields = input.platform === 'instagram' ? 'like_count,comments_count' : 'shares,reactions.summary(true),comments.summary(true)';
  const body = await request(`${GRAPH}/${encodeURIComponent(input.externalPostId)}?fields=${encodeURIComponent(fields)}`, {
    headers: { Authorization: `Bearer ${input.accessToken}` },
  });
  const metrics = { ...emptyMetrics(), likes: numberOrNull(body.like_count ?? body.reactions?.summary?.total_count), comments: numberOrNull(body.comments_count ?? body.comments?.summary?.total_count), shares: numberOrNull(body.shares?.count ?? body.shares?.data?.length) };
  try {
    // IG: "impressions" was deprecated for v22+ (and errors for newer media); "views" is the replacement.
    // FB: keep legacy post_impressions metrics and also accept newer media-view names defensively.
    const metric = input.platform === 'instagram' ? 'reach,saved,shares,views' : 'post_impressions,post_impressions_unique';
    const insights = await request(`${GRAPH}/${encodeURIComponent(input.externalPostId)}/insights?metric=${metric}`, { headers: { Authorization: `Bearer ${input.accessToken}` } });
    for (const row of insights.data ?? []) {
      const value = numberOrNull(row.values?.[0]?.value);
      if (row.name === 'impressions' || row.name === 'post_impressions' || row.name === 'post_media_view') metrics.impressions = value;
      if (row.name === 'reach' || row.name === 'post_impressions_unique' || row.name === 'post_total_media_view_unique') metrics.reach = value;
      if (row.name === 'saved') metrics.saves = value;
      if (row.name === 'shares') metrics.shares = value;
      if (row.name === 'views') metrics.views = value;
    }
  } catch (error) {
    if (error instanceof AnalyticsFetchError && (error.code === 'permission_required' || error.code === 'unavailable' || error.status === 400)) {
      // Basic engagement remains useful when a media type does not expose insights.
    } else throw error;
  }
  return { metrics, raw: { metrics } };
}

export function getAnalyticsFetcher(platform: Platform): AnalyticsFetcher {
  switch (platform) {
    case 'youtube': return youtube;
    case 'tiktok': return tiktok;
    case 'threads': return threads;
    case 'pinterest': return pinterest;
    case 'instagram':
    case 'facebook': return meta;
  }
}
