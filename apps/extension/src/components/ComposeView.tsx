import type { CreatePostInput, Phase1Platform } from '@postinger/shared';
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { CreatePostResponse, MediaAsset, PinterestBoard } from '../lib/api-client';
import {
  getSchedulePresets,
  getTightestCaptionLimit,
  isPlatformSupportedInExtension,
  validateExtensionPost,
  validateInstagramImagePrecheck,
} from '../lib/composer';
import type { ExtensionMessage, ExtensionState, PageContext } from '../lib/messages';
import { buildInitialCaption } from '../lib/page-capture';

export interface ComposeViewProps {
  state: ExtensionState;
  initialContext: PageContext | null;
  sendMessage: <T>(message: ExtensionMessage) => Promise<T>;
  onPostCreated: () => Promise<void>;
  onOpenQueue: () => void;
}

type ScheduleMode = 'in_1_hour' | 'tomorrow_9am' | 'custom';

function toLocalDateTimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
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

export function ComposeView({
  state,
  initialContext,
  sendMessage,
  onPostCreated,
  onOpenQueue,
}: ComposeViewProps) {
  const candidateImages = useMemo(() => dedupeImageUrls(initialContext), [initialContext]);

  const [caption, setCaption] = useState(() =>
    initialContext
      ? buildInitialCaption({
          title: initialContext.title,
          url: initialContext.url,
          selectedText: initialContext.selectionText ?? '',
          ogImage: initialContext.ogImage ?? null,
          candidateImages,
        })
      : ''
  );

  const [selectedImageUrl, setSelectedImageUrl] = useState<string | null>(
    () => candidateImages[0] ?? null
  );
  const [showImageGrid, setShowImageGrid] = useState(false);
  const [importedMedia, setImportedMedia] = useState<{ url: string; assetId: string } | null>(null);
  const [imageDimensions, setImageDimensions] = useState<{
    url: string;
    width: number;
    height: number;
  } | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);

  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);

  const [pinterestBoardsByAccount, setPinterestBoardsByAccount] = useState<
    Record<string, PinterestBoard[]>
  >({});
  const [loadingBoardsFor, setLoadingBoardsFor] = useState<string | null>(null);
  const [boardsError, setBoardsError] = useState<string | null>(null);
  const [pinterestBoardId, setPinterestBoardId] = useState('');
  const [pinterestLink, setPinterestLink] = useState(() =>
    initialContext?.url?.startsWith('https://') ? initialContext.url : ''
  );

  const [scheduleMode, setScheduleMode] = useState<ScheduleMode>('in_1_hour');
  const [customScheduleLocal, setCustomScheduleLocal] = useState(() =>
    toLocalDateTimeInputValue(new Date(Date.now() + 60 * 60 * 1000))
  );

  const [submittingAction, setSubmittingAction] = useState<'schedule' | 'publish' | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Sync context if modal is reopened with a different page/selection/image.
  useEffect(() => {
    if (!initialContext) return;
    setCaption(
      buildInitialCaption({
        title: initialContext.title,
        url: initialContext.url,
        selectedText: initialContext.selectionText ?? '',
        ogImage: initialContext.ogImage ?? null,
        candidateImages,
      })
    );
    setSelectedImageUrl(candidateImages[0] ?? null);
    setShowImageGrid(false);
    setImportedMedia(null);
    setImageDimensions(null);
    setMediaError(null);
    setPinterestLink(initialContext.url?.startsWith('https://') ? initialContext.url : '');
  }, [initialContext, candidateImages]);

  // Reset workspace-dependent selections when active workspace changes.
  useEffect(() => {
    setSelectedAccountIds([]);
    setPinterestBoardId('');
    setBoardsError(null);
    setImportedMedia(null);
  }, [state.activeWorkspaceId]);

  const connectedAccounts = useMemo(
    () => state.accounts.filter((acc) => acc.status === 'connected'),
    [state.accounts]
  );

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
  const charLimit = getTightestCaptionLimit(selectedPlatforms);
  const isOverLimit = caption.length > charLimit;
  const instagramImageWarning = useMemo(
    () =>
      validateInstagramImagePrecheck(selectedPlatforms, {
        url: selectedImageUrl,
        naturalWidth:
          imageDimensions && imageDimensions.url === selectedImageUrl
            ? imageDimensions.width
            : null,
        naturalHeight:
          imageDimensions && imageDimensions.url === selectedImageUrl
            ? imageDimensions.height
            : null,
      }),
    [selectedPlatforms, selectedImageUrl, imageDimensions]
  );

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
    if (!isPlatformSupportedInExtension(platform)) return;
    setSubmitError(null);
    setSuccessMessage(null);
    setSelectedAccountIds((prev) =>
      prev.includes(accountId) ? prev.filter((id) => id !== accountId) : [...prev, accountId]
    );
  }

  function handleSelectImage(url: string | null) {
    setSelectedImageUrl(url);
    setImageDimensions(null);
    setMediaError(null);
    setSubmitError(null);
    if (importedMedia && importedMedia.url !== url) {
      setImportedMedia(null);
    }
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

  function resolveScheduledAt(publishNow: boolean): string | null {
    if (publishNow) {
      return new Date().toISOString();
    }

    const presets = getSchedulePresets();
    if (scheduleMode === 'in_1_hour') {
      return presets[0]?.iso ?? null;
    }
    if (scheduleMode === 'tomorrow_9am') {
      return presets[1]?.iso ?? null;
    }

    const parsed = new Date(customScheduleLocal);
    if (Number.isNaN(parsed.getTime())) {
      return null;
    }
    return parsed.toISOString();
  }

  async function handleSubmit(publishNow: boolean) {
    if (submittingAction) return;

    setSubmitError(null);
    setMediaError(null);
    setSuccessMessage(null);

    const validationError = validateExtensionPost({
      caption,
      platforms: selectedPlatforms,
      hasImage: Boolean(selectedImageUrl),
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

    const scheduledAt = resolveScheduledAt(publishNow);
    if (!scheduledAt) {
      setSubmitError('Please choose a valid schedule date and time.');
      return;
    }

    setSubmittingAction(publishNow ? 'publish' : 'schedule');

    try {
      let mediaAssetId: string | null = null;
      if (selectedImageUrl) {
        if (importedMedia && importedMedia.url === selectedImageUrl) {
          mediaAssetId = importedMedia.assetId;
        } else {
          try {
            const asset = await sendMessage<MediaAsset>({
              type: 'IMPORT_MEDIA_URL',
              url: selectedImageUrl,
            });
            mediaAssetId = asset.id;
            setImportedMedia({ url: selectedImageUrl, assetId: asset.id });
          } catch (err) {
            const reason =
              err instanceof Error ? err.message : 'Unable to import the selected image.';
            setMediaError(
              `Image import failed: ${reason} Your caption is preserved — retry, swap, or remove the image.`
            );
            return;
          }
        }
      }

      const input: CreatePostInput = {
        caption: caption.trim(),
        scheduledAt,
        targetAccountIds: selectedAccountIds,
        mediaAssetIds: mediaAssetId ? [mediaAssetId] : [],
        platformOptions: hasPinterest
          ? {
              pinterest: {
                boardId: pinterestBoardId.trim(),
                link: pinterestLink.trim(),
              },
            }
          : {},
        publishNow,
      };

      await sendMessage<CreatePostResponse>({
        type: 'SUBMIT_POST',
        input,
      });

      setImportedMedia(null);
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

  const pinterestBoards = pinterestAccount
    ? (pinterestBoardsByAccount[pinterestAccount.id] ?? [])
    : [];

  return (
    <div class="postinger-body">
      {successMessage ? (
        <div class="postinger-alert postinger-alert-success" role="status">
          {successMessage}{' '}
          <button
            type="button"
            class="postinger-link-btn"
            style={{ padding: 0, textDecoration: 'underline', color: '#15803d' }}
            onClick={onOpenQueue}
          >
            View queue
          </button>
        </div>
      ) : null}

      {submitError ? (
        <div class="postinger-alert postinger-alert-error" role="alert">
          {submitError}
        </div>
      ) : null}

      <div class="postinger-section">
        <span class="postinger-label">Accounts</span>
        {connectedAccounts.length === 0 ? (
          <p class="postinger-hint">
            No connected social accounts in this workspace. Connect one in the Postinger web app.
          </p>
        ) : (
          <div class="postinger-pills">
            {connectedAccounts.map((account) => {
              const supported = isPlatformSupportedInExtension(account.platform);
              const selected = selectedAccountIds.includes(account.id);
              const label =
                account.account_name ||
                account.platform_account_id ||
                formatPlatformLabel(account.platform);
              return (
                <button
                  key={account.id}
                  type="button"
                  class={`postinger-pill${selected ? ' is-selected' : ''}`}
                  disabled={!supported || submittingAction !== null}
                  title={
                    supported
                      ? `${formatPlatformLabel(account.platform)}: ${label}`
                      : `${formatPlatformLabel(account.platform)} requires video upload and is unavailable in the browser extension.`
                  }
                  onClick={() => toggleAccount(account.id, account.platform)}
                >
                  <span class="postinger-pill-tag">{account.platform}</span>
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div class="postinger-section">
        <label class="postinger-label" for="postinger-caption">
          <span>Caption</span>
          <span class={`postinger-char-counter${isOverLimit ? ' is-over' : ''}`}>
            {caption.length} / {charLimit}
          </span>
        </label>
        <textarea
          id="postinger-caption"
          class="postinger-textarea"
          placeholder="Write your caption..."
          value={caption}
          onInput={(e) => {
            setCaption((e.target as HTMLTextAreaElement).value);
            setSubmitError(null);
            setSuccessMessage(null);
          }}
          disabled={submittingAction !== null}
        />
      </div>

      <div class="postinger-section">
        <span class="postinger-label">Image</span>
        {selectedImageUrl ? (
          <div class="postinger-media-card">
            <div class="postinger-media-row">
              <img
                class="postinger-media-thumb"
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
              <div class="postinger-media-meta">
                <span class="postinger-media-url" title={selectedImageUrl}>
                  {selectedImageUrl}
                </span>
                <div class="postinger-media-actions">
                  {candidateImages.length > 1 ? (
                    <button
                      type="button"
                      class="postinger-btn postinger-btn-secondary postinger-btn-sm"
                      onClick={handleSwapImage}
                      disabled={submittingAction !== null}
                    >
                      Swap ({candidateImages.length})
                    </button>
                  ) : null}
                  <button
                    type="button"
                    class="postinger-btn postinger-btn-danger postinger-btn-sm"
                    onClick={() => handleSelectImage(null)}
                    disabled={submittingAction !== null}
                  >
                    Remove
                  </button>
                </div>
              </div>
            </div>

            {showImageGrid && candidateImages.length > 1 ? (
              <div class="postinger-media-grid">
                {candidateImages.map((imgUrl) => (
                  <button
                    key={imgUrl}
                    type="button"
                    class={`postinger-media-grid-item${imgUrl === selectedImageUrl ? ' is-active' : ''}`}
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
        ) : (
          <div class="postinger-media-card">
            <div class="postinger-media-row" style={{ justifyContent: 'space-between' }}>
              <span class="postinger-hint">No image attached</span>
              {candidateImages[0] ? (
                <button
                  type="button"
                  class="postinger-btn postinger-btn-secondary postinger-btn-sm"
                  onClick={() => handleSelectImage(candidateImages[0] ?? null)}
                  disabled={submittingAction !== null}
                >
                  Attach image
                </button>
              ) : null}
            </div>
          </div>
        )}

        {mediaError ? (
          <div class="postinger-alert postinger-alert-error" role="alert">
            {mediaError}
          </div>
        ) : instagramImageWarning ? (
          <div class="postinger-alert postinger-alert-error" role="alert">
            {instagramImageWarning}
          </div>
        ) : null}

        {hasInstagram && !selectedImageUrl ? (
          <p class="postinger-hint" style={{ color: '#b45309' }}>
            Instagram requires an image attachment.
          </p>
        ) : null}
      </div>

      {hasPinterest ? (
        <div class="postinger-section">
          <div class="postinger-section">
            <label class="postinger-label" for="postinger-pinterest-board">
              Pinterest Board
            </label>
            <select
              id="postinger-pinterest-board"
              class="postinger-select"
              value={pinterestBoardId}
              onChange={(e) => setPinterestBoardId((e.target as HTMLSelectElement).value)}
              disabled={loadingBoardsFor !== null || submittingAction !== null}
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
            {boardsError ? <p class="postinger-hint" style={{ color: '#dc2626' }}>{boardsError}</p> : null}
          </div>

          <div class="postinger-section">
            <label class="postinger-label" for="postinger-pinterest-link">
              Pinterest Destination Link
            </label>
            <input
              id="postinger-pinterest-link"
              class="postinger-input"
              type="url"
              placeholder="https://example.com/article"
              value={pinterestLink}
              onInput={(e) => setPinterestLink((e.target as HTMLInputElement).value)}
              disabled={submittingAction !== null}
            />
          </div>
        </div>
      ) : null}

      <div class="postinger-section">
        <span class="postinger-label">Schedule</span>
        <div class="postinger-schedule-presets">
          <button
            type="button"
            class={`postinger-preset-btn${scheduleMode === 'in_1_hour' ? ' is-active' : ''}`}
            onClick={() => setScheduleMode('in_1_hour')}
            disabled={submittingAction !== null}
          >
            In 1 hour
          </button>
          <button
            type="button"
            class={`postinger-preset-btn${scheduleMode === 'tomorrow_9am' ? ' is-active' : ''}`}
            onClick={() => setScheduleMode('tomorrow_9am')}
            disabled={submittingAction !== null}
          >
            Tomorrow 9:00 AM
          </button>
          <button
            type="button"
            class={`postinger-preset-btn${scheduleMode === 'custom' ? ' is-active' : ''}`}
            onClick={() => setScheduleMode('custom')}
            disabled={submittingAction !== null}
          >
            Custom
          </button>
        </div>

        {scheduleMode === 'custom' ? (
          <input
            type="datetime-local"
            class="postinger-input"
            value={customScheduleLocal}
            onInput={(e) => setCustomScheduleLocal((e.target as HTMLInputElement).value)}
            disabled={submittingAction !== null}
          />
        ) : null}
      </div>

      <div class="postinger-actions-row">
        <button
          type="button"
          class="postinger-btn postinger-btn-secondary"
          disabled={submittingAction !== null}
          onClick={() => void handleSubmit(false)}
        >
          {submittingAction === 'schedule' ? 'Scheduling...' : 'Schedule'}
        </button>
        <button
          type="button"
          class="postinger-btn postinger-btn-primary"
          disabled={submittingAction !== null}
          onClick={() => void handleSubmit(true)}
        >
          {submittingAction === 'publish' ? 'Publishing...' : 'Publish Now'}
        </button>
      </div>
    </div>
  );
}
