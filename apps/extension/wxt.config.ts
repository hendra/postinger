import { defineConfig } from 'wxt';
import preact from '@preact/preset-vite';

export default defineConfig({
  vite: () => ({
    plugins: [preact()],
  }),
  manifest: {
    name: 'Postinger',
    description: 'Quick-share articles, curate images, and manage your Postinger social queue.',
    permissions: ['activeTab', 'contextMenus', 'storage', 'scripting'],
    host_permissions: [
      'https://api.postinger.id/*',
      'https://app.postinger.id/*',
      'http://localhost/*',
    ],
    action: {
      default_title: 'Postinger',
    },
    commands: {
      'toggle-composer': {
        suggested_key: {
          default: 'Alt+Shift+P',
        },
        description: 'Open Postinger composer',
      },
    },
    browser_specific_settings: {
      gecko: {
        id: 'extension@postinger.id',
        strict_min_version: '121.0',
      },
    },
  },
  hooks: {
    'build:manifestGenerated': (_wxt, manifest) => {
      if (manifest.action) {
        delete manifest.action.default_popup;
      }
    },
  },
});
