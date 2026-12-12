export interface ExtensionAuthPayload {
  type: 'JADWALOKA_EXTENSION_AUTH';
  state: string;
  accessToken: string;
  refreshToken: string;
}

const EXT_STATE_REGEX = /^[a-zA-Z0-9_-]{8,128}$/;

export function parseExtensionAuthState(search: string): string | null {
  const raw = new URLSearchParams(search).get('ext_state');
  if (!raw || !EXT_STATE_REGEX.test(raw)) {
    return null;
  }
  return raw;
}

export function buildExtensionAuthPayload(params: {
  state: string;
  accessToken: string;
  refreshToken: string;
}): ExtensionAuthPayload {
  return {
    type: 'JADWALOKA_EXTENSION_AUTH',
    state: params.state,
    accessToken: params.accessToken,
    refreshToken: params.refreshToken,
  };
}
