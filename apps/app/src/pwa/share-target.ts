import { CAPTION_MAX_LENGTH, validateMediaFile } from '@postinger/shared';

export const SHARE_TARGET_TTL_MS = 15 * 60 * 1000;
const SHARE_DB_NAME = 'postinger-pwa';
const SHARE_STORE_NAME = 'share-target';

export type RawSharePayload = {
  title?: string;
  text?: string;
  url?: string;
  file?: File | null;
  createdAt: number;
};

export function formatSharedCaption(
  payload: { title?: string; text?: string; url?: string },
  maxLength = CAPTION_MAX_LENGTH,
): string {
  const title = (payload.title ?? '').trim();
  const text = (payload.text ?? '').trim();
  const url = (payload.url ?? '').trim();

  const parts: string[] = [];
  if (title) parts.push(title);
  if (text && text !== title) parts.push(text);
  if (url && !parts.some((part) => part.includes(url))) {
    parts.push(url);
  }

  return parts.join('\n\n').slice(0, maxLength);
}

export function isSharePayloadFresh(createdAt: number, now = Date.now()): boolean {
  return Number.isFinite(createdAt) && now - createdAt <= SHARE_TARGET_TTL_MS && createdAt <= now + 60_000;
}

/**
 * Reads and immediately deletes the pending Web Share Target payload from IndexedDB.
 * Returns null when absent, expired, or unsupported.
 */
export async function consumePendingShareTarget(): Promise<{
  caption: string;
  file: File | null;
  mediaError: string | null;
} | null> {
  if (typeof indexedDB === 'undefined') return null;

  const raw = await new Promise<RawSharePayload | null>((resolve) => {
    try {
      const req = indexedDB.open(SHARE_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(SHARE_STORE_NAME)) {
          db.createObjectStore(SHARE_STORE_NAME);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        try {
          const tx = db.transaction(SHARE_STORE_NAME, 'readwrite');
          const store = tx.objectStore(SHARE_STORE_NAME);
          const getReq = store.get('pending');
          let value: RawSharePayload | null = null;
          getReq.onsuccess = () => {
            value = (getReq.result as RawSharePayload | undefined) ?? null;
            store.delete('pending');
          };
          tx.oncomplete = () => {
            db.close();
            resolve(value);
          };
          tx.onerror = () => {
            db.close();
            resolve(null);
          };
        } catch {
          db.close();
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  if (!raw || !isSharePayloadFresh(raw.createdAt)) return null;

  const caption = formatSharedCaption(raw);
  let file: File | null = null;
  let mediaError: string | null = null;

  if (raw.file instanceof File && raw.file.size > 0) {
    const validationErr = validateMediaFile({ contentType: raw.file.type, sizeBytes: raw.file.size });
    if (validationErr) {
      mediaError = validationErr;
    } else {
      file = raw.file;
    }
  }

  if (!caption && !file && !mediaError) return null;
  return { caption, file, mediaError };
}
