import { useCallback, useEffect, useState } from 'preact/hooks';
import type { ScheduledPostItem } from '../lib/api-client';
import { createUnauthenticatedExtensionState } from '../lib/background-actions';
import type {
  ExtensionMessage,
  ExtensionResponse,
  ExtensionState,
  PageContext,
} from '../lib/messages';
import { AuthView } from './AuthView';
import { ComposeView } from './ComposeView';
import { QueueView, type QueueSubTab } from './QueueView';

export interface ExtensionAppProps {
  initialContext: PageContext | null;
  mode: 'modal' | 'popup';
  onClose?: () => void;
}

type ActiveTab = 'compose' | 'queue';

async function sendExtensionMessage<T>(message: ExtensionMessage): Promise<T> {
  const response = (await browser.runtime.sendMessage(message)) as
    | ExtensionResponse<T>
    | undefined;

  if (!response) {
    throw new Error('No response from extension background worker.');
  }
  if (!response.ok) {
    throw new Error(response.error);
  }
  return response.data;
}

export function ExtensionApp({ initialContext, mode, onClose }: ExtensionAppProps) {
  const [state, setState] = useState<ExtensionState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('compose');
  const [queueSubTab, setQueueSubTab] = useState<QueueSubTab>('scheduled');
  const [editingPost, setEditingPost] = useState<ScheduledPostItem | null>(null);
  const [switchingWorkspace, setSwitchingWorkspace] = useState(false);

  const refreshState = useCallback(async () => {
    setLoadError(null);
    try {
      const next = await sendExtensionMessage<ExtensionState>({ type: 'GET_STATE' });
      setState(next);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load extension state.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshState();
  }, [refreshState]);

  // Refresh auth state when returning from the Google auth tab.
  useEffect(() => {
    if (state?.authenticated) return;
    const handleFocus = () => {
      void refreshState();
    };
    window.addEventListener('focus', handleFocus);
    return () => {
      window.removeEventListener('focus', handleFocus);
    };
  }, [state?.authenticated, refreshState]);

  // Close modal on Escape key (both inside Shadow DOM where isolateEvents stops bubbling, and on window when focus is outside).
  const handleEscapeKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === 'Escape' && onClose) {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    },
    [onClose]
  );

  useEffect(() => {
    if (!onClose) return;
    window.addEventListener('keydown', handleEscapeKeyDown);
    return () => {
      window.removeEventListener('keydown', handleEscapeKeyDown);
    };
  }, [onClose, handleEscapeKeyDown]);

  async function handleWorkspaceChange(workspaceId: string) {
    if (!workspaceId || switchingWorkspace) return;
    setSwitchingWorkspace(true);
    setLoadError(null);
    try {
      const next = await sendExtensionMessage<ExtensionState>({
        type: 'SWITCH_WORKSPACE',
        workspaceId,
      });
      setEditingPost(null);
      setState(next);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to switch workspace.');
    } finally {
      setSwitchingWorkspace(false);
    }
  }

  async function handleSignOut() {
    setLoadError(null);
    try {
      await sendExtensionMessage<{ signedOut: boolean }>({ type: 'SIGN_OUT' });
      setEditingPost(null);
      setState(createUnauthenticatedExtensionState());
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to sign out.');
    }
  }

  const wrapperClass =
    mode === 'modal' ? 'jadwaloka-modal-backdrop' : 'jadwaloka-popup-container';

  if (loading) {
    return (
      <div class={wrapperClass} onKeyDown={handleEscapeKeyDown}>
        <div class="jadwaloka-card">
          <div class="jadwaloka-header">
            <div class="jadwaloka-brand">
              <span class="jadwaloka-brand-dot" aria-hidden="true" />
              <span>Jadwaloka</span>
            </div>
            {onClose ? (
              <button
                type="button"
                class="jadwaloka-icon-btn"
                aria-label="Close"
                onClick={onClose}
              >
                ×
              </button>
            ) : null}
          </div>
          <div class="jadwaloka-empty">Loading...</div>
        </div>
      </div>
    );
  }

  if (!state) {
    return (
      <div class={wrapperClass} onKeyDown={handleEscapeKeyDown}>
        <div class="jadwaloka-card">
          <div class="jadwaloka-header">
            <div class="jadwaloka-brand">
              <span class="jadwaloka-brand-dot" aria-hidden="true" />
              <span>Jadwaloka</span>
            </div>
            {onClose ? (
              <button
                type="button"
                class="jadwaloka-icon-btn"
                aria-label="Close"
                onClick={onClose}
              >
                ×
              </button>
            ) : null}
          </div>
          <div class="jadwaloka-body">
            <div class="jadwaloka-alert jadwaloka-alert-error" role="alert">
              {loadError ?? 'Unable to connect to Jadwaloka.'}
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                class="jadwaloka-btn jadwaloka-btn-primary"
                onClick={() => {
                  setLoading(true);
                  void refreshState();
                }}
              >
                Retry
              </button>
              <button
                type="button"
                class="jadwaloka-btn jadwaloka-btn-secondary"
                onClick={() => void handleSignOut()}
              >
                Sign in again
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!state.authenticated) {
    return (
      <div class={wrapperClass} onKeyDown={handleEscapeKeyDown}>
        <AuthView
          sendMessage={sendExtensionMessage}
          onSignedIn={(next) => setState(next)}
          onRefreshState={refreshState}
          onClose={onClose}
        />
      </div>
    );
  }

  return (
    <div class={wrapperClass} onKeyDown={handleEscapeKeyDown}>
      <div class="jadwaloka-card">
        <div class="jadwaloka-header">
          <div class="jadwaloka-brand">
            <span class="jadwaloka-brand-dot" aria-hidden="true" />
            <span>Jadwaloka</span>
          </div>

          <div class="jadwaloka-header-controls">
            {state.workspaces.length > 0 ? (
              <select
                aria-label="Workspace"
                class="jadwaloka-workspace-select"
                value={state.activeWorkspaceId ?? ''}
                disabled={switchingWorkspace}
                onChange={(e) =>
                  void handleWorkspaceChange((e.target as HTMLSelectElement).value)
                }
              >
                {state.workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name}
                  </option>
                ))}
              </select>
            ) : null}

            <button
              type="button"
              class="jadwaloka-link-btn"
              onClick={() => void handleSignOut()}
              title={state.userEmail ? `Signed in as ${state.userEmail}` : 'Sign out'}
            >
              Sign out
            </button>

            {onClose ? (
              <button
                type="button"
                class="jadwaloka-icon-btn"
                aria-label="Close"
                onClick={onClose}
              >
                ×
              </button>
            ) : null}
          </div>
        </div>

        <div class="jadwaloka-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'compose'}
            class={`jadwaloka-tab${activeTab === 'compose' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('compose')}
          >
            Compose
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'queue'}
            class={`jadwaloka-tab${activeTab === 'queue' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('queue')}
          >
            {(() => {
              const totalQueue =
                state.scheduledPosts.length +
                state.draftPosts.length +
                state.pendingApprovalPosts.length;
              return `Queue${totalQueue > 0 ? ` (${totalQueue})` : ''}`;
            })()}
          </button>
        </div>

        {loadError ? (
          <div class="jadwaloka-body" style={{ paddingBottom: 0 }}>
            <div class="jadwaloka-alert jadwaloka-alert-error" role="alert">
              {loadError}
            </div>
          </div>
        ) : null}

        {activeTab === 'compose' ? (
          <ComposeView
            state={state}
            initialContext={initialContext}
            editingPost={editingPost}
            onEditPostChange={setEditingPost}
            sendMessage={sendExtensionMessage}
            onPostCreated={refreshState}
            onOpenQueue={(subTab) => {
              if (subTab) {
                setQueueSubTab(subTab);
              }
              setActiveTab('queue');
            }}
          />
        ) : (
          <QueueView
            state={state}
            activeSubTab={queueSubTab}
            onSubTabChange={setQueueSubTab}
            sendMessage={sendExtensionMessage}
            onQueueUpdated={refreshState}
            onEditPost={(post) => {
              setEditingPost(post);
              setActiveTab('compose');
            }}
          />
        )}
      </div>
    </div>
  );
}
