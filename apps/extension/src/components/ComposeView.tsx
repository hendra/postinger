import type { CreateDraftInput, Phase1Platform, UpdateDraftInput } from '@jadwaloka/shared';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type {
  ApprovePostResponse,
  CreatePostResponse,
  MediaAsset,
  PinterestBoard,
  ScheduledPostItem,
} from '../lib/api-client';
import {
  buildExtensionPlatformOptions,
  canDirectScheduleOrPublish,
  canToggleExtensionAccount,
  getSchedulePresets,
  getTightestCaptionLimit,
  isPlatformSupportedInExtension,
  toggleExtensionAccountSelection,
  toLocalDateTimeInputValue,
  validateExtensionDraft,
  validateExtensionPost,
  validateInstagramImagePrecheck,
} from '../lib/composer';
import type { ExtensionMessage, ExtensionState, PageContext } from '../lib/messages';
import { buildInitialCaption } from '../lib/page-capture';
import type { QueueSubTab } from './QueueView';

export interface ComposeViewProps {
  state: ExtensionState;
  initialContext: PageContext | null;
  editingPost: ScheduledPostItem | null;
  onEditPostChange: (post: ScheduledPostItem | null) => void;
  sendMessage: <T>(message: ExtensionMessage) => Promise<T>;
  onPostCreated: () => Promise<void>;
  onOpenQueue: (subTab?: QueueSubTab) => void;
}

type ScheduleMode = 'none' | 'in_1_hour' | 'tomorrow_9am' | 'custom';
type SubmittingAction = 'draft' | 'submit' | 'schedule' | 'publish' | 'save' | 'withdraw' | null;

interface PreservedMediaPreview {
  assetId: string;
  previewUrl: string | null;
  contentType: string | null;
  label: string;
}

function dedupeImageUrls(context: PageContext | null): string[] {
  if (!context) return [];
  const raw = [context.initialImageUrl, context.ogImage, ...(context.images ?? [])];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    const trimmed = typeof item === 'string' ? item.trim() : '';
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

function formatPlatformLabel(platform: Phase1Platform): string {
  return platform.charAt(0).toUpperCase() + platform.slice(1);
}

function extractPinterestOptions(post: ScheduledPostItem | null): {
  boardId: string;
  link: string;
} {
  if (!post) {
    return { boardId: '', link: '' };
  }
  const fromPost = post.platform_options?.pinterest;
  const fromTarget = (post.post_targets ?? []).find((t) => t.platform === 'pinterest')
    ?.platform_options as { boardId?: unknown; link?: unknown } | undefined;
  const boardId =
    (typeof fromTarget?.boardId === 'string' && fromTarget.boardId) ||
    (typeof fromPost?.boardId === 'string' && fromPost.boardId) ||
    '';
  const link =
    (typeof fromTarget?.link === 'string' && fromTarget.link) ||
    (typeof fromPost?.link === 'string' && fromPost.link) ||
    '';
  return { boardId, link };
}

function defaultScheduleModeForRole(isApprover: boolean): ScheduleMode {
  return isApprover ? 'in_1_hour' : 'none';
}

function resolveInitialScheduleFromPost(
  post: ScheduledPostItem | null,
  isApprover: boolean
): { mode: ScheduleMode; customLocal: string } {
  const defaultLocal = toLocalDateTimeInputValue(new Date(Date.now() + 60 * 60 * 1000));
  if (!post) {
    return { mode: defaultScheduleModeForRole(isApprover), customLocal: defaultLocal };
  }
  if (post.scheduled_at) {
    const parsed = new Date(post.scheduled_at);
    if (!Number.isNaN(parsed.getTime())) {
      return { mode: 'custom', customLocal: toLocalDateTimeInputValue(parsed) };
    }
  }
  return { mode: 'none', customLocal: defaultLocal };
}

export function ComposeView({
  state,
  initialContext,
  editingPost,
  onEditPostChange,
  sendMessage,
  onPostCreated,
  onOpenQueue,
}: ComposeViewProps) {
  const isApprover = canDirectScheduleOrPublish(state.activeWorkspaceRole);
  const candidateImages = useMemo(() => dedupeImageUrls(initialContext), [initialContext]);

  const initialSchedule = resolveInitialScheduleFromPost(editingPost, isApprover);
  const initialPinterest = extractPinterestOptions(editingPost);

  const [caption, setCaption] = useState(() => {
    if (editingPost) return editingPost.caption ?? '';
    return initialContext
      ? buildInitialCaption({
          title: initialContext.title,
          url: initialContext.url,
          selectedText: initialContext.selectionText ?? '',
          ogImage: initialContext.ogImage ?? null,
          candidateImages,
        })
      : '';
  });

  const [selectedImageUrl, setSelectedImageUrl] = useState<string | null>(() =>
    editingPost ? null : (candidateImages[0] ?? null)
  );
  const [preservedMediaAssetIds, setPreservedMediaAssetIds] = useState<string[]>(() =>
    editingPost?.media_asset_ids ? [...editingPost.media_asset_ids] : []
  );
  const [preservedMediaPreview, setPreservedMediaPreview] =
    useState<PreservedMediaPreview | null>(null);
  const [showImageGrid, setShowImageGrid] = useState(false);
  const [importedMedia, setImportedMedia] = useState<{ url: string; assetId: string } | null>(null);
  const [imageDimensions, setImageDimensions] = useState<{
    url: string;
    width: number;
    height: number;
  } | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);

  const connectedAccounts = useMemo(
    () => state.accounts.filter((acc) => acc.status === 'connected'),
    [state.accounts]
  );

  const connectedAccountIdSet = useMemo(
    () => new Set(connectedAccounts.map((acc) => acc.id)),
    [connectedAccounts]
  );

  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>(() => {
    if (!editingPost) return [];
    const connectedIds = new Set(
      state.accounts.filter((acc) => acc.status === 'connected').map((acc) => acc.id)
    );
    return (editingPost.post_targets ?? [])
      .map((t) => t.social_account_id)
      .filter((id): id is string => typeof id === 'string' && connectedIds.has(id));
  });

  const [pinterestBoardsByAccount, setPinterestBoardsByAccount] = useState<
    Record<string, PinterestBoard[]>
  >({});
  const [loadingBoardsFor, setLoadingBoardsFor] = useState<string | null>(null);
  const [boardsError, setBoardsError] = useState<string | null>(null);
  const [pinterestBoardId, setPinterestBoardId] = useState(() => initialPinterest.boardId);
  const [pinterestLink, setPinterestLink] = useState(() => {
    if (editingPost) return initialPinterest.link;
    return initialContext?.url?.startsWith('https://') ? initialContext.url : '';
  });

  const [scheduleMode, setScheduleMode] = useState<ScheduleMode>(() => initialSchedule.mode);
  const [customScheduleLocal, setCustomScheduleLocal] = useState(
    () => initialSchedule.customLocal
  );

  const [submittingAction, setSubmittingAction] = useState<SubmittingAction>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [successTargetTab, setSuccessTargetTab] = useState<QueueSubTab>('scheduled');

  const hydratedEditIdRef = useRef<string | null>(editingPost?.id ?? null);
  const suppressNextClearResetRef = useRef(false);
  const prevContextRef = useRef<PageContext | null>(initialContext);
  const prevWorkspaceIdRef = useRef<string | null>(state.activeWorkspaceId);

  function applyFreshContext(ctx: PageContext | null, clearAlerts: boolean) {
    const imgs = dedupeImageUrls(ctx);
    setCaption(
      ctx
        ? buildInitialCaption({
            title: ctx.title,
            url: ctx.url,
            selectedText: ctx.selectionText ?? '',
            ogImage: ctx.ogImage ?? null,
            candidateImages: imgs,
          })
        : ''
    );
    setSelectedImageUrl(imgs[0] ?? null);
    setPreservedMediaAssetIds([]);
    setPreservedMediaPreview(null);
    setShowImageGrid(false);
    setImportedMedia(null);
    setImageDimensions(null);
    setMediaError(null);
    setSelectedAccountIds([]);
    setPinterestBoardId('');
    setPinterestLink(ctx?.url?.startsWith('https://') ? ctx.url : '');
    setScheduleMode(defaultScheduleModeForRole(isApprover));
    setCustomScheduleLocal(
      toLocalDateTimeInputValue(new Date(Date.now() + 60 * 60 * 1000))
    );
    if (clearAlerts) {
      setSubmitError(null);
      setSuccessMessage(null);
    }
  }

  // Hydrate composer fields when loading a post from Queue for editing (or returning to fresh compose).
  useEffect(() => {
    if (editingPost) {
      if (hydratedEditIdRef.current === editingPost.id) {
        return;
      }
      hydratedEditIdRef.current = editingPost.id;
      const schedule = resolveInitialScheduleFromPost(editingPost, isApprover);
      const pinOpts = extractPinterestOptions(editingPost);

      setCaption(editingPost.caption ?? '');
      setSelectedImageUrl(null);
      setPreservedMediaAssetIds(
        editingPost.media_asset_ids ? [...editingPost.media_asset_ids] : []
      );
      setPreservedMediaPreview(null);
      setShowImageGrid(false);
      setImportedMedia(null);
      setImageDimensions(null);
      setMediaError(null);
      setSelectedAccountIds(
        (editingPost.post_targets ?? [])
          .map((t) => t.social_account_id)
          .filter((id): id is string => typeof id === 'string' && connectedAccountIdSet.has(id))
      );
      setPinterestBoardId(pinOpts.boardId);
      setPinterestLink(pinOpts.link);
      setScheduleMode(schedule.mode);
      setCustomScheduleLocal(schedule.customLocal);
      setSubmitError(null);
      setSuccessMessage(null);
      return;
    }

    if (hydratedEditIdRef.current !== null) {
      hydratedEditIdRef.current = null;
      const keepSuccess = suppressNextClearResetRef.current;
      suppressNextClearResetRef.current = false;
      applyFreshContext(initialContext, !keepSuccess);
    }
  }, [editingPost, initialContext, isApprover]);

  // Sync context if modal is reopened with a different page/selection/image while not editing a draft.
  useEffect(() => {
    if (prevContextRef.current === initialContext) return;
    prevContextRef.current = initialContext;
    if (!initialContext || editingPost) return;
    applyFreshContext(initialContext, true);
  }, [initialContext, editingPost, isApprover]);

  // Reset workspace-dependent selections only when active workspace actually changes.
  useEffect(() => {
    if (prevWorkspaceIdRef.current === state.activeWorkspaceId) {
      return;
    }
    prevWorkspaceIdRef.current = state.activeWorkspaceId;
    setSelectedAccountIds([]);
    setPinterestBoardId('');
    setBoardsError(null);
    setImportedMedia(null);
    setScheduleMode(defaultScheduleModeForRole(isApprover));
  }, [state.activeWorkspaceId, isApprover]);

  // Hydrate preview URL and content type for saved draft media assets.
  useEffect(() => {
    const firstAssetId = preservedMediaAssetIds[0];
    if (!firstAssetId) {
      setPreservedMediaPreview(null);
      return;
    }

    let cancelled = false;
    void sendMessage<MediaAsset[]>({ type: 'LIST_MEDIA' })
      .then((assets) => {
        if (cancelled) return;
        const match = assets.find((a) => a.id === firstAssetId);
        if (!match) {
          setPreservedMediaPreview({
            assetId: firstAssetId,
            previewUrl: null,
            contentType: null,
            label: `Saved media (${firstAssetId.slice(0, 8)})`,
          });
          return;
        }
        const rawKey = match.object_key ?? match.objectKey ?? '';
        const filename = rawKey.split('/').pop() || `Saved media (${firstAssetId.slice(0, 8)})`;
        setPreservedMediaPreview({
          assetId: firstAssetId,
          previewUrl: match.previewUrl ?? match.preview_url ?? match.publicUrl ?? null,
          contentType: match.content_type ?? match.contentType ?? null,
          label: filename,
        });
      })
      .catch(() => {
        if (cancelled) return;
        setPreservedMediaPreview({
          assetId: firstAssetId,
          previewUrl: null,
          contentType: null,
          label: `Saved media (${firstAssetId.slice(0, 8)})`,
        });
      });

    return () => {
      cancelled = true;
    };
  }, [preservedMediaAssetIds.join(','), sendMessage]);

  const selectedAccounts = useMemo(
    () => connectedAccounts.filter((acc) => selectedAccountIds.includes(acc.id)),
    [connectedAccounts, selectedAccountIds]
  );

  const selectedPlatforms = useMemo(
    () => Array.from(new Set(selectedAccounts.map((acc) => acc.platform))),
    [selectedAccounts]
  );

  const pinterestAccount = useMemo(
    () => selectedAccounts.find((acc) => acc.platform === 'pinterest') ?? null,
    [selectedAccounts]
  );

  const hasInstagram = selectedPlatforms.includes('instagram');
  const hasPinterest = selectedPlatforms.includes('pinterest');
  const hasAttachedImage = Boolean(selectedImageUrl) || preservedMediaAssetIds.length > 0;
  const hasDraftContent = caption.trim().length > 0 || hasAttachedImage;
  const charLimit = getTightestCaptionLimit(selectedPlatforms);
  const isOverLimit = caption.length > charLimit;

  const editingStatus = editingPost?.status ?? null;
  const isEditingDraft = editingStatus === 'draft';
  const isEditingPending = editingStatus === 'pending_approval';
  const isEditingScheduled = editingStatus === 'scheduled';
  const isMemberLockedPending = Boolean(editingPost && isEditingPending && !isApprover);
  const isMemberOtherDraft = Boolean(
    editingPost &&
      isEditingDraft &&
      !isApprover &&
      state.userId &&
      editingPost.user_id &&
      editingPost.user_id !== state.userId
  );
  const isMemberLockedScheduled = Boolean(editingPost && isEditingScheduled && !isApprover);
  const canMutate = !isMemberLockedPending && !isMemberOtherDraft && !isMemberLockedScheduled;

  const instagramImageWarning = useMemo(() => {
    if (selectedImageUrl) {
      return validateInstagramImagePrecheck(selectedPlatforms, {
        url: selectedImageUrl,
        naturalWidth:
          imageDimensions && imageDimensions.url === selectedImageUrl
            ? imageDimensions.width
            : null,
        naturalHeight:
          imageDimensions && imageDimensions.url === selectedImageUrl
            ? imageDimensions.height
            : null,
      });
    }
    if (preservedMediaAssetIds.length > 0 && preservedMediaPreview) {
      return validateInstagramImagePrecheck(selectedPlatforms, {
        url: preservedMediaPreview.previewUrl,
        contentType: preservedMediaPreview.contentType,
      });
    }
    return null;
  }, [
    selectedPlatforms,
    selectedImageUrl,
    imageDimensions,
    preservedMediaAssetIds.length,
    preservedMediaPreview,
  ]);

  // Lazy-load Pinterest boards when a Pinterest account is selected.
  useEffect(() => {
    if (!pinterestAccount) {
      return;
    }

    const accountId = pinterestAccount.id;
    const cached = pinterestBoardsByAccount[accountId];
    if (cached) {
      if (!pinterestBoardId && cached[0]) {
        setPinterestBoardId(cached[0].id);
      }
      return;
    }

    let cancelled = false;
    setLoadingBoardsFor(accountId);
    setBoardsError(null);

    void sendMessage<PinterestBoard[]>({
      type: 'GET_PINTEREST_BOARDS',
      accountId,
    })
      .then((boards) => {
        if (cancelled) return;
        setPinterestBoardsByAccount((prev) => ({ ...prev, [accountId]: boards }));
        const firstBoard = boards[0];
        if (firstBoard) {
          setPinterestBoardId((current) => current || firstBoard.id);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setBoardsError(
          err instanceof Error ? err.message : 'Failed to load Pinterest boards.'
        );
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingBoardsFor(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [pinterestAccount, pinterestBoardsByAccount, pinterestBoardId, sendMessage]);

  function toggleAccount(accountId: string, platform: Phase1Platform) {
    if (!canToggleExtensionAccount(platform, selectedAccountIds.includes(accountId))) {
      return;
    }
    setSubmitError(null);
    setSuccessMessage(null);
    setSelectedAccountIds((prev) =>
      toggleExtensionAccountSelection(prev, accountId, platform)
    );
  }

  function handleSelectImage(url: string | null) {
    setSelectedImageUrl(url);
    if (url !== null) {
      setPreservedMediaAssetIds([]);
      setPreservedMediaPreview(null);
    }
    setImageDimensions(null);
    setMediaError(null);
    setSubmitError(null);
    if (importedMedia && importedMedia.url !== url) {
      setImportedMedia(null);
    }
  }

  function handleClearPreservedMedia() {
    setPreservedMediaAssetIds([]);
    setPreservedMediaPreview(null);
    setMediaError(null);
    setSubmitError(null);
  }

  function handleSwapImage() {
    if (candidateImages.length <= 1) return;
    if (candidateImages.length === 2 && selectedImageUrl) {
      const next =
        candidateImages.find((img) => img !== selectedImageUrl) ?? candidateImages[0] ?? null;
      handleSelectImage(next);
      return;
    }
    setShowImageGrid((prev) => !prev);
  }

  function resolveOptionalSchedule(): { ok: true; iso: string | null } | { ok: false; error: string } {
    if (scheduleMode === 'none') {
      return { ok: true, iso: null };
    }
    const presets = getSchedulePresets();
    if (scheduleMode === 'in_1_hour') {
      return { ok: true, iso: presets[0]?.iso ?? null };
    }
    if (scheduleMode === 'tomorrow_9am') {
      return { ok: true, iso: presets[1]?.iso ?? null };
    }
    const parsed = new Date(customScheduleLocal);
    if (Number.isNaN(parsed.getTime())) {
      return { ok: false, error: 'Please choose a valid schedule date and time.' };
    }
    return { ok: true, iso: parsed.toISOString() };
  }

  async function ensureMediaAssetIds(): Promise<string[] | null> {
    if (selectedImageUrl) {
      if (importedMedia && importedMedia.url === selectedImageUrl) {
        return [importedMedia.assetId];
      }
      try {
        const asset = await sendMessage<MediaAsset>({
          type: 'IMPORT_MEDIA_URL',
          url: selectedImageUrl,
        });
        setImportedMedia({ url: selectedImageUrl, assetId: asset.id });
        return [asset.id];
      } catch (err) {
        const reason =
          err instanceof Error ? err.message : 'Unable to import the selected image.';
        setMediaError(
          `Image import failed: ${reason} Your caption is preserved — retry, swap, or remove the image.`
        );
        return null;
      }
    }

    if (preservedMediaAssetIds.length > 0) {
      return preservedMediaAssetIds;
    }

    return [];
  }

  async function handleSaveDraft() {
    if (submittingAction || !canMutate) return;

    setSubmitError(null);
    setMediaError(null);
    setSuccessMessage(null);

    const draftError = validateExtensionDraft({
      caption,
      hasImage: hasAttachedImage,
    });
    if (draftError) {
      setSubmitError(draftError);
      return;
    }

    const scheduleResult = resolveOptionalSchedule();
    if (!scheduleResult.ok) {
      setSubmitError(scheduleResult.error);
      return;
    }

    setSubmittingAction('draft');
    try {
      const mediaAssetIds = await ensureMediaAssetIds();
      if (!mediaAssetIds) return;

      const platformOptions = buildExtensionPlatformOptions({
        platforms: selectedPlatforms,
        pinterestBoardId,
        pinterestLink,
        strict: false,
      });

      const payload: CreateDraftInput & UpdateDraftInput = {
        caption: caption.trim(),
        scheduledAt: scheduleResult.iso,
        targetAccountIds: selectedAccountIds,
        mediaAssetIds,
        platformOptions,
      };

      if (editingPost && isEditingDraft) {
        const updated = await sendMessage<ScheduledPostItem>({
          type: 'UPDATE_POST',
          postId: editingPost.id,
          input: payload,
        });
        setImportedMedia(null);
        setPreservedMediaAssetIds(updated.media_asset_ids ?? mediaAssetIds);
        setSelectedImageUrl(null);
        onEditPostChange({ ...editingPost, ...updated });
        setSuccessTargetTab('drafts');
        setSuccessMessage('Draft updated!');
      } else {
        await sendMessage<CreatePostResponse>({
          type: 'CREATE_DRAFT',
          input: payload,
        });
        setImportedMedia(null);
        setSuccessTargetTab('drafts');
        setSuccessMessage('Draft saved!');
      }

      await onPostCreated();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to save draft.');
    } finally {
      setSubmittingAction(null);
    }
  }

  async function handleSubmitForApproval() {
    if (submittingAction || !canMutate) return;

    setSubmitError(null);
    setMediaError(null);
    setSuccessMessage(null);

    const validationError = validateExtensionPost({
      caption,
      platforms: selectedPlatforms,
      hasImage: hasAttachedImage,
      pinterestBoardId,
      pinterestLink,
    });
    if (validationError) {
      setSubmitError(validationError);
      return;
    }

    if (instagramImageWarning) {
      setMediaError(instagramImageWarning);
      return;
    }

    const scheduleResult = resolveOptionalSchedule();
    if (!scheduleResult.ok) {
      setSubmitError(scheduleResult.error);
      return;
    }

    setSubmittingAction('submit');
    try {
      const mediaAssetIds = await ensureMediaAssetIds();
      if (!mediaAssetIds) return;

      const platformOptions = buildExtensionPlatformOptions({
        platforms: selectedPlatforms,
        pinterestBoardId,
        pinterestLink,
        strict: true,
      });

      const payload = {
        caption: caption.trim(),
        scheduledAt: scheduleResult.iso,
        targetAccountIds: selectedAccountIds,
        mediaAssetIds,
        platformOptions,
      };

      if (editingPost && isEditingDraft) {
        const updated = await sendMessage<ScheduledPostItem>({
          type: 'UPDATE_POST',
          postId: editingPost.id,
          input: payload,
        });
        onEditPostChange({ ...editingPost, ...updated });
        await sendMessage<ScheduledPostItem>({
          type: 'SUBMIT_POST',
          postId: editingPost.id,
          scheduledAt: scheduleResult.iso,
        });
        suppressNextClearResetRef.current = true;
        onEditPostChange(null);
      } else {
        await sendMessage<CreatePostResponse>({
          type: 'CREATE_POST',
          input: {
            ...payload,
            status: 'pending_approval',
          },
        });
      }

      setImportedMedia(null);
      setSuccessTargetTab('approvals');
      setSuccessMessage('Submitted for approval!');
      await onPostCreated();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to submit for approval.');
    } finally {
      setSubmittingAction(null);
    }
  }

  async function handleApproverAction(publishNow: boolean, saveOnly = false) {
    if (submittingAction || !canMutate || !isApprover) return;

    setSubmitError(null);
    setMediaError(null);
    setSuccessMessage(null);

    const validationError = validateExtensionPost({
      caption,
      platforms: selectedPlatforms,
      hasImage: hasAttachedImage,
      pinterestBoardId,
      pinterestLink,
    });
    if (validationError) {
      setSubmitError(validationError);
      return;
    }

    if (instagramImageWarning) {
      setMediaError(instagramImageWarning);
      return;
    }

    let resolvedIso: string | null = null;
    if (publishNow) {
      resolvedIso = new Date().toISOString();
    } else {
      const scheduleResult = resolveOptionalSchedule();
      if (!scheduleResult.ok) {
        setSubmitError(scheduleResult.error);
        return;
      }
      if (!scheduleResult.iso) {
        if (!saveOnly) {
          setSubmitError('Please choose a schedule date and time.');
          return;
        }
      } else if (!saveOnly && Date.parse(scheduleResult.iso) <= Date.now()) {
        setSubmitError('Schedule time must be in the future.');
        return;
      }
      resolvedIso = scheduleResult.iso;
    }

    setSubmittingAction(saveOnly ? 'save' : publishNow ? 'publish' : 'schedule');
    try {
      const mediaAssetIds = await ensureMediaAssetIds();
      if (!mediaAssetIds) return;

      const platformOptions = buildExtensionPlatformOptions({
        platforms: selectedPlatforms,
        pinterestBoardId,
        pinterestLink,
        strict: true,
      });

      const basePayload = {
        caption: caption.trim(),
        targetAccountIds: selectedAccountIds,
        mediaAssetIds,
        platformOptions,
      };

      if (saveOnly && editingPost && isEditingPending) {
        const updated = await sendMessage<ScheduledPostItem>({
          type: 'UPDATE_POST',
          postId: editingPost.id,
          input: { ...basePayload, scheduledAt: resolvedIso },
        });
        setImportedMedia(null);
        setPreservedMediaAssetIds(updated.media_asset_ids ?? mediaAssetIds);
        setSelectedImageUrl(null);
        onEditPostChange({ ...editingPost, ...updated });
        setSuccessTargetTab('approvals');
        setSuccessMessage('Pending post updated!');
        await onPostCreated();
        return;
      }

      if (saveOnly && editingPost && isEditingScheduled) {
        if (!resolvedIso) {
          setSubmitError('Please choose a valid schedule date and time.');
          return;
        }
        await sendMessage<ScheduledPostItem>({
          type: 'UPDATE_POST',
          postId: editingPost.id,
          input: { ...basePayload, scheduledAt: resolvedIso },
        });
        suppressNextClearResetRef.current = true;
        onEditPostChange(null);
        setImportedMedia(null);
        setSuccessTargetTab('scheduled');
        setSuccessMessage('Scheduled post updated!');
        await onPostCreated();
        return;
      }

      if (editingPost && (isEditingDraft || isEditingPending)) {
        const updated = await sendMessage<ScheduledPostItem>({
          type: 'UPDATE_POST',
          postId: editingPost.id,
          input: {
            ...basePayload,
            scheduledAt: publishNow ? null : resolvedIso,
          },
        });
        let latestPost: ScheduledPostItem = { ...editingPost, ...updated };
        onEditPostChange(latestPost);

        if (latestPost.status === 'draft') {
          const submitted = await sendMessage<ScheduledPostItem>({
            type: 'SUBMIT_POST',
            postId: editingPost.id,
            scheduledAt: publishNow ? null : resolvedIso,
          });
          latestPost = { ...latestPost, ...submitted };
          onEditPostChange(latestPost);
        }

        try {
          await sendMessage<ApprovePostResponse>({
            type: 'APPROVE_POST',
            postId: editingPost.id,
            ...(publishNow ? { publishNow: true } : { scheduledAt: resolvedIso ?? undefined }),
          });
        } catch (approveErr) {
          await onPostCreated().catch(() => {});
          throw approveErr;
        }

        suppressNextClearResetRef.current = true;
        onEditPostChange(null);
        setImportedMedia(null);
        setSuccessTargetTab('scheduled');
        setSuccessMessage(
          publishNow ? 'Post approved and publishing now!' : 'Post approved and scheduled!'
        );
        await onPostCreated();
        return;
      }

      if (!resolvedIso) {
        setSubmitError('Please choose a valid schedule date and time.');
        return;
      }

      await sendMessage<CreatePostResponse>({
        type: 'CREATE_POST',
        input: {
          ...basePayload,
          scheduledAt: resolvedIso,
          publishNow,
        },
      });

      setImportedMedia(null);
      setSuccessTargetTab('scheduled');
      setSuccessMessage(
        publishNow ? 'Post published successfully!' : 'Post scheduled successfully!'
      );
      await onPostCreated();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to submit post.');
    } finally {
      setSubmittingAction(null);
    }
  }

  async function handleWithdrawEditing() {
    if (!editingPost || submittingAction) return;
    setSubmitError(null);
    setSuccessMessage(null);
    setSubmittingAction('withdraw');
    try {
      const updated = await sendMessage<ScheduledPostItem>({
        type: 'WITHDRAW_POST',
        postId: editingPost.id,
      });
      onEditPostChange({ ...editingPost, ...updated, status: 'draft' });
      setSuccessTargetTab('drafts');
      setSuccessMessage('Withdrawn to draft. You can continue editing now.');
      await onPostCreated();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to withdraw post.');
    } finally {
      setSubmittingAction(null);
    }
  }

  function handleCancelEdit() {
    hydratedEditIdRef.current = null;
    suppressNextClearResetRef.current = false;
    onEditPostChange(null);
    applyFreshContext(initialContext, true);
  }

  const pinterestBoards = pinterestAccount
    ? (pinterestBoardsByAccount[pinterestAccount.id] ?? [])
    : [];

  return (
    <div class="jadwaloka-body">
      {editingPost ? (
        <div class="jadwaloka-editing-banner">
          <span>
            Editing{' '}
            <strong>
              {isEditingDraft
                ? 'Draft'
                : isEditingPending
                  ? 'Pending Approval'
                  : 'Scheduled Post'}
            </strong>
          </span>
          <button
            type="button"
            class="jadwaloka-link-btn"
            style={{ padding: '2px 6px' }}
            disabled={submittingAction !== null}
            onClick={handleCancelEdit}
          >
            Cancel edit
          </button>
        </div>
      ) : null}

      {editingPost?.rejection_reason ? (
        <div class="jadwaloka-rejection-note" role="alert">
          <strong>Rejected by reviewer:</strong> {editingPost.rejection_reason}
        </div>
      ) : null}

      {isMemberLockedPending ? (
        <div class="jadwaloka-alert jadwaloka-alert-info" role="status">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
            <span>Pending approval posts cannot be edited directly. Withdraw to draft first.</span>
            <button
              type="button"
              class="jadwaloka-btn jadwaloka-btn-secondary jadwaloka-btn-sm"
              disabled={submittingAction !== null}
              onClick={() => void handleWithdrawEditing()}
            >
              {submittingAction === 'withdraw' ? 'Withdrawing...' : 'Withdraw'}
            </button>
          </div>
        </div>
      ) : null}

      {isMemberOtherDraft || isMemberLockedScheduled ? (
        <div class="jadwaloka-alert jadwaloka-alert-error" role="alert">
          {isMemberOtherDraft
            ? 'You can only edit drafts you created.'
            : 'Only workspace owners or admins can edit scheduled posts.'}
        </div>
      ) : null}

      {successMessage ? (
        <div class="jadwaloka-alert jadwaloka-alert-success" role="status">
          {successMessage}{' '}
          <button
            type="button"
            class="jadwaloka-link-btn"
            style={{ padding: 0, textDecoration: 'underline', color: '#15803d' }}
            onClick={() => onOpenQueue(successTargetTab)}
          >
            View {successTargetTab === 'drafts' ? 'drafts' : successTargetTab === 'approvals' ? 'approvals' : 'queue'}
          </button>
        </div>
      ) : null}

      {submitError ? (
        <div class="jadwaloka-alert jadwaloka-alert-error" role="alert">
          {submitError}
        </div>
      ) : null}

      <div class="jadwaloka-section">
        <span class="jadwaloka-label">
          <span>Accounts</span>
          {state.activeWorkspaceRole ? (
            <span class="jadwaloka-role-badge">{state.activeWorkspaceRole}</span>
          ) : null}
        </span>
        {connectedAccounts.length === 0 ? (
          <p class="jadwaloka-hint">
            No connected social accounts in this workspace. Connect one in the Jadwaloka web app.
          </p>
        ) : (
          <div class="jadwaloka-pills">
            {connectedAccounts.map((account) => {
              const supported = isPlatformSupportedInExtension(account.platform);
              const selected = selectedAccountIds.includes(account.id);
              const canToggle = canToggleExtensionAccount(account.platform, selected);
              const label =
                account.account_name ||
                account.platform_account_id ||
                formatPlatformLabel(account.platform);
              return (
                <button
                  key={account.id}
                  type="button"
                  class={`jadwaloka-pill${selected ? ' is-selected' : ''}`}
                  disabled={!canToggle || submittingAction !== null || !canMutate}
                  title={
                    supported
                      ? `${formatPlatformLabel(account.platform)}: ${label}`
                      : selected
                        ? `${formatPlatformLabel(account.platform)} requires video upload and is unavailable in the browser extension. Click to deselect.`
                        : `${formatPlatformLabel(account.platform)} requires video upload and is unavailable in the browser extension.`
                  }
                  onClick={() => toggleAccount(account.id, account.platform)}
                >
                  <span class="jadwaloka-pill-tag">{account.platform}</span>
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div class="jadwaloka-section">
        <label class="jadwaloka-label" for="jadwaloka-caption">
          <span>Caption</span>
          <span class={`jadwaloka-char-counter${isOverLimit ? ' is-over' : ''}`}>
            {caption.length} / {charLimit}
          </span>
        </label>
        <textarea
          id="jadwaloka-caption"
          class="jadwaloka-textarea"
          placeholder="Write your caption..."
          value={caption}
          onInput={(e) => {
            setCaption((e.target as HTMLTextAreaElement).value);
            setSubmitError(null);
            setSuccessMessage(null);
          }}
          disabled={submittingAction !== null || !canMutate}
        />
      </div>

      <div class="jadwaloka-section">
        <span class="jadwaloka-label">Image</span>
        {selectedImageUrl ? (
          <div class="jadwaloka-media-card">
            <div class="jadwaloka-media-row">
              <img
                class="jadwaloka-media-thumb"
                src={selectedImageUrl}
                alt="Selected media"
                onLoad={(e) => {
                  const img = e.currentTarget;
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    setImageDimensions({
                      url: selectedImageUrl,
                      width: img.naturalWidth,
                      height: img.naturalHeight,
                    });
                  }
                }}
              />
              <div class="jadwaloka-media-meta">
                <span class="jadwaloka-media-url" title={selectedImageUrl}>
                  {selectedImageUrl}
                </span>
                <div class="jadwaloka-media-actions">
                  {candidateImages.length > 1 ? (
                    <button
                      type="button"
                      class="jadwaloka-btn jadwaloka-btn-secondary jadwaloka-btn-sm"
                      onClick={handleSwapImage}
                      disabled={submittingAction !== null || !canMutate}
                    >
                      Swap ({candidateImages.length})
                    </button>
                  ) : null}
                  <button
                    type="button"
                    class="jadwaloka-btn jadwaloka-btn-danger jadwaloka-btn-sm"
                    onClick={() => handleSelectImage(null)}
                    disabled={submittingAction !== null || !canMutate}
                  >
                    Remove
                  </button>
                </div>
              </div>
            </div>

            {showImageGrid && candidateImages.length > 1 ? (
              <div class="jadwaloka-media-grid">
                {candidateImages.map((imgUrl) => (
                  <button
                    key={imgUrl}
                    type="button"
                    class={`jadwaloka-media-grid-item${imgUrl === selectedImageUrl ? ' is-active' : ''}`}
                    onClick={() => {
                      handleSelectImage(imgUrl);
                      setShowImageGrid(false);
                    }}
                    title={imgUrl}
                  >
                    <img src={imgUrl} alt="Candidate media" />
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : preservedMediaAssetIds.length > 0 ? (
          <div class="jadwaloka-media-card">
            <div class="jadwaloka-media-row">
              {preservedMediaPreview?.previewUrl ? (
                <img
                  class="jadwaloka-media-thumb"
                  src={preservedMediaPreview.previewUrl}
                  alt="Saved media"
                />
              ) : (
                <div class="jadwaloka-media-placeholder">MEDIA</div>
              )}
              <div class="jadwaloka-media-meta">
                <span class="jadwaloka-media-url">
                  {preservedMediaAssetIds.length > 1
                    ? `${preservedMediaAssetIds.length} saved media items`
                    : (preservedMediaPreview?.label ?? 'Saved media attachment')}
                </span>
                <div class="jadwaloka-media-actions">
                  {candidateImages[0] ? (
                    <button
                      type="button"
                      class="jadwaloka-btn jadwaloka-btn-secondary jadwaloka-btn-sm"
                      onClick={() => handleSelectImage(candidateImages[0] ?? null)}
                      disabled={submittingAction !== null || !canMutate}
                    >
                      Use page image
                    </button>
                  ) : null}
                  <button
                    type="button"
                    class="jadwaloka-btn jadwaloka-btn-danger jadwaloka-btn-sm"
                    onClick={handleClearPreservedMedia}
                    disabled={submittingAction !== null || !canMutate}
                  >
                    Remove
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div class="jadwaloka-media-card">
            <div class="jadwaloka-media-row" style={{ justifyContent: 'space-between' }}>
              <span class="jadwaloka-hint">No image attached</span>
              {candidateImages[0] ? (
                <button
                  type="button"
                  class="jadwaloka-btn jadwaloka-btn-secondary jadwaloka-btn-sm"
                  onClick={() => handleSelectImage(candidateImages[0] ?? null)}
                  disabled={submittingAction !== null || !canMutate}
                >
                  Attach image
                </button>
              ) : null}
            </div>
          </div>
        )}

        {mediaError ? (
          <div class="jadwaloka-alert jadwaloka-alert-error" role="alert">
            {mediaError}
          </div>
        ) : instagramImageWarning ? (
          <div class="jadwaloka-alert jadwaloka-alert-error" role="alert">
            {instagramImageWarning}
          </div>
        ) : null}

        {hasInstagram && !hasAttachedImage ? (
          <p class="jadwaloka-hint" style={{ color: '#b45309' }}>
            Instagram requires an image attachment.
          </p>
        ) : null}
      </div>

      {hasPinterest ? (
        <div class="jadwaloka-section">
          <div class="jadwaloka-section">
            <label class="jadwaloka-label" for="jadwaloka-pinterest-board">
              Pinterest Board
            </label>
            <select
              id="jadwaloka-pinterest-board"
              class="jadwaloka-select"
              value={pinterestBoardId}
              onChange={(e) => setPinterestBoardId((e.target as HTMLSelectElement).value)}
              disabled={loadingBoardsFor !== null || submittingAction !== null || !canMutate}
            >
              {loadingBoardsFor ? (
                <option value="">Loading boards...</option>
              ) : pinterestBoards.length === 0 ? (
                <option value="">No boards found</option>
              ) : (
                pinterestBoards.map((board) => (
                  <option key={board.id} value={board.id}>
                    {board.name}
                  </option>
                ))
              )}
            </select>
            {boardsError ? <p class="jadwaloka-hint" style={{ color: '#dc2626' }}>{boardsError}</p> : null}
          </div>

          <div class="jadwaloka-section">
            <label class="jadwaloka-label" for="jadwaloka-pinterest-link">
              Pinterest Destination Link
            </label>
            <input
              id="jadwaloka-pinterest-link"
              class="jadwaloka-input"
              type="url"
              placeholder="https://example.com/article"
              value={pinterestLink}
              onInput={(e) => setPinterestLink((e.target as HTMLInputElement).value)}
              disabled={submittingAction !== null || !canMutate}
            />
          </div>
        </div>
      ) : null}

      <div class="jadwaloka-section">
        <span class="jadwaloka-label">
          {isApprover ? 'Schedule' : 'Preferred Schedule (optional)'}
        </span>
        <div class="jadwaloka-schedule-presets">
          {!isEditingScheduled ? (
            <button
              type="button"
              class={`jadwaloka-preset-btn${scheduleMode === 'none' ? ' is-active' : ''}`}
              onClick={() => setScheduleMode('none')}
              disabled={submittingAction !== null || !canMutate}
            >
              None
            </button>
          ) : null}
          <button
            type="button"
            class={`jadwaloka-preset-btn${scheduleMode === 'in_1_hour' ? ' is-active' : ''}`}
            onClick={() => setScheduleMode('in_1_hour')}
            disabled={submittingAction !== null || !canMutate}
          >
            In 1 hour
          </button>
          <button
            type="button"
            class={`jadwaloka-preset-btn${scheduleMode === 'tomorrow_9am' ? ' is-active' : ''}`}
            onClick={() => setScheduleMode('tomorrow_9am')}
            disabled={submittingAction !== null || !canMutate}
          >
            Tomorrow 9am
          </button>
          <button
            type="button"
            class={`jadwaloka-preset-btn${scheduleMode === 'custom' ? ' is-active' : ''}`}
            onClick={() => setScheduleMode('custom')}
            disabled={submittingAction !== null || !canMutate}
          >
            Custom
          </button>
        </div>

        {!isApprover ? (
          <p class="jadwaloka-hint">
            Workspace owners/admins review and schedule posts submitted for approval.
          </p>
        ) : null}

        {scheduleMode === 'custom' ? (
          <input
            type="datetime-local"
            class="jadwaloka-input"
            value={customScheduleLocal}
            onInput={(e) => setCustomScheduleLocal((e.target as HTMLInputElement).value)}
            disabled={submittingAction !== null || !canMutate}
          />
        ) : null}
      </div>

      {canMutate ? (
        <div class="jadwaloka-actions-row">
          {(!editingPost || isEditingDraft) ? (
            <>
              <button
                type="button"
                class="jadwaloka-btn jadwaloka-btn-secondary"
                disabled={submittingAction !== null || !hasDraftContent}
                onClick={() => void handleSaveDraft()}
              >
                {submittingAction === 'draft' ? 'Saving...' : 'Save Draft'}
              </button>
              {isApprover ? (
                <>
                  <button
                    type="button"
                    class="jadwaloka-btn jadwaloka-btn-secondary"
                    disabled={submittingAction !== null}
                    onClick={() => void handleApproverAction(false)}
                  >
                    {submittingAction === 'schedule' ? 'Scheduling...' : 'Schedule'}
                  </button>
                  <button
                    type="button"
                    class="jadwaloka-btn jadwaloka-btn-primary"
                    disabled={submittingAction !== null}
                    onClick={() => void handleApproverAction(true)}
                  >
                    {submittingAction === 'publish' ? 'Publishing...' : 'Publish Now'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  class="jadwaloka-btn jadwaloka-btn-primary"
                  disabled={submittingAction !== null}
                  onClick={() => void handleSubmitForApproval()}
                >
                  {submittingAction === 'submit' ? 'Submitting...' : 'Submit for Approval'}
                </button>
              )}
            </>
          ) : isEditingPending && isApprover ? (
            <>
              <button
                type="button"
                class="jadwaloka-btn jadwaloka-btn-secondary"
                disabled={submittingAction !== null}
                onClick={() => void handleApproverAction(false, true)}
              >
                {submittingAction === 'save' ? 'Saving...' : 'Save Changes'}
              </button>
              <button
                type="button"
                class="jadwaloka-btn jadwaloka-btn-secondary"
                disabled={submittingAction !== null}
                onClick={() => void handleApproverAction(false)}
              >
                {submittingAction === 'schedule' ? 'Approving...' : 'Approve & Schedule'}
              </button>
              <button
                type="button"
                class="jadwaloka-btn jadwaloka-btn-primary"
                disabled={submittingAction !== null}
                onClick={() => void handleApproverAction(true)}
              >
                {submittingAction === 'publish' ? 'Publishing...' : 'Approve & Publish'}
              </button>
            </>
          ) : isEditingScheduled && isApprover ? (
            <button
              type="button"
              class="jadwaloka-btn jadwaloka-btn-primary"
              disabled={submittingAction !== null}
              onClick={() => void handleApproverAction(false, true)}
            >
              {submittingAction === 'save' ? 'Saving...' : 'Save Changes'}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
