import { describe, expect, it } from 'bun:test';
import {
  buildInitialCaption,
  extractPageContext,
  filterCandidateImages,
} from './page-capture';

interface MockElement {
  getAttribute(name: string): string | null;
}

interface MockImgElement extends MockElement {
  src?: string;
  currentSrc?: string;
  naturalWidth?: number;
  naturalHeight?: number;
  width?: number;
  height?: number;
}

function createMockDocument(options: {
  title?: string;
  selection?: string;
  metas?: Record<string, string>;
  images?: Array<{
    src?: string;
    currentSrc?: string;
    attrSrc?: string;
    naturalWidth?: number;
    naturalHeight?: number;
    width?: number;
    height?: number;
  }>;
}): Document {
  const metas = options.metas ?? {};
  const images: MockImgElement[] = (options.images ?? []).map((img) => ({
    src: img.src,
    currentSrc: img.currentSrc,
    naturalWidth: img.naturalWidth,
    naturalHeight: img.naturalHeight,
    width: img.width,
    height: img.height,
    getAttribute(name: string) {
      if (name === 'src') {
        return img.attrSrc ?? img.src ?? null;
      }
      return null;
    },
  }));

  const doc = {
    title: options.title ?? '',
    defaultView:
      options.selection !== undefined
        ? {
            getSelection: () => ({
              toString: () => options.selection ?? '',
            }),
          }
        : null,
    querySelector(selector: string): MockElement | null {
      const propMatch = selector.match(/^meta\[property="([^"]+)"\]$/);
      if (propMatch) {
        const key = propMatch[1];
        if (key && key in metas) {
          return {
            getAttribute: (attr) => (attr === 'content' ? metas[key] ?? null : null),
          };
        }
        return null;
      }

      const nameMatch = selector.match(/^meta\[name="([^"]+)"\]$/);
      if (nameMatch) {
        const key = nameMatch[1];
        if (key && key in metas) {
          return {
            getAttribute: (attr) => (attr === 'content' ? metas[key] ?? null : null),
          };
        }
        return null;
      }

      return null;
    },
    querySelectorAll(selector: string) {
      if (selector === 'img') {
        return images;
      }
      return [];
    },
  };

  return doc as unknown as Document;
}

describe('page-capture', () => {
  it('builds caption from quote + url or title + url', () => {
    expect(
      buildInitialCaption({
        title: 'Great Article',
        url: 'https://example.com/post',
        selectedText: 'Key insight here',
        ogImage: null,
        candidateImages: [],
      })
    ).toBe('"Key insight here"\n\nhttps://example.com/post');

    expect(
      buildInitialCaption({
        title: 'Great Article',
        url: 'https://example.com/post',
        selectedText: '',
        ogImage: null,
        candidateImages: [],
      })
    ).toBe('Great Article\n\nhttps://example.com/post');
  });

  it('trims whitespace in caption and handles missing title or url', () => {
    expect(
      buildInitialCaption({
        title: '  Great Article  ',
        url: 'https://example.com/post',
        selectedText: '   ',
        ogImage: null,
        candidateImages: [],
      })
    ).toBe('Great Article\n\nhttps://example.com/post');

    expect(
      buildInitialCaption({
        title: '',
        url: 'https://example.com/post',
        selectedText: '',
        ogImage: null,
        candidateImages: [],
      })
    ).toBe('https://example.com/post');
  });

  it('dedupes and filters small/invalid candidate images', () => {
    const result = filterCandidateImages([
      { src: 'https://a.com/1.jpg', width: 800, height: 600 },
      { src: 'https://a.com/1.jpg', width: 800, height: 600 },
      { src: 'https://a.com/icon.png', width: 32, height: 32 },
      { src: 'data:image/png;base64,abc', width: 500, height: 500 },
    ]);
    expect(result).toEqual(['https://a.com/1.jpg']);
  });

  it('enforces 200x200 threshold, http/https only, and limit in filterCandidateImages', () => {
    const many = Array.from({ length: 25 }, (_, i) => ({
      src: `https://cdn.example.com/img-${i}.jpg`,
      width: 200,
      height: 200,
    }));

    expect(filterCandidateImages(many)).toHaveLength(20);
    expect(filterCandidateImages(many, 5)).toHaveLength(5);

    expect(
      filterCandidateImages([
        { src: 'http://example.com/ok.jpg', width: 200, height: 200 },
        { src: 'https://example.com/narrow.jpg', width: 199, height: 400 },
        { src: 'https://example.com/short.jpg', width: 400, height: 199 },
        { src: 'blob:https://example.com/123', width: 500, height: 500 },
        { src: 'not-a-url', width: 500, height: 500 },
      ])
    ).toEqual(['http://example.com/ok.jpg']);
  });

  it('extracts title, ogImage, selection, and candidate images from document', () => {
    const doc = createMockDocument({
      title: '  Postinger Docs  ',
      selection: '  Selected paragraph  ',
      metas: {
        'og:image': '/images/og-hero.png',
      },
      images: [
        {
          attrSrc: '/images/photo-1.jpg',
          naturalWidth: 1200,
          naturalHeight: 800,
        },
        {
          src: 'https://cdn.example.com/photo-1.jpg',
          naturalWidth: 1200,
          naturalHeight: 800,
        },
        {
          src: 'https://example.com/avatar.png',
          naturalWidth: 48,
          naturalHeight: 48,
        },
        {
          src: 'https://example.com/unloaded-tracker.png',
          naturalWidth: 0,
          naturalHeight: 0,
          width: 300,
          height: 300,
        },
      ],
    });

    const ctx = extractPageContext(doc, 'https://example.com/blog/intro');
    expect(ctx).toEqual({
      title: 'Postinger Docs',
      url: 'https://example.com/blog/intro',
      selectedText: 'Selected paragraph',
      ogImage: 'https://example.com/images/og-hero.png',
      candidateImages: [
        'https://example.com/images/photo-1.jpg',
        'https://cdn.example.com/photo-1.jpg',
      ],
    });
  });

  it('prefers explicit selectionText over window selection and falls back to twitter:image and og:title', () => {
    const doc = createMockDocument({
      title: '',
      selection: 'Ignored window selection',
      metas: {
        'og:title': 'OG Fallback Title',
        'twitter:image': 'https://cdn.example.com/card.webp',
      },
      images: [],
    });

    const ctx = extractPageContext(doc, 'https://example.com/page', '  Explicit quote  ');
    expect(ctx).toEqual({
      title: 'OG Fallback Title',
      url: 'https://example.com/page',
      selectedText: 'Explicit quote',
      ogImage: 'https://cdn.example.com/card.webp',
      candidateImages: [],
    });
  });

  it('returns null ogImage when og:image is invalid or non-http', () => {
    const doc = createMockDocument({
      title: 'Test',
      metas: {
        'og:image': 'data:image/svg+xml,<svg></svg>',
      },
    });

    const ctx = extractPageContext(doc, 'https://example.com');
    expect(ctx.ogImage).toBeNull();
  });
});
