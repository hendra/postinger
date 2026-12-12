import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { ExtensionApp } from '../../src/components/ExtensionApp';
import type { PageContext } from '../../src/lib/messages';
import '../../src/styles/extension.css';

function PopupRoot() {
  const [context, setContext] = useState<PageContext | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void browser.tabs
      .query({ active: true, currentWindow: true })
      .then(([tab]) => {
        if (cancelled) return;
        const url =
          tab?.url && (tab.url.startsWith('http://') || tab.url.startsWith('https://'))
            ? tab.url
            : '';
        setContext({
          title: url ? (tab?.title ?? '') : '',
          url,
          images: [],
          source: 'popup',
        });
      })
      .catch(() => {
        if (cancelled) return;
        setContext({
          title: '',
          url: '',
          images: [],
          source: 'popup',
        });
      })
      .finally(() => {
        if (!cancelled) setReady(true);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  if (!ready) {
    return null;
  }

  return (
    <div class="jadwaloka-popup-root">
      <ExtensionApp
        initialContext={context}
        mode="popup"
        onClose={() => window.close()}
      />
    </div>
  );
}

const root = document.getElementById('app');
if (root) {
  render(<PopupRoot />, root);
}
