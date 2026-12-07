const MIN_CANDIDATE_IMAGE_SIZE = 200;
const DEFAULT_CANDIDATE_IMAGE_LIMIT = 20;

export interface CapturedPageContext {
  title: string;
  url: string;
  selectedText: string;
  ogImage: string | null;
  candidateImages: string[];
}

export interface CandidateImageItem {
  src: string;
  width: number;
  height: number;
}

function resolveHttpUrl(rawUrl: string, baseUrl?: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
  } catch {
    if (!baseUrl) {
      return null;
    }
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  return parsed.href;
}

function getMetaContent(doc: Document, selectors: readonly string[]): string {
  for (const selector of selectors) {
    const content = doc.querySelector(selector)?.getAttribute('content')?.trim();
    if (content) {
      return content;
    }
  }
  return '';
}

/**
 * Filters candidate page images to unique HTTP(S) URLs meeting minimum dimensions.
 */
export function filterCandidateImages(
  items: readonly CandidateImageItem[],
  limit = DEFAULT_CANDIDATE_IMAGE_LIMIT
): string[] {
  if (limit <= 0) {
    return [];
  }

  const seen = new Set<string>();
  const results: string[] = [];

  for (const item of items) {
    if (results.length >= limit) {
      break;
    }

    if (
      !Number.isFinite(item.width) ||
      !Number.isFinite(item.height) ||
      item.width < MIN_CANDIDATE_IMAGE_SIZE ||
      item.height < MIN_CANDIDATE_IMAGE_SIZE
    ) {
      continue;
    }

    const validUrl = resolveHttpUrl(item.src);
    if (!validUrl || seen.has(validUrl)) {
      continue;
    }

    seen.add(validUrl);
    results.push(validUrl);
  }

  return results;
}

/**
 * Extracts title, selection, Open Graph/Twitter image, and candidate page images from a Document.
 */
export function extractPageContext(
  doc: Document,
  url: string,
  selectionText?: string
): CapturedPageContext {
  const title =
    doc.title?.trim() ||
    getMetaContent(doc, ['meta[property="og:title"]', 'meta[name="og:title"]']) ||
    '';

  const rawSelection =
    selectionText !== undefined
      ? selectionText
      : (doc.defaultView?.getSelection?.()?.toString() ?? '');
  const selectedText = rawSelection.trim();

  const rawOgImage = getMetaContent(doc, [
    'meta[property="og:image"]',
    'meta[name="og:image"]',
    'meta[name="twitter:image"]',
    'meta[property="twitter:image"]',
  ]);
  const ogImage = rawOgImage ? resolveHttpUrl(rawOgImage, url) : null;

  const rawImages: CandidateImageItem[] = Array.from(doc.querySelectorAll('img')).map((img) => {
    const rawSrc = img.currentSrc || img.getAttribute('src') || img.src || '';
    const resolvedSrc = resolveHttpUrl(rawSrc, url) ?? '';
    const width = typeof img.naturalWidth === 'number' ? img.naturalWidth : (img.width ?? 0);
    const height = typeof img.naturalHeight === 'number' ? img.naturalHeight : (img.height ?? 0);
    return { src: resolvedSrc, width, height };
  });

  return {
    title,
    url,
    selectedText,
    ogImage,
    candidateImages: filterCandidateImages(rawImages),
  };
}

/**
 * Builds the initial post caption from a captured page's quote or title and URL.
 */
export function buildInitialCaption(ctx: CapturedPageContext): string {
  const quote = ctx.selectedText.trim();
  const title = ctx.title.trim();
  const url = ctx.url.trim();

  const lead = quote ? `"${quote}"` : title;
  if (lead && url) {
    return `${lead}\n\n${url}`;
  }

  return lead || url;
}
