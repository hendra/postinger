export interface BrowserMediaMetadata {
  width?: number;
  height?: number;
  durationSeconds?: number;
}

/** Guards against stale async media-metadata results when file selection changes. */
export function createMediaPickGuard() {
  let current = 0;
  return {
    next() {
      current += 1;
      return current;
    },
    isCurrent(id: number) {
      return current === id;
    },
    invalidate() {
      current += 1;
      return current;
    },
  };
}

export async function readBrowserMediaMetadata(file: File): Promise<BrowserMediaMetadata> {
  const url = URL.createObjectURL(file);
  try {
    if (file.type.startsWith('image/')) {
      const img = await loadImage(url);
      return { width: img.naturalWidth || undefined, height: img.naturalHeight || undefined };
    }
    if (file.type.startsWith('video/')) {
      const video = await loadVideo(url);
      const durationSeconds = Number.isFinite(video.duration) ? video.duration : undefined;
      return {
        width: video.videoWidth || undefined,
        height: video.videoHeight || undefined,
        durationSeconds,
      };
    }
    return {};
  } finally {
    URL.revokeObjectURL(url);
  }
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('IMAGE_LOAD_FAILED'));
    img.src = url;
  });
}

function loadVideo(url: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () => resolve(video);
    video.onerror = () => reject(new Error('VIDEO_LOAD_FAILED'));
    video.src = url;
  });
}
