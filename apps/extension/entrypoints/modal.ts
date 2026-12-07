import { h, render } from 'preact';
import { ContentScriptContext } from 'wxt/utils/content-script-context';
import {
  createShadowRootUi,
  type ShadowRootContentScriptUi,
} from 'wxt/utils/content-script-ui/shadow-root';
import { ExtensionApp } from '../src/components/ExtensionApp';
import type { ExtensionMessage, PageContext } from '../src/lib/messages';
import { extractPageContext } from '../src/lib/page-capture';
import extensionCss from '../src/styles/extension.css?inline';

const MODAL_GUARD_KEY = Symbol.for('postinger.extension.modal.initialized');
const MODAL_HOST_TAG = 'postinger-modal';

export default defineUnlistedScript(() => {
  const globalRecord = globalThis as Record<symbol, unknown>;
  if (globalRecord[MODAL_GUARD_KEY]) {
    return;
  }
  globalRecord[MODAL_GUARD_KEY] = true;

  let activeUi: ShadowRootContentScriptUi<HTMLElement> | null = null;
  let activeCtx: ContentScriptContext | null = null;

  function closeModal() {
    if (activeUi) {
      activeUi.remove();
      activeUi = null;
    }
    if (activeCtx) {
      activeCtx.notifyInvalidated();
      activeCtx = null;
    }
    document.querySelectorAll(MODAL_HOST_TAG).forEach((el) => el.remove());
  }

  async function openModal(incoming: PageContext) {
    const isAlreadyOpen = Boolean(activeUi || document.querySelector(MODAL_HOST_TAG));
    if (
      isAlreadyOpen &&
      (incoming.source === 'toolbar' || incoming.source === 'shortcut')
    ) {
      closeModal();
      return;
    }

    closeModal();

    const captured = extractPageContext(document, location.href, incoming.selectionText);
    const mergedContext: PageContext = {
      title: incoming.title || captured.title,
      url: incoming.url || captured.url,
      description: incoming.description,
      selectionText: incoming.selectionText ?? (captured.selectedText || undefined),
      ogImage: incoming.ogImage ?? captured.ogImage ?? undefined,
      images: captured.candidateImages,
      initialImageUrl:
        incoming.initialImageUrl ??
        captured.ogImage ??
        captured.candidateImages[0] ??
        undefined,
      source: incoming.source,
    };

    const ctx = new ContentScriptContext('modal');
    activeCtx = ctx;

    const ui = await createShadowRootUi(ctx, {
      name: MODAL_HOST_TAG,
      position: 'inline',
      css: extensionCss,
      isolateEvents: true,
      onMount(uiContainer) {
        render(
          h(ExtensionApp, {
            initialContext: mergedContext,
            mode: 'modal',
            onClose: closeModal,
          }),
          uiContainer
        );
        return uiContainer;
      },
      onRemove(uiContainer) {
        if (uiContainer) {
          render(null, uiContainer);
        }
      },
    });

    activeUi = ui;
    ui.mount();
  }

  browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (
      !message ||
      typeof message !== 'object' ||
      (message as ExtensionMessage).type !== 'OPEN_MODAL_WITH_CONTEXT'
    ) {
      return false;
    }

    const msg = message as Extract<ExtensionMessage, { type: 'OPEN_MODAL_WITH_CONTEXT' }>;
    void openModal(msg.context)
      .then(() => sendResponse({ ok: true, data: { opened: true } }))
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to open modal.',
        })
      );
    return true;
  });
});
