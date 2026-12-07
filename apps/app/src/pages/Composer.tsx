import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import useSWR from 'swr';
import { useLocation } from 'wouter-preact';
import { CAPTION_MAX_LENGTH, MAX_CAROUSEL_ITEMS, PLATFORM_RULES, countHashtags, resolvePlatformCaption, validateMediaFile } from '@postinger/shared';
import { Layout } from '../components/Layout';
import { Field, RequiredMark } from '../components/Field';
import { api, getTikTokCreatorInfo } from '../lib/api';
import { createMediaPickGuard, readBrowserMediaMetadata, type BrowserMediaMetadata } from '../lib/media-metadata';
import { datetimeLocalToIso, defaultScheduledLocal, tzConfig } from '../lib/timezone';
import { validateComposerInput, type ComposerField } from '../lib/composer-validation';
import { suggestBestTimes, type BestTimeRecommendation } from '../lib/best-time';
import { consumePendingShareTarget } from '../pwa/share-target';
import type { CaptionTemplate, MediaAsset, Platform, PresignResponse, Profile, SocialAccount, TikTokCreatorInfo } from '../lib/types';

const PLATFORM_LABEL: Record<Platform, string> = { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok', threads: 'Threads', pinterest: 'Pinterest' };
const MEDIA_ACCEPT = 'image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm';

type ComposerSlide =
  | {
      id: string;
      kind: 'file';
      file: File;
      label: string;
      previewUrl: string;
      contentType: string;
      sizeBytes: number;
      metadata: BrowserMediaMetadata | null;
    }
  | {
      id: string;
      kind: 'asset';
      asset: MediaAsset;
      label: string;
      previewUrl: string | null;
      contentType: string;
      sizeBytes: number;
      metadata: BrowserMediaMetadata | null;
    };

function uploadWithProgress(url: string, file: File, onProgress: (pct: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', file.type);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload gagal (${xhr.status})`));
    xhr.onerror = () => reject(new Error('Upload gagal karena masalah jaringan.'));
    xhr.send(file);
  });
}

export function Composer() {
  const [, setLocation] = useLocation();
  const { data } = useSWR('/v1/social-accounts', (p) => api<{ accounts: SocialAccount[] }>(p));
  const { data: meData } = useSWR('/v1/me', (p) => api<{ profile: Profile }>(p));
  const { data: tplData } = useSWR('/v1/templates', (p) => api<{ items: CaptionTemplate[] }>(p));
  const templates = tplData?.items ?? [];
  const { data: mediaData } = useSWR('/v1/media', (p) => api<{ items: MediaAsset[] }>(p));
  const pendingMedia = (mediaData?.items ?? []).filter((m) => m.status === 'pending');
  const tz = meData?.profile?.timezone;
  const tzLabel = tzConfig(tz).label;
  const accounts = (data?.accounts ?? []).filter((a) => a.status === 'connected');

  const [caption, setCaption] = useState('');
  const [publishNow, setPublishNow] = useState(false);
  const [scheduledLocal, setScheduledLocal] = useState('');
  const [minLocal, setMinLocal] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [mediaSlides, setMediaSlides] = useState<ComposerSlide[]>([]);
  const [mediaUrlInput, setMediaUrlInput] = useState('');
  const [mediaUrlLoading, setMediaUrlLoading] = useState(false);
  const [mediaUrlErr, setMediaUrlErr] = useState('');
  const mediaPickGuard = useRef(createMediaPickGuard());
  const [progress, setProgress] = useState(0);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);
  const [hasPendingUploads, setHasPendingUploads] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [touched, setTouched] = useState<Partial<Record<ComposerField, boolean>>>({});
  const [suggestions, setSuggestions] = useState<BestTimeRecommendation[] | null>(null);
  const [aiTopic, setAiTopic] = useState('');
  const [aiTone, setAiTone] = useState<'santai'|'profesional'|'promosi'|'informatif'>('santai');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiResult, setAiResult] = useState<{ caption: string; hashtags: string[] } | null>(null);

  function applyTemplate(id: string) {
    const t = templates.find((x) => x.id === id);
    if (!t) return;
    const next = [t.caption.trim(), t.hashtags?.trim()].filter(Boolean).join('\n\n');
    if (caption.trim().length > 0 && !confirm('Ganti caption saat ini dengan template? (Batal = tambahkan ke akhir)')) {
      setCaption((prev) => (prev.trim() ? prev.trimEnd() + '\n\n' + next : next).slice(0, CAPTION_MAX_LENGTH));
    } else {
      setCaption(next.slice(0, CAPTION_MAX_LENGTH));
    }
    markTouched('caption');
  }

  async function generateAi() {
    setAiError(''); setAiResult(null);
    const topic = aiTopic.trim() || caption.trim();
    if (topic.length < 3) { setAiError('Isi topik/konteks (min. 3 karakter) atau tulis caption dulu.'); return; }
    setAiLoading(true);
    try {
      const res = await api<{ caption: string; hashtags: string[] }>('/v1/ai/caption', {
        method: 'POST',
        body: JSON.stringify({ topic, language: 'id', tone: aiTone, platforms, keywords: '' , outputSize: 'medium' }),
      });
      setAiResult(res);
    } catch (e: any) {
      setAiError(e?.message || 'Gagal menghasilkan caption AI.');
    } finally {
      setAiLoading(false);
    }
  }

  function insertAi(mode: 'replace' | 'append') {
    if (!aiResult) return;
    const text = [aiResult.caption.trim(), aiResult.hashtags.join(' ')].filter(Boolean).join('\n\n').trim();
    if (mode === 'replace') setCaption(text.slice(0, CAPTION_MAX_LENGTH));
    else setCaption((prev) => (prev.trim() ? prev.trimEnd() + '\n\n' + text : text).slice(0, CAPTION_MAX_LENGTH));
    markTouched('caption');
    setAiResult(null);
  }

  const [ytTitle, setYtTitle] = useState('');
  const [ytDesc, setYtDesc] = useState('');
  const [ytPrivacy, setYtPrivacy] = useState<'private' | 'public' | 'unlisted'>('private');
  const [ytMadeForKids, setYtMadeForKids] = useState<boolean>(false);
  const [ytTags, setYtTags] = useState('');
  const [ttPrivacy, setTtPrivacy] = useState('');
  const [ttComment, setTtComment] = useState(false);
  const [ttDuet, setTtDuet] = useState(false);
  const [ttStitch, setTtStitch] = useState(false);
  const [ttCommercial, setTtCommercial] = useState<'none' | 'your_brand' | 'branded_content' | 'both'>('none');
  const [ttMusicConsent, setTtMusicConsent] = useState(false);
  const [tiktokCreatorInfo, setTiktokCreatorInfo] = useState<TikTokCreatorInfo | null>(null);
  const [tiktokCreatorInfoError, setTiktokCreatorInfoError] = useState('');
  const [tiktokCreatorInfoLoading, setTiktokCreatorInfoLoading] = useState(false);

  // Pinterest
  const [pinterestBoardId, setPinterestBoardId] = useState('');
  const [pinterestLink, setPinterestLink] = useState('');
  const [pinterestBoards, setPinterestBoards] = useState<{id:string;name:string}[]>([]);
  const [boardsLoading, setBoardsLoading] = useState(false);
  const [pinterestTitle, setPinterestTitle] = useState('');
  const [pinterestAltText, setPinterestAltText] = useState('');

  // Platform-specific overrides / compliance
  const [platformCaptions, setPlatformCaptions] = useState<Partial<Record<Platform, string>>>({});
  const [threadsReplyControl, setThreadsReplyControl] = useState<'everyone' | 'accounts_you_follow' | 'mentioned_only'>('everyone');
  const [threadsTopicTag, setThreadsTopicTag] = useState('');
  const [threadsAltText, setThreadsAltText] = useState('');
  const [instagramAltText, setInstagramAltText] = useState('');
  const [activePlatformTab, setActivePlatformTab] = useState<Platform | 'base'>('base');

  // Default and minimum schedule are now + 5 minutes in the user's timezone.
  // Recomputed on mount and whenever the timezone changes (never at module load).
  useEffect(() => {
    const next = defaultScheduledLocal(tz);
    setMinLocal(next);
    setScheduledLocal(next);
  }, [tz]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('shared') !== '1') return;

    let cancelled = false;
    window.history.replaceState(null, '', '/composer');
    void consumePendingShareTarget().then(async (shared) => {
      if (cancelled || !shared) return;
      if (shared.caption) {
        setCaption((prev) => (prev.trim() ? prev : shared.caption));
      }
      if (shared.mediaError) {
        setErr(shared.mediaError);
      }
      if (shared.file) {
        const slideId = crypto.randomUUID();
        const previewUrl = URL.createObjectURL(shared.file);
        setMediaSlides([{
          id: slideId,
          kind: 'file',
          file: shared.file,
          label: shared.file.name,
          previewUrl,
          contentType: shared.file.type,
          sizeBytes: shared.file.size,
          metadata: null,
        }]);
        try {
          const meta = await readBrowserMediaMetadata(shared.file);
          if (!cancelled) {
            setMediaSlides((prev) => prev.map((s) => (s.id === slideId ? { ...s, metadata: meta } : s)));
          }
        } catch {
          // metadata optional
        }
      }
    });

    return () => { cancelled = true; };
  }, []);

  const selectedAccounts = accounts.filter((a) => selected.includes(a.id));
  const platforms = useMemo(() => [...new Set(selectedAccounts.map((a) => a.platform))], [selectedAccounts]);
  const hasYouTube = platforms.includes('youtube');
  const hasTikTok = platforms.includes('tiktok');
  const hasPinterest = platforms.includes('pinterest');
  const hasThreads = platforms.includes('threads');
  const selectedPinterestAccount = useMemo(() => accounts.find((a) => selected.includes(a.id) && a.platform === 'pinterest') ?? null, [accounts, selected]);
  const selectedTikTokAccount = useMemo(() => accounts.find((a) => selected.includes(a.id) && a.platform === 'tiktok') ?? null, [accounts, selected]);

  useEffect(() => {
    let cancelled = false;
    async function loadCreatorInfo() {
      if (!selectedTikTokAccount) { setTiktokCreatorInfo(null); setTiktokCreatorInfoError(''); return; }
      setTiktokCreatorInfoLoading(true);
      setTiktokCreatorInfoError('');
      try {
        const info = await getTikTokCreatorInfo(selectedTikTokAccount.id);
        if (!cancelled) { setTiktokCreatorInfo(info); }
      } catch (e: any) {
        if (!cancelled) { setTiktokCreatorInfo(null); setTiktokCreatorInfoError(e?.message || 'Gagal memuat info kreator TikTok.'); }
      } finally {
        if (!cancelled) setTiktokCreatorInfoLoading(false);
      }
    }
    void loadCreatorInfo();
    return () => { cancelled = true; };
  }, [selectedTikTokAccount?.id]);

  // Constrain TikTok options to creator capabilities (UI + payload safety).
  useEffect(() => {
    if (!tiktokCreatorInfo) return;
    const allowedPrivacy = tiktokCreatorInfo.privacyLevelOptions ?? [];
    if (ttPrivacy && allowedPrivacy.length > 0 && !allowedPrivacy.includes(ttPrivacy)) {
      setTtPrivacy('');
    }
    if (tiktokCreatorInfo.commentDisabled) setTtComment(true);
    if (tiktokCreatorInfo.duetDisabled) setTtDuet(true);
    if (tiktokCreatorInfo.stitchDisabled) setTtStitch(true);
  }, [tiktokCreatorInfo]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!selectedPinterestAccount) { setPinterestBoards([]); return; }
      setBoardsLoading(true);
      try {
        const res = await api<{ boards: {id:string;name:string}[] }>(`/v1/social-accounts/${selectedPinterestAccount.id}/pinterest-boards`);
        if (!cancelled) setPinterestBoards(res.boards ?? []);
      } catch {
        if (!cancelled) setPinterestBoards([]);
      } finally {
        if (!cancelled) setBoardsLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [selectedPinterestAccount?.id]);

  const validation = validateComposerInput({
    caption,
    platforms,
    selectedAccountCount: selected.length,
    publishNow,
    scheduledLocal,
    minLocal,
    timezone: tz,
    file: null,
    mediaItems: mediaSlides.map((s) => ({
      contentType: s.contentType,
      sizeBytes: s.sizeBytes,
      metadata: s.metadata,
    })),
    youtubeTitle: ytTitle,
    tiktokPrivacy: ttPrivacy,
    pinterestBoardId,
    pinterestLink,
    platformCaptions,
    tiktokCreatorInfo,
    tiktokCommercialContent: ttCommercial,
    tiktokMusicConsent: ttMusicConsent,
    youtubeMadeForKids: ytMadeForKids,
    threadsReplyControl,
    threadsTopicTag,
    altTexts: { instagram: instagramAltText, threads: threadsAltText, pinterest: pinterestAltText },
  });

  function fieldError(field: ComposerField) {
    return submitted || touched[field] ? validation.errors[field] : undefined;
  }

  function markTouched(field: ComposerField) {
    setTouched((prev) => (prev[field] ? prev : { ...prev, [field]: true }));
  }

  function toggle(id: string) {
    markTouched('accounts');
    setSelected((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);
  }

  async function onFileChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const pickedFiles = Array.from(input.files ?? []);
    if (pickedFiles.length === 0) return;

    const remaining = MAX_CAROUSEL_ITEMS - mediaSlides.length;
    if (pickedFiles.length > remaining) {
      setErr(`Maksimal ${MAX_CAROUSEL_ITEMS} media per postingan (sisa slot: ${Math.max(0, remaining)}).`);
      input.value = '';
      return;
    }

    const newSlides: ComposerSlide[] = [];
    for (const picked of pickedFiles) {
      const fileError = validateMediaFile({ contentType: picked.type, sizeBytes: picked.size });
      if (fileError) {
        setErr(fileError);
        input.value = '';
        return;
      }
      newSlides.push({
        id: crypto.randomUUID(),
        kind: 'file',
        file: picked,
        label: picked.name,
        previewUrl: URL.createObjectURL(picked),
        contentType: picked.type,
        sizeBytes: picked.size,
        metadata: null,
      });
    }

    setErr('');
    setMsg('');
    markTouched('media');
    setMediaSlides((prev) => [...prev, ...newSlides]);
    input.value = '';

    for (const slide of newSlides) {
      if (slide.kind !== 'file') continue;
      try {
        const meta = await readBrowserMediaMetadata(slide.file);
        setMediaSlides((prev) => prev.map((s) => (s.id === slide.id ? { ...s, metadata: meta } : s)));
      } catch {
        // metadata optional
      }
    }
  }

  async function importFromUrl() {
    setMediaUrlErr('');
    const url = mediaUrlInput.trim();
    if (!url) {
      setMediaUrlErr('Masukkan tautan media HTTPS.');
      return;
    }
    if (mediaSlides.length >= MAX_CAROUSEL_ITEMS) {
      setMediaUrlErr(`Maksimal ${MAX_CAROUSEL_ITEMS} media per postingan.`);
      return;
    }
    setMediaUrlLoading(true);
    try {
      const res = await api<{ asset: MediaAsset }>('/v1/uploads/from-url', {
        method: 'POST',
        body: JSON.stringify({ url }),
      });
      const asset = res.asset;
      setMediaSlides((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          kind: 'asset',
          asset,
          label: asset.object_key.split('/').pop() ?? 'Tautan media',
          previewUrl: asset.previewUrl ?? (asset as any).preview_url ?? null,
          contentType: asset.content_type,
          sizeBytes: asset.size_bytes,
          metadata: null,
        },
      ]);
      setMediaUrlInput('');
      markTouched('media');
    } catch (e: any) {
      if (String(e?.message || '').includes('Kuota upload tercapai')) setHasPendingUploads(true);
      setMediaUrlErr(e?.message || 'Gagal mengimpor media dari tautan.');
    } finally {
      setMediaUrlLoading(false);
    }
  }

  function addLibraryAsset(id: string) {
    if (!id) return;
    if (mediaSlides.length >= MAX_CAROUSEL_ITEMS) {
      setErr(`Maksimal ${MAX_CAROUSEL_ITEMS} media per postingan.`);
      return;
    }
    if (mediaSlides.some((s) => s.kind === 'asset' && s.asset.id === id)) return;
    const found = pendingMedia.find((m) => m.id === id);
    if (!found) return;
    markTouched('media');
    setMediaSlides((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        kind: 'asset',
        asset: found,
        label: found.object_key.split('/').pop() ?? found.content_type,
        previewUrl: found.previewUrl ?? (found as any).preview_url ?? null,
        contentType: found.content_type,
        sizeBytes: found.size_bytes,
        metadata: null,
      },
    ]);
  }

  function moveSlide(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= mediaSlides.length) return;
    setMediaSlides((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      if (moved) next.splice(target, 0, moved);
      return next;
    });
  }

  function removeSlide(index: number) {
    setMediaSlides((prev) => {
      const target = prev[index];
      if (target?.kind === 'file' && target.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((_, i) => i !== index);
    });
  }

  async function cleanupUploads() {
    setErr(''); setMsg('');
    try {
      const r = await api<{ deleted: number }>('/v1/uploads/pending', { method: 'DELETE' });
      setHasPendingUploads(false);
      setMsg(r.deleted > 0 ? `${r.deleted} upload tertunda dibersihkan. Silakan coba upload lagi.` : 'Tidak ada upload tertunda.');
    } catch (e: any) {
      setErr(e.message || 'Gagal membersihkan upload tertunda.');
    }
  }

  async function onSubmit(e: Event) {
    e.preventDefault();
    setErr(''); setMsg('');
    setSubmitted(true);
    if (hasTikTok && (tiktokCreatorInfoLoading || tiktokCreatorInfoError || !tiktokCreatorInfo)) {
      setErr(tiktokCreatorInfoError || 'Info kreator TikTok belum siap. Coba muat ulang sebelum melanjutkan.');
      return;
    }
    if (validation.firstError) {
      setErr(validation.firstError);
      return;
    }
    setLoading(true); setProgress(0);
    try {
      const mediaAssetIds: string[] = [];
      const fileSlides = mediaSlides.filter((s) => s.kind === 'file');
      let uploadedCount = 0;
      for (const slide of mediaSlides) {
        if (slide.kind === 'asset') {
          mediaAssetIds.push(slide.asset.id);
          continue;
        }
        let presign: PresignResponse;
        try {
          presign = await api<PresignResponse>('/v1/uploads/presign', {
            method: 'POST',
            body: JSON.stringify({ filename: slide.file.name, contentType: slide.file.type, sizeBytes: slide.file.size }),
          });
        } catch (e: any) {
          if (String(e?.message || '').includes('Kuota upload tercapai')) setHasPendingUploads(true);
          throw e;
        }
        await uploadWithProgress(presign.uploadUrl, slide.file, (pct) => {
          const total = Math.max(1, fileSlides.length);
          setProgress(Math.round(((uploadedCount * 100 + pct) / (total * 100)) * 100));
        });
        uploadedCount++;
        mediaAssetIds.push(presign.asset.id);
        setHasPendingUploads(false);
      }
      const mediaMetadataList = mediaSlides.map((s) => s.metadata ?? {});

      const platformOptions: Record<string, unknown> = {};
      if (hasYouTube) platformOptions.youtube = {
        title: ytTitle.trim(),
        description: ytDesc,
        privacyStatus: ytPrivacy,
        selfDeclaredMadeForKids: ytMadeForKids,
        ...(ytTags.trim() ? { tags: ytTags.split(',').map((t) => t.trim()).filter(Boolean) } : {}),
        ...(platformCaptions.youtube?.trim() ? { captionOverride: platformCaptions.youtube.trim() } : {}),
      };
      if (hasTikTok) platformOptions.tiktok = {
        privacyLevel: ttPrivacy,
        disableComment: ttComment,
        disableDuet: ttDuet,
        disableStitch: ttStitch,
        commercialContent: ttCommercial,
        musicConsent: ttMusicConsent,
        ...(platformCaptions.tiktok?.trim() ? { captionOverride: platformCaptions.tiktok.trim() } : {}),
      };
      if (platforms.includes('threads')) platformOptions.threads = {
        replyControl: threadsReplyControl,
        ...(threadsTopicTag.trim() ? { topicTag: threadsTopicTag.trim() } : {}),
        ...(threadsAltText.trim() ? { altText: threadsAltText.trim() } : {}),
        ...(platformCaptions.threads?.trim() ? { captionOverride: platformCaptions.threads.trim() } : {}),
      };
      if (platforms.includes('pinterest')) platformOptions.pinterest = {
        boardId: pinterestBoardId.trim(),
        link: pinterestLink.trim(),
        ...(pinterestTitle.trim() ? { title: pinterestTitle.trim() } : {}),
        ...(pinterestAltText.trim() ? { altText: pinterestAltText.trim() } : {}),
        ...(platformCaptions.pinterest?.trim() ? { captionOverride: platformCaptions.pinterest.trim() } : {}),
      };
      if (platforms.includes('instagram')) platformOptions.instagram = {
        ...(instagramAltText.trim() ? { altText: instagramAltText.trim() } : {}),
        ...(platformCaptions.instagram?.trim() ? { captionOverride: platformCaptions.instagram.trim() } : {}),
      };
      if (platforms.includes('facebook')) platformOptions.facebook = {
        ...(platformCaptions.facebook?.trim() ? { captionOverride: platformCaptions.facebook.trim() } : {}),
      };

      const scheduledAt = publishNow
        ? new Date().toISOString()
        : datetimeLocalToIso(scheduledLocal, tz);

      const result = await api<{ dispatch?: 'scheduled' | 'immediate' | 'fallback' }>('/v1/posts', {
        method: 'POST',
        body: JSON.stringify({
          caption: caption.trim(),
          scheduledAt,
          targetAccountIds: selected,
          mediaAssetIds,
          platformOptions,
          publishNow,
          ...(mediaMetadataList.length > 0 ? { mediaMetadataList } : {}),
        }),
      });

      setMsg(
        !publishNow
          ? `Postingan dijadwalkan pada ${scheduledLocal.replace('T', ' ')} ${tzLabel}.`
          : result.dispatch === 'fallback'
            ? 'Postingan tersimpan, tetapi pemrosesan langsung belum bisa dimulai. Sistem akan mencoba lagi secara otomatis.'
            : 'Postingan diterima dan sedang diproses sekarang di latar belakang.'
      );
      setTimeout(() => setLocation('/'), 900);
    } catch (e: any) {
      setErr(e.message || 'Gagal membuat postingan.');
    } finally {
      setLoading(false);
    }
  }

  const atCaptionLimit = caption.length >= CAPTION_MAX_LENGTH;
  const hasInstagram = platforms.includes('instagram');
  const hasPlatformOptions = hasYouTube || hasTikTok || hasPinterest || hasThreads || hasInstagram;
  const selectedMediaLabel = mediaSlides.length === 0
    ? 'Belum ada media'
    : mediaSlides.length === 1
      ? `${mediaSlides[0]!.label} (${(mediaSlides[0]!.sizeBytes / (1024 * 1024)).toFixed(1)} MB)`
      : `Carousel (${mediaSlides.length} slide)`;
  const scheduleSummary = publishNow
    ? 'Terbitkan sekarang'
    : scheduledLocal
      ? `${scheduledLocal.replace('T', ' ')} ${tzLabel}`
      : `Belum dipilih (${tzLabel})`;
  const invalidFieldLabels: Record<ComposerField, string> = {
    caption: 'Caption',
    media: 'Media',
    schedule: 'Jadwal',
    accounts: 'Akun tujuan',
    youtubeTitle: 'Judul YouTube',
    tiktokPrivacy: 'Privasi TikTok',
    tiktokMusicConsent: 'Izin musik TikTok',
    pinterestBoard: 'Board Pinterest',
    pinterestLink: 'Link Pinterest',
    threads: 'Caption Threads',
    threadsTopicTag: 'Topic tag Threads',
  };
  const visibleValidationErrors = (Object.keys(validation.errors) as ComposerField[])
    .filter((k) => validation.errors[k])
    .map((k) => invalidFieldLabels[k]);
  const youtubeHasError = !!fieldError('youtubeTitle');
  const tiktokHasError = !!fieldError('tiktokPrivacy') || !!fieldError('tiktokMusicConsent');
  const pinterestHasError = !!fieldError('pinterestBoard') || !!fieldError('pinterestLink');
  const threadsHasError = !!fieldError('threads') || !!fieldError('threadsTopicTag');

  const platformTabs: Platform[] = (['instagram','facebook','tiktok','youtube','threads','pinterest'] as Platform[]).filter((p) => platforms.includes(p));
  useEffect(() => {
    if (activePlatformTab !== 'base' && !platformTabs.includes(activePlatformTab)) {
      setActivePlatformTab('base');
    }
  }, [activePlatformTab, platformTabs.join(',')]);
  const captionFor = (p: Platform) => resolvePlatformCaption(caption, platformCaptions[p] ? { captionOverride: platformCaptions[p] } : undefined);
  const captionLimitFor = (p: Platform) => PLATFORM_RULES[p].captionMaxLength;
  const captionOverLimit = (p: Platform) => captionFor(p).length > captionLimitFor(p);

  return (
    <Layout>
      <div class="page-header">
        <div>
          <h1>Buat postingan</h1>
          <p class="muted">Tulis caption, pilih akun tujuan, lalu jadwalkan atau terbitkan sekarang. <a href="/bulk">Impor CSV</a></p>
        </div>
      </div>

      <form class="card composer-form composer-workspace-form" onSubmit={onSubmit}>
        <div class="composer-alerts">
          <div aria-live="assertive">
            {err && <div class="alert error" role="alert">{err}</div>}
          </div>
          <div aria-live="polite">
            {msg && <div class="alert ok" role="status">{msg}</div>}
          </div>
        </div>

        <p class="form-note composer-form-note">
          Kolom bertanda <span class="req" aria-hidden="true">*</span>
          <span class="sr-only">wajib diisi</span> harus diisi sebelum postingan dikirim.
        </p>

        <div class="composer-workspace">
          <div class="composer-main">
            <section class="form-section composer-section" aria-labelledby="composer-content-heading">
              <div class="section-head">
                <div>
                  <p class="section-kicker">Langkah 1</p>
                  <h2 id="composer-content-heading">Konten</h2>
                  <p class="muted small">Caption untuk semua platform tujuan.</p>
                </div>
                <span class={`counter${atCaptionLimit ? ' limit' : ''}`} aria-live="polite">
                  {caption.length}/{CAPTION_MAX_LENGTH}
                </span>
              </div>

              {templates.length > 0 && (
                <label>
                  Gunakan template (opsional)
                  <select
                    value=""
                    onChange={(e) => {
                      const v = (e.target as HTMLSelectElement).value;
                      if (v) { applyTemplate(v); (e.target as HTMLSelectElement).value = ''; }
                    }}
                  >
                    <option value="">Pilih template...</option>
                    {templates.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
                  </select>
                </label>
              )}

              <details class="composer-disclosure composer-ai-card">
                <summary class="composer-disclosure-summary">
                  <span>
                    <span class="composer-disclosure-title">Bantu tulis caption (AI draft)</span>
                    <span class="small muted composer-disclosure-sub">Opsional. Tinjau sebelum dipakai.</span>
                  </span>
                  <span class="composer-disclosure-meta">Opsional</span>
                </summary>
                <div class="composer-disclosure-body">
                  <p class="small muted" style="margin:0">Draf AI bisa salah. Tidak mengirim token/data akun privat.</p>
                  <div class="row" style="gap:8px;flex-wrap:wrap">
                    <input type="text" value={aiTopic} maxLength={500} placeholder="Topik/konteks (contoh: promo kopi pagi)" onInput={(e) => setAiTopic((e.target as HTMLInputElement).value)} style="flex:1;min-width:220px" />
                    <select value={aiTone} onChange={(e) => setAiTone((e.target as HTMLSelectElement).value as any)}>
                      <option value="santai">Santai</option>
                      <option value="profesional">Profesional</option>
                      <option value="promosi">Promosi</option>
                      <option value="informatif">Informatif</option>
                    </select>
                    <button type="button" class="btn" disabled={aiLoading} onClick={() => void generateAi()}>{aiLoading ? 'Membuat...' : 'Generate draf'}</button>
                  </div>
                  {aiError && <div class="field-error" role="alert">{aiError}</div>}
                  {aiResult && (
                    <div class="composer-ai-result">
                      <div class="small muted">Pratinjau draf (belum dipakai):</div>
                      <div class="composer-ai-preview">{aiResult.caption}{aiResult.hashtags.length ? "\n\n" + aiResult.hashtags.join(' ') : ''}</div>
                      <div class="row" style="gap:8px;flex-wrap:wrap">
                        <button type="button" class="btn primary" onClick={() => insertAi(caption.trim() ? 'replace' : 'append')}>{caption.trim() ? 'Ganti caption' : 'Pakai draf'}</button>
                        {caption.trim() && <button type="button" class="btn" onClick={() => insertAi('append')}>Tambahkan ke akhir</button>}
                        <button type="button" class="btn" onClick={() => setAiResult(null)}>Tutup</button>
                      </div>
                    </div>
                  )}
                </div>
              </details>

              {platformTabs.length > 0 && (
                <div class="composer-platform-tabs" role="tablist" aria-label="Caption per platform">
                  <button type="button" role="tab" aria-selected={activePlatformTab === 'base'} class={activePlatformTab === 'base' ? 'seg active' : 'seg'} onClick={() => setActivePlatformTab('base')}>
                    Semua platform
                  </button>
                  {platformTabs.map((p) => (
                    <button key={p} type="button" role="tab" aria-selected={activePlatformTab === p} class={activePlatformTab === p ? 'seg active' : 'seg'} onClick={() => setActivePlatformTab(p)}>
                      {PLATFORM_LABEL[p]}
                    </button>
                  ))}
                </div>
              )}

              {activePlatformTab === 'base' ? (
                <Field
                  label="Caption"
                  required
                  hint={`Maksimal ${CAPTION_MAX_LENGTH} karakter. Caption ini dipakai untuk semua platform (kecuali override per platform).`}
                  error={fieldError('caption')}
                >
                  <textarea
                    class="caption-input"
                    value={caption}
                    onInput={(e) => setCaption((e.target as HTMLTextAreaElement).value)}
                    onBlur={() => markTouched('caption')}
                    placeholder="Tulis caption postingan..."
                  />
                </Field>
              ) : (
                <Field
                  label={`Caption ${PLATFORM_LABEL[activePlatformTab]}`}
                  hint={`Opsional. Kosongkan untuk memakai caption utama. Maksimal ${captionLimitFor(activePlatformTab)} karakter.`}
                  error={captionOverLimit(activePlatformTab) ? `Caption ${PLATFORM_LABEL[activePlatformTab]} melebihi batas ${captionLimitFor(activePlatformTab)} karakter.` : undefined}
                >
                  <textarea
                    class="caption-input"
                    value={platformCaptions[activePlatformTab] ?? ''}
                    onInput={(e) => {
                      const v = (e.target as HTMLTextAreaElement).value;
                      setPlatformCaptions((prev) => ({ ...prev, [activePlatformTab]: v }));
                    }}
                    placeholder={`Override caption untuk ${PLATFORM_LABEL[activePlatformTab]} (opsional)...`}
                  />
                  <p class="small muted" style="margin-top:6px">
                    Pratinjau dipakai: {captionFor(activePlatformTab).length}/{captionLimitFor(activePlatformTab)}
                  </p>
                </Field>
              )}
            </section>

            <section class="form-section composer-section" aria-labelledby="composer-media-heading">
              <div class="section-head">
                <div>
                  <p class="section-kicker">Langkah 2</p>
                  <h2 id="composer-media-heading">Media {mediaSlides.length > 1 ? `· Carousel (${mediaSlides.length}/${MAX_CAROUSEL_ITEMS})` : ''}</h2>
                  <p class="muted small">Unggah file, impor dari tautan HTTPS, atau pilih dari Pustaka Media. Instagram mendukung 2–10 item; Pinterest mendukung 2–5 gambar.</p>
                </div>
              </div>

              <Field
                label="Media"
                hint="Gambar JPG/PNG/WebP (10 MB) atau video MP4/MOV/WebM (50 MB). Tambahkan 2+ media untuk membuat carousel."
                error={fieldError('media')}
              >
                <input type="file" multiple accept={MEDIA_ACCEPT} onChange={onFileChange} disabled={mediaSlides.length >= MAX_CAROUSEL_ITEMS} />

                <div class="composer-url-row" style="margin-top:8px">
                  <input
                    type="url"
                    aria-label="Tautan media HTTPS"
                    value={mediaUrlInput}
                    placeholder="Atau tempel tautan gambar/video (https://...)"
                    onInput={(e) => setMediaUrlInput((e.target as HTMLInputElement).value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void importFromUrl();
                      }
                    }}
                  />
                  <button type="button" class="btn" disabled={mediaUrlLoading || mediaSlides.length >= MAX_CAROUSEL_ITEMS} onClick={() => void importFromUrl()}>
                    {mediaUrlLoading ? 'Mengimpor...' : 'Tambah tautan'}
                  </button>
                </div>
                {mediaUrlErr && <div class="field-error" role="alert" style="margin-top:4px">{mediaUrlErr}</div>}

                {pendingMedia.length > 0 && (
                  <label style="margin-top:8px;display:block">
                    Atau tambah dari media tertunda
                    <select value="" onChange={(e) => {
                      const sel = e.target as HTMLSelectElement;
                      addLibraryAsset(sel.value);
                      sel.value = '';
                    }}>
                      <option value="">Pilih media dari library...</option>
                      {pendingMedia.map((m) => (
                        <option key={m.id} value={m.id}>{m.content_type} · {(m.size_bytes / (1024 * 1024)).toFixed(1)} MB · {new Date(m.created_at).toLocaleDateString('id-ID')}</option>
                      ))}
                    </select>
                  </label>
                )}
              </Field>

              {mediaSlides.length > 0 ? (
                <div class="composer-carousel-tray" aria-label="Daftar slide media">
                  {mediaSlides.map((slide, idx) => (
                    <div key={slide.id} class="composer-slide-card">
                      <div class="composer-slide-thumb">
                        {slide.previewUrl && slide.contentType.startsWith('image/') ? (
                          <img src={slide.previewUrl} alt={slide.label} />
                        ) : (
                          <span class="composer-slide-badge">{slide.contentType.startsWith('video/') ? 'VIDEO' : 'IMG'}</span>
                        )}
                        <span class="composer-slide-index">{idx + 1}</span>
                      </div>
                      <div class="composer-slide-info">
                        <div class="composer-slide-name" title={slide.label}>{slide.label}</div>
                        <div class="small muted">
                          {(slide.sizeBytes / (1024 * 1024)).toFixed(1)} MB
                          {slide.metadata?.width && slide.metadata?.height ? ` · ${slide.metadata.width}×${slide.metadata.height}` : ''}
                        </div>
                      </div>
                      <div class="composer-slide-actions">
                        <button type="button" class="btn ghost" aria-label="Geser kiri" disabled={idx === 0} onClick={() => moveSlide(idx, -1)}>←</button>
                        <button type="button" class="btn ghost" aria-label="Geser kanan" disabled={idx === mediaSlides.length - 1} onClick={() => moveSlide(idx, 1)}>→</button>
                        <button type="button" class="btn ghost" aria-label="Hapus slide" onClick={() => removeSlide(idx)}>×</button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div class="row composer-media-meta">
                  <span class="small muted">Belum ada media dipilih.</span>
                  {hasPendingUploads && <button type="button" class="link-btn" onClick={cleanupUploads} disabled={loading}>Bersihkan upload tertunda</button>}
                </div>
              )}
              {mediaSlides.length > 0 && hasPendingUploads && (
                <div class="row composer-media-meta">
                  <button type="button" class="link-btn" onClick={cleanupUploads} disabled={loading}>Bersihkan upload tertunda</button>
                </div>
              )}
              {loading && mediaSlides.some((s) => s.kind === 'file') && <div class="progress" aria-label="Progres upload"><div style={`width:${progress}%`} /></div>}
            </section>
          </div>

          <aside class="composer-side" aria-label="Ringkasan dan pengaturan publikasi">
            <section class={`form-section composer-section${publishNow ? ' publish-mode' : ''}`} aria-labelledby="composer-destination-heading">
              <div class="section-head">
                <div>
                  <p class="section-kicker">Langkah 3</p>
                  <h2 id="composer-destination-heading">{publishNow ? 'Tujuan & Publikasi' : 'Tujuan & Jadwal'}</h2>
                  <p class="muted small">Pilih akun, lalu tentukan kapan postingan dikirim.</p>
                </div>
              </div>

              <div>
                <div class="label-row">
                  <span>Akun tujuan <RequiredMark /></span>
                  <span class="small muted">{selected.length} dipilih</span>
                </div>
                {fieldError('accounts') && <span class="field-error" role="alert">{fieldError('accounts')}</span>}
                {accounts.length === 0 ? <p class="muted small">Belum ada akun. <a href="/accounts">Hubungkan akun</a>.</p> : (
                  <div class="choice-grid compact composer-account-grid">
                    {accounts.map((a) => {
                      const checked = selected.includes(a.id);
                      return (
                        <label key={a.id} class={`choice ${checked ? 'active' : ''}`}>
                          <input type="checkbox" checked={checked} onChange={() => toggle(a.id)} />
                          <span class="choice-main">
                            <span class="choice-title">{PLATFORM_LABEL[a.platform]}</span>
                            <span class="small">{a.account_name || a.platform_account_id}</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              <div class="composer-schedule-block">
                <div class="label-row">
                  <span>Waktu publikasi <RequiredMark /></span>
                  <span class="small muted">{tzLabel} · <a href="/settings">Ubah</a></span>
                </div>
                <div class="segmented" role="group" aria-label="Mode publikasi">
                  <button type="button" aria-pressed={!publishNow} class={publishNow ? 'seg' : 'seg active'} onClick={() => setPublishNow(false)}>Jadwalkan</button>
                  <button type="button" aria-pressed={publishNow} class={publishNow ? 'seg publish active' : 'seg publish'} onClick={() => setPublishNow(true)}>Terbitkan sekarang</button>
                </div>

                {!publishNow ? (
                  <>
                    <div class="hint-box">Postingan akan diproses pada waktu yang dipilih.</div>
                    <Field
                      label={`Waktu (${tzLabel})`}
                      required
                      hint={`Zona waktu ${tzLabel}. Pilih minimal 5 menit dari sekarang.`}
                      error={fieldError('schedule')}
                    >
                      <input
                        type="datetime-local"
                        value={scheduledLocal}
                        min={minLocal}
                        onInput={(e) => setScheduledLocal((e.target as HTMLInputElement).value)}
                        onBlur={() => markTouched('schedule')}
                      />
                    </Field>
                    <div>
                      <button type="button" class="btn" onClick={() => setSuggestions(suggestBestTimes({ platforms, timezone: tz || 'Asia/Jakarta' }))}>
                        Saran waktu terbaik
                      </button>
                      {suggestions && (
                        <div class="hint-box" style="margin-top:8px">
                          <div class="small" style="font-weight:700;margin-bottom:6px">Rekomendasi (fallback audiens Indonesia, bukan jaminan performa)</div>
                          <div class="stack" style="gap:6px">
                            {suggestions.map((s, i) => (
                              <button key={i} type="button" class="btn composer-suggestion-btn" onClick={() => { setScheduledLocal(s.datetimeLocal); setSuggestions(null); markTouched('schedule'); }}>
                                <span><strong>{s.datetimeLocal.replace('T', ' ')}</strong> <span class="small muted">— {s.reason}</span></span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div class="hint-box publish-now-hint">
                    <span class="small"><strong>Terbitkan sekarang:</strong> Postingan akan dikirim ke antrian dan diproses di latar belakang.</span>
                  </div>
                )}
              </div>
            </section>

            {hasPlatformOptions && (
              <section class="form-section composer-section" aria-labelledby="composer-options-heading">
                <div class="section-head">
                  <div>
                    <p class="section-kicker">Opsi platform</p>
                    <h2 id="composer-options-heading">Pengaturan platform</h2>
                    <p class="muted small">Hanya muncul untuk platform yang dipilih.</p>
                  </div>
                </div>

                <div class="composer-options-list">
                  {hasYouTube && (
                    <details class="composer-disclosure" open={youtubeHasError || undefined}>
                      <summary class="composer-disclosure-summary">
                        <span class="composer-disclosure-title">YouTube</span>
                        <span class={`composer-disclosure-meta${youtubeHasError ? ' error' : ''}`}>{youtubeHasError ? 'Perlu diperbaiki' : 'Wajib saat dipilih'}</span>
                      </summary>
                      <div class="composer-disclosure-body">
                        <p class="muted small">Wajib untuk YouTube.</p>
                        <div class="inline-fields">
                          <Field label="Judul" required error={fieldError('youtubeTitle')}>
                            <input
                              value={ytTitle}
                              onInput={(e) => setYtTitle((e.target as HTMLInputElement).value)}
                              onBlur={() => markTouched('youtubeTitle')}
                              maxLength={100}
                            />
                          </Field>
                          <Field label="Privasi">
                            <select value={ytPrivacy} onChange={(e) => setYtPrivacy((e.target as HTMLSelectElement).value as any)}>
                              <option value="private">Private</option><option value="unlisted">Unlisted</option><option value="public">Public</option>
                            </select>
                          </Field>
                        </div>
                        <Field label="Deskripsi">
                          <textarea rows={2} value={ytDesc} onInput={(e) => setYtDesc((e.target as HTMLTextAreaElement).value)} maxLength={5000} />
                        </Field>
                        <Field label="Tag (pisahkan dengan koma)" hint="Opsional. Maks. total 500 karakter.">
                          <input value={ytTags} onInput={(e) => setYtTags((e.target as HTMLInputElement).value)} placeholder="contoh: kopi, promo, jakarta" />
                        </Field>
                        <label class="choice">
                          <input type="checkbox" checked={ytMadeForKids} onChange={(e) => setYtMadeForKids((e.target as HTMLInputElement).checked)} />
                          <span class="choice-main">
                            <span class="choice-title">Konten ini dibuat untuk anak-anak</span>
                            <span class="small muted">Wajib disetel sesuai kebijakan YouTube (COPPA).</span>
                          </span>
                        </label>
                      </div>
                    </details>
                  )}

                  {hasTikTok && (
                    <details class="composer-disclosure" open={tiktokHasError || undefined}>
                      <summary class="composer-disclosure-summary">
                        <span class="composer-disclosure-title">TikTok</span>
                        <span class={`composer-disclosure-meta${tiktokHasError ? ' error' : ''}`}>{tiktokHasError ? 'Perlu diperbaiki' : 'Wajib saat dipilih'}</span>
                      </summary>
                      <div class="composer-disclosure-body">
                        <p class="muted small">Wajib untuk TikTok. Info kreator dipakai untuk membatasi opsi yang diizinkan.</p>
                        {tiktokCreatorInfoLoading && <p class="small muted" role="status">Memuat info kreator TikTok...</p>}
                        {tiktokCreatorInfoError && <div class="field-error" role="alert">{tiktokCreatorInfoError}</div>}
                        {tiktokCreatorInfo && (
                          <p class="small muted">Akun kreator: <strong>{tiktokCreatorInfo.creatorNickname || 'TikTok'}</strong> · durasi video maks. {tiktokCreatorInfo.maxVideoPostDurationSec} detik.</p>
                        )}

                        <Field label="Privasi" required error={fieldError('tiktokPrivacy')}>
                          <select value={ttPrivacy} onChange={(e) => { setTtPrivacy((e.target as HTMLSelectElement).value); markTouched('tiktokPrivacy'); }} onBlur={() => markTouched('tiktokPrivacy')}>
                            <option value="">Pilih privasi...</option>
                            {(() => {
                              const opts: Array<{ value: string; label: string }> = [
                                { value: 'PUBLIC_TO_EVERYONE', label: 'Publik' },
                                { value: 'MUTUAL_FOLLOW_FRIENDS', label: 'Teman' },
                                { value: 'FOLLOWER_OF_CREATOR', label: 'Pengikut' },
                                { value: 'SELF_ONLY', label: 'Hanya saya' },
                              ];
                              const allowed = tiktokCreatorInfo?.privacyLevelOptions;
                              return opts
                                .filter((o) => !allowed || allowed.length === 0 || allowed.includes(o.value))
                                .map((o) => <option key={o.value} value={o.value}>{o.label}</option>);
                            })()}
                          </select>
                        </Field>

                        <Field label="Konten komersial">
                          <select value={ttCommercial} onChange={(e) => setTtCommercial((e.target as HTMLSelectElement).value as any)}>
                            <option value="none">Bukan konten komersial</option>
                            <option value="your_brand">Mempromosikan brand sendiri</option>
                            <option value="branded_content">Branded content</option>
                            <option value="both">Brand sendiri + branded content</option>
                          </select>
                        </Field>

                        <Field label="Izin musik" required error={fieldError('tiktokMusicConsent')}>
                          <label class="choice">
                            <input
                              type="checkbox"
                              checked={ttMusicConsent}
                              onChange={(e) => { setTtMusicConsent((e.target as HTMLInputElement).checked); markTouched('tiktokMusicConsent'); }}
                              onBlur={() => markTouched('tiktokMusicConsent')}
                            />
                            <span class="choice-main">
                              <span class="choice-title">Saya mengonfirmasi izin musik/suara yang diperlukan untuk postingan ini</span>
                              <span class="small muted">Wajib sebelum mengirim ke TikTok.</span>
                            </span>
                          </label>
                        </Field>

                        <div class="choice-grid compact">
                          <label class="choice">
                            <input type="checkbox" checked={ttComment} disabled={!!tiktokCreatorInfo?.commentDisabled} onChange={(e) => setTtComment((e.target as HTMLInputElement).checked)} />
                            <span class="choice-main">
                              <span class="choice-title">Nonaktifkan komentar</span>
                              {tiktokCreatorInfo?.commentDisabled && <span class="small muted">Dinonaktifkan oleh pengaturan kreator.</span>}
                            </span>
                          </label>
                          <label class="choice">
                            <input type="checkbox" checked={ttDuet} disabled={!!tiktokCreatorInfo?.duetDisabled} onChange={(e) => setTtDuet((e.target as HTMLInputElement).checked)} />
                            <span class="choice-main">
                              <span class="choice-title">Nonaktifkan duet</span>
                              {tiktokCreatorInfo?.duetDisabled && <span class="small muted">Dinonaktifkan oleh pengaturan kreator.</span>}
                            </span>
                          </label>
                          <label class="choice">
                            <input type="checkbox" checked={ttStitch} disabled={!!tiktokCreatorInfo?.stitchDisabled} onChange={(e) => setTtStitch((e.target as HTMLInputElement).checked)} />
                            <span class="choice-main">
                              <span class="choice-title">Nonaktifkan stitch</span>
                              {tiktokCreatorInfo?.stitchDisabled && <span class="small muted">Dinonaktifkan oleh pengaturan kreator.</span>}
                            </span>
                          </label>
                        </div>
                      </div>
                    </details>
                  )}

                  {hasPinterest && (
                    <details class="composer-disclosure" open={pinterestHasError || undefined}>
                      <summary class="composer-disclosure-summary">
                        <span class="composer-disclosure-title">Pinterest</span>
                        <span class={`composer-disclosure-meta${pinterestHasError ? ' error' : ''}`}>{pinterestHasError ? 'Perlu diperbaiki' : 'Wajib saat dipilih'}</span>
                      </summary>
                      <div class="composer-disclosure-body">
                        <p class="muted small">Pilih board dan link tujuan (wajib).</p>
                        <Field label="Board" required error={fieldError('pinterestBoard')}>
                          {pinterestBoards.length > 0 ? (
                            <select value={pinterestBoardId} onChange={(e) => setPinterestBoardId((e.target as HTMLSelectElement).value)} onBlur={() => markTouched('pinterestBoard')}>
                              <option value="">Pilih board...</option>
                              {pinterestBoards.map((b) => <option key={b.id} value={b.id}>{b.name || b.id}</option>)}
                            </select>
                          ) : (
                            <input value={pinterestBoardId} onInput={(e) => setPinterestBoardId((e.target as HTMLInputElement).value)} onBlur={() => markTouched('pinterestBoard')} placeholder={boardsLoading ? 'Memuat board...' : 'ID board Pinterest'} />
                          )}
                        </Field>
                        <Field label="Link tujuan" required error={fieldError('pinterestLink')}>
                          <input value={pinterestLink} onInput={(e) => setPinterestLink((e.target as HTMLInputElement).value)} onBlur={() => markTouched('pinterestLink')} placeholder="https://..." />
                        </Field>
                        <Field label="Judul Pin (opsional)">
                          <input value={pinterestTitle} onInput={(e) => setPinterestTitle((e.target as HTMLInputElement).value)} maxLength={100} placeholder="Judul singkat pin" />
                        </Field>
                        <Field label="Alt text (opsional)">
                          <input value={pinterestAltText} onInput={(e) => setPinterestAltText((e.target as HTMLInputElement).value)} maxLength={500} placeholder="Deskripsi gambar untuk aksesibilitas" />
                        </Field>
                      </div>
                    </details>
                  )}

                  {hasThreads && (
                    <details class="composer-disclosure" open={threadsHasError || undefined}>
                      <summary class="composer-disclosure-summary">
                        <span class="composer-disclosure-title">Threads</span>
                        <span class={`composer-disclosure-meta${threadsHasError ? ' error' : ''}`}>{threadsHasError ? 'Perlu diperbaiki' : 'Opsional'}</span>
                      </summary>
                      <div class="composer-disclosure-body">
                        <p class="small muted">Atur siapa yang bisa membalas dan metadata Threads.</p>
                        {fieldError('threads') && <div class="field-error" role="alert">{fieldError('threads')}</div>}
                        <Field label="Siapa yang bisa membalas">
                          <select value={threadsReplyControl} onChange={(e) => setThreadsReplyControl((e.target as HTMLSelectElement).value as any)}>
                            <option value="everyone">Semua orang</option>
                            <option value="accounts_you_follow">Akun yang Anda ikuti</option>
                            <option value="mentioned_only">Hanya yang disebut</option>
                          </select>
                        </Field>
                        <Field label="Topic tag (opsional)" error={fieldError('threadsTopicTag')} hint="Maks. 50 karakter, tanpa titik atau &.">
                          <input value={threadsTopicTag} onInput={(e) => { setThreadsTopicTag((e.target as HTMLInputElement).value); markTouched('threadsTopicTag'); }} onBlur={() => markTouched('threadsTopicTag')} maxLength={50} placeholder="contoh: kopi" />
                        </Field>
                        <Field label="Alt text (opsional)">
                          <input value={threadsAltText} onInput={(e) => setThreadsAltText((e.target as HTMLInputElement).value)} maxLength={500} placeholder="Deskripsi gambar/video" />
                        </Field>
                      </div>
                    </details>
                  )}

                  {hasInstagram && (
                    <details class="composer-disclosure">
                      <summary class="composer-disclosure-summary">
                        <span class="composer-disclosure-title">Instagram</span>
                        <span class="composer-disclosure-meta">Opsional</span>
                      </summary>
                      <div class="composer-disclosure-body">
                        <Field label="Alt text (opsional)" hint="Deskripsi gambar untuk aksesibilitas. Maks. 1.000 karakter.">
                          <input value={instagramAltText} onInput={(e) => setInstagramAltText((e.target as HTMLInputElement).value)} maxLength={1000} placeholder="Deskripsi gambar" />
                        </Field>
                      </div>
                    </details>
                  )}
                </div>
              </section>
            )}

            <section class="form-section composer-section composer-summary" aria-labelledby="composer-summary-heading">
              <div class="section-head">
                <div>
                  <p class="section-kicker">Tinjau</p>
                  <h2 id="composer-summary-heading">Ringkasan postingan</h2>
                  <p class="muted small">Periksa sebelum mengirim.</p>
                </div>
              </div>

              <dl class="composer-summary-list">
                <div class="composer-summary-row">
                  <dt>Akun tujuan</dt>
                  <dd>
                    {selectedAccounts.length > 0 ? (
                      <div class="composer-summary-accounts">
                        {selectedAccounts.map((a) => (
                          <span key={a.id} class="composer-pill">{PLATFORM_LABEL[a.platform]} · {a.account_name || a.platform_account_id}</span>
                        ))}
                      </div>
                    ) : (
                      <span class="muted">Belum ada akun dipilih.</span>
                    )}
                  </dd>
                </div>
                <div class="composer-summary-row">
                  <dt>Media</dt>
                  <dd class="composer-summary-wrap">{selectedMediaLabel}</dd>
                </div>
                <div class="composer-summary-row">
                  <dt>Jadwal</dt>
                  <dd>{scheduleSummary}</dd>
                </div>
                <div class="composer-summary-row">
                  <dt>Status</dt>
                  <dd>
                    {visibleValidationErrors.length === 0 ? (
                      <span class="composer-status-ok">Siap diperiksa dan dikirim.</span>
                    ) : (
                      <div class="composer-status-warn">
                        <span>Perlu dilengkapi: {visibleValidationErrors.join(', ')}.</span>
                      </div>
                    )}
                  </dd>
                </div>
              </dl>

              {selectedAccounts.length === 0 && <p class="small muted">Pilih akun tujuan di bagian atas untuk melanjutkan.</p>}

              <div class="form-actions composer-actions">
                <button class="btn primary" type="submit" disabled={loading}>{loading ? 'Menyimpan...' : (publishNow ? 'Terbitkan Sekarang' : 'Jadwalkan Postingan')}</button>
                <span class="small muted composer-action-note">
                  {publishNow
                    ? 'Diproses sekarang di latar belakang, tanpa menunggu jadwal cron.'
                    : `Zona waktu: ${tzLabel}${scheduledLocal ? ` · ${scheduledLocal.replace('T', ' ')} ${tzLabel}` : ''}`}
                </span>
              </div>
            </section>
          </aside>
        </div>
      </form>
    </Layout>
  );
}
