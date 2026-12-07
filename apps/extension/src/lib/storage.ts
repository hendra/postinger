import type { SupportedStorage } from '@supabase/supabase-js';

const ACTIVE_WORKSPACE_KEY = 'postinger.activeWorkspaceId';

export interface ExtensionStorageArea {
  get(keys?: string | string[] | Record<string, unknown> | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

function resolveDefaultStorageArea(): ExtensionStorageArea {
  const g = globalThis as unknown as {
    browser?: { storage?: { local?: ExtensionStorageArea } };
    chrome?: { storage?: { local?: ExtensionStorageArea } };
  };
  const area = g.browser?.storage?.local ?? g.chrome?.storage?.local;
  if (!area) {
    throw new Error('Extension storage.local is unavailable in this environment.');
  }
  return area;
}

export function createExtensionStorageAdapter(
  storageArea: ExtensionStorageArea = resolveDefaultStorageArea()
): SupportedStorage {
  return {
    async getItem(key: string): Promise<string | null> {
      const result = await storageArea.get(key);
      const value = result[key];
      return typeof value === 'string' ? value : null;
    },
    async setItem(key: string, value: string): Promise<void> {
      await storageArea.set({ [key]: value });
    },
    async removeItem(key: string): Promise<void> {
      await storageArea.remove(key);
    },
  };
}

export async function getActiveWorkspaceId(
  storageArea: ExtensionStorageArea = resolveDefaultStorageArea()
): Promise<string | null> {
  const result = await storageArea.get(ACTIVE_WORKSPACE_KEY);
  const value = result[ACTIVE_WORKSPACE_KEY];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export async function setActiveWorkspaceId(
  workspaceId: string | null,
  storageArea: ExtensionStorageArea = resolveDefaultStorageArea()
): Promise<void> {
  if (!workspaceId) {
    await storageArea.remove(ACTIVE_WORKSPACE_KEY);
    return;
  }
  await storageArea.set({ [ACTIVE_WORKSPACE_KEY]: workspaceId });
}
