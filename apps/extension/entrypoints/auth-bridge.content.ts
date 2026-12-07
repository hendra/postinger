export default defineContentScript({
  matches: [
    'https://app.postinger.id/extension-auth*',
    'http://localhost/extension-auth*',
  ],
  runAt: 'document_start',
  main() {
    window.addEventListener('message', (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) {
        return;
      }

      const data = event.data as Record<string, unknown> | null;
      if (!data || data.type !== 'POSTINGER_EXTENSION_AUTH') {
        return;
      }

      void browser.runtime.sendMessage({
        type: 'COMPLETE_GOOGLE_AUTH',
        payload: data,
      });
    });
  },
});
