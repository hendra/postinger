import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { ApiError, createApiClient } from '../src/lib/api-client';
import {
  buildExtensionAuthUrl,
  generateExtState,
  isRestrictedUrl,
  verifyAuthHandoff,
} from '../src/lib/injection';
import type {
  CaptureSource,
  ExtensionMessage,
  ExtensionResponse,
  ExtensionState,
  PageContext,
} from '../src/lib/messages';
import {
  createExtensionStorageAdapter,
  getActiveWorkspaceId,
  setActiveWorkspaceId,
} from '../src/lib/storage';

const MENU_SHARE_PAGE = 'share-page';
const MENU_SHARE_QUOTE = 'share-quote';
const MENU_SHARE_IMAGE = 'share-image';
const PENDING_AUTH_STATE_KEY = 'postinger.pendingAuthState';

const SUPABASE_URL = import.meta.env.WXT_PUBLIC_SUPABASE_URL ?? '';
const SUPABASE_ANON_KEY = import.meta.env.WXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
const API_URL = import.meta.env.WXT_PUBLIC_API_URL ?? 'https://api.postinger.id';
const APP_URL = import.meta.env.WXT_PUBLIC_APP_URL ?? 'https://app.postinger.id';

let supabaseClient: SupabaseClient | null = null;
let inMemoryAuthState: string | null = null;

function getSupabaseClient(): SupabaseClient {
  if (supabaseClient) {
    return supabaseClient;
  }

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error('Supabase configuration is missing (WXT_PUBLIC_SUPABASE_URL / WXT_PUBLIC_SUPABASE_ANON_KEY).');
  }

  supabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      storage: createExtensionStorageAdapter(),
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });

  return supabaseClient;
}

const apiClient = createApiClient({
  baseUrl: API_URL,
  getAccessToken: async () => {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.auth.getSession();
    if (error || !data.session) {
      return null;
    }
    return data.session.access_token;
  },
  getWorkspaceId: () => getActiveWorkspaceId(),
});

async function savePendingAuthState(state: string | null): Promise<void> {
  inMemoryAuthState = state;
  const sessionStorage = browser.storage?.session;
  if (!sessionStorage) {
    return;
  }
  if (!state) {
    await sessionStorage.remove(PENDING_AUTH_STATE_KEY);
    return;
  }
  await sessionStorage.set({ [PENDING_AUTH_STATE_KEY]: state });
}

async function readPendingAuthState(): Promise<string | null> {
  const sessionStorage = browser.storage?.session;
  if (sessionStorage) {
    const result = await sessionStorage.get(PENDING_AUTH_STATE_KEY);
    const value = result[PENDING_AUTH_STATE_KEY];
    if (typeof value === 'string' && value.length > 0) {
      return value;
    }
  }
  return inMemoryAuthState;
}

async function registerContextMenus(): Promise<void> {
  try {
    await browser.contextMenus.removeAll();
  } catch {
    // Ignore if no menus exist yet.
  }

  browser.contextMenus.create({
    id: MENU_SHARE_PAGE,
    title: 'Share page with Postinger',
    contexts: ['page'],
  });
  browser.contextMenus.create({
    id: MENU_SHARE_QUOTE,
    title: 'Share quote with Postinger',
    contexts: ['selection'],
  });
  browser.contextMenus.create({
    id: MENU_SHARE_IMAGE,
    title: 'Share image with Postinger',
    contexts: ['image'],
  });
}

async function openPopupFallback(tabId?: number): Promise<void> {
  const setPopupDetails =
    tabId !== undefined ? { tabId, popup: 'popup.html' } : { popup: 'popup.html' };
  const resetPopupDetails = tabId !== undefined ? { tabId, popup: '' } : { popup: '' };

  try {
    await browser.action.setPopup(setPopupDetails);
    await browser.action.openPopup();
    return;
  } catch {
    // Fallback to a dedicated popup window when action.openPopup() is unavailable.
  } finally {
    await browser.action.setPopup(resetPopupDetails).catch(() => {});
  }

  await browser.windows.create({
    url: browser.runtime.getURL('/popup.html'),
    type: 'popup',
    width: 440,
    height: 640,
  });
}

interface TriggerContext {
  source: CaptureSource;
  selectionText?: string;
  initialImageUrl?: string;
}

async function openComposerForTab(
  tab: { id?: number; url?: string; title?: string },
  trigger: TriggerContext
): Promise<void> {
  if (tab.id === undefined || isRestrictedUrl(tab.url)) {
    await openPopupFallback(tab.id);
    return;
  }

  try {
    await browser.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['/modal.js'],
    });

    const context: PageContext = {
      title: tab.title ?? '',
      url: tab.url ?? '',
      selectionText: trigger.selectionText,
      initialImageUrl: trigger.initialImageUrl,
      images: [],
      source: trigger.source,
    };

    const message: ExtensionMessage = {
      type: 'OPEN_MODAL_WITH_CONTEXT',
      context,
    };

    await browser.tabs.sendMessage(tab.id, message);
  } catch {
    await openPopupFallback(tab.id);
  }
}

function unauthenticatedState(): ExtensionState {
  return {
    authenticated: false,
    userEmail: null,
    workspaces: [],
    activeWorkspaceId: null,
    accounts: [],
    scheduledPosts: [],
  };
}

async function buildExtensionState(): Promise<ExtensionState> {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return unauthenticatedState();
  }

  const supabase = getSupabaseClient();
  const { data, error } = await supabase.auth.getSession();
  const session = data.session;

  if (error || !session) {
    return unauthenticatedState();
  }

  try {
    const workspaces = await apiClient.listWorkspaces();
    const storedWorkspaceId = await getActiveWorkspaceId();
    const validStored = workspaces.some((ws) => ws.id === storedWorkspaceId);
    const activeWorkspaceId = validStored
      ? storedWorkspaceId
      : (workspaces.find((ws) => ws.isPersonal)?.id ?? workspaces[0]?.id ?? null);

    if (activeWorkspaceId !== storedWorkspaceId) {
      await setActiveWorkspaceId(activeWorkspaceId);
    }

    if (!activeWorkspaceId) {
      return {
        authenticated: true,
        userEmail: session.user.email ?? null,
        workspaces,
        activeWorkspaceId: null,
        accounts: [],
        scheduledPosts: [],
      };
    }

    const [accounts, scheduledPage] = await Promise.all([
      apiClient.listAccounts(),
      apiClient.listScheduledPosts(),
    ]);

    return {
      authenticated: true,
      userEmail: session.user.email ?? null,
      workspaces,
      activeWorkspaceId,
      accounts,
      scheduledPosts: scheduledPage.items,
    };
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      await supabase.auth.signOut().catch(() => {});
      await setActiveWorkspaceId(null).catch(() => {});
      return unauthenticatedState();
    }
    throw err;
  }
}

type BackgroundIncomingMessage =
  | ExtensionMessage
  | { type: 'COMPLETE_GOOGLE_AUTH'; payload: unknown };

async function handleRuntimeMessage(
  message: BackgroundIncomingMessage,
  sender: { tab?: { id?: number } }
): Promise<ExtensionResponse> {
  try {
    switch (message.type) {
      case 'GET_STATE': {
        const state = await buildExtensionState();
        return { ok: true, data: state };
      }

      case 'SIGN_IN_EMAIL': {
        const supabase = getSupabaseClient();
        const { error } = await supabase.auth.signInWithPassword({
          email: message.email,
          password: message.password,
        });
        if (error) {
          return { ok: false, error: error.message };
        }
        const state = await buildExtensionState();
        return { ok: true, data: state };
      }

      case 'START_GOOGLE_AUTH': {
        const state = generateExtState();
        await savePendingAuthState(state);
        await browser.tabs.create({
          url: buildExtensionAuthUrl(APP_URL, state),
        });
        return { ok: true, data: { started: true } };
      }

      case 'COMPLETE_GOOGLE_AUTH': {
        const expectedState = await readPendingAuthState();
        if (!verifyAuthHandoff(expectedState, message.payload)) {
          return { ok: false, error: 'Invalid or expired auth state.' };
        }

        await savePendingAuthState(null);
        const supabase = getSupabaseClient();
        const { error } = await supabase.auth.setSession({
          access_token: message.payload.accessToken,
          refresh_token: message.payload.refreshToken,
        });
        if (error) {
          return { ok: false, error: error.message };
        }

        if (sender.tab?.id !== undefined) {
          void browser.tabs.remove(sender.tab.id).catch(() => {});
        }
        return { ok: true, data: { authenticated: true } };
      }

      case 'SIGN_OUT': {
        const supabase = getSupabaseClient();
        await supabase.auth.signOut();
        await setActiveWorkspaceId(null);
        return { ok: true, data: { signedOut: true } };
      }

      case 'SWITCH_WORKSPACE': {
        await setActiveWorkspaceId(message.workspaceId);
        const state = await buildExtensionState();
        return { ok: true, data: state };
      }

      case 'GET_PINTEREST_BOARDS': {
        const boards = await apiClient.listPinterestBoards(message.accountId);
        return { ok: true, data: boards };
      }

      case 'IMPORT_MEDIA_URL': {
        const asset = await apiClient.importMediaFromUrl(message.url);
        return { ok: true, data: asset };
      }

      case 'SUBMIT_POST': {
        const result = await apiClient.createPost(message.input);
        return { ok: true, data: result };
      }

      case 'RESCHEDULE_POST': {
        const post = await apiClient.reschedulePost(message.postId, message.scheduledAt);
        return { ok: true, data: post };
      }

      case 'CANCEL_POST': {
        await apiClient.cancelPost(message.postId);
        return { ok: true, data: { cancelled: true } };
      }

      default:
        return { ok: false, error: 'Unsupported extension message.' };
    }
  } catch (err) {
    if (err instanceof ApiError) {
      return { ok: false, error: err.message, status: err.status };
    }
    const messageText = err instanceof Error ? err.message : 'Unexpected extension error.';
    return { ok: false, error: messageText };
  }
}

export default defineBackground(() => {
  browser.runtime.onInstalled.addListener(() => {
    void registerContextMenus();
  });

  browser.action.onClicked.addListener((tab) => {
    void openComposerForTab(tab, { source: 'toolbar' });
  });

  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (!tab) {
      void openPopupFallback();
      return;
    }

    if (info.menuItemId === MENU_SHARE_PAGE) {
      void openComposerForTab(tab, { source: 'context_page' });
    } else if (info.menuItemId === MENU_SHARE_QUOTE) {
      void openComposerForTab(tab, {
        source: 'context_quote',
        selectionText: info.selectionText,
      });
    } else if (info.menuItemId === MENU_SHARE_IMAGE) {
      void openComposerForTab(tab, {
        source: 'context_image',
        initialImageUrl: info.srcUrl,
      });
    }
  });

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message !== 'object' || !('type' in message)) {
      return false;
    }

    void handleRuntimeMessage(message as BackgroundIncomingMessage, sender).then(sendResponse);
    return true;
  });
});
