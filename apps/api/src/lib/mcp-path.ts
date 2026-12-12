export type McpPathClass = 'exact' | 'subpath' | 'ambiguous' | 'none';

// Linear-time (single-pass) percent-encoding analysis for security classification.
// No fixed decode-depth limit and no repeated whole-string decode/collapse loops.
// Decoded/collapsed representations are used ONLY for classification, NEVER routing.
const MAX_PATHNAME_LENGTH = 4096;

function isHex(ch: number): boolean {
  return (ch >= 48 && ch <= 57) || (ch >= 65 && ch <= 70) || (ch >= 97 && ch <= 102);
}

function hexVal(ch: number): number {
  if (ch >= 48 && ch <= 57) return ch - 48;
  if (ch >= 65 && ch <= 70) return ch - 55;
  return ch - 87;
}

function parseHexPair(input: string, i: number): number | null {
  if (i + 1 >= input.length) return null;
  const a = input.charCodeAt(i);
  const b = input.charCodeAt(i + 1);
  if (!isHex(a) || !isHex(b)) return null;
  return (hexVal(a) << 4) | hexVal(b);
}

function decodePercentTokenOnce(input: string, i: number): { decoded: string; next: number; malformed: boolean } {
  // input[i] === '%'
  const pair = parseHexPair(input, i + 1);
  if (pair === null) {
    return { decoded: '%', next: i + 1, malformed: true };
  }
  if (pair === 0) {
    return { decoded: '%00', next: i + 3, malformed: true };
  }
  try {
    const decoded = decodeURIComponent(input.slice(i, i + 3));
    if (decoded === '\0') return { decoded: '%00', next: i + 3, malformed: true };
    return { decoded, next: i + 3, malformed: false };
  } catch {
    return { decoded: input.slice(i, i + 3), next: i + 3, malformed: true };
  }
}

function decodeOnce(input: string): { decoded: string; malformed: boolean; hasPercent: boolean } {
  // Single linear pass.
  let malformed = false;
  let hasPercent = false;
  let out = '';
  for (let i = 0; i < input.length;) {
    if (input[i] !== '%') {
      out += input[i];
      i++;
      continue;
    }
    hasPercent = true;
    const tok = decodePercentTokenOnce(input, i);
    malformed = malformed || tok.malformed;
    out += tok.decoded;
    i = tok.next;
  }
  return { decoded: out, malformed, hasPercent };
}

function hasMalformedPercentEncoding(input: string): boolean {
  // Linear scan: % must be followed by two hex chars, and %00 is malformed.
  for (let i = 0; i < input.length; i++) {
    if (input[i] !== '%') continue;
    const pair = parseHexPair(input, i + 1);
    if (pair === null) return true;
    if (pair === 0) return true;
    i += 2;
  }
  return false;
}

function collapseNestedPercent25Linear(input: string): { collapsed: string; wasNested: boolean } {
  // Single linear pass. Collapses nested %25 chains by consuming raw hex pairs after %25.
  // Example: %25256d -> %6d (keeps final payload byte encoded), %252f -> %2f.
  // No repeated whole-string rescans.
  let out = '';
  let wasNested = false;

  for (let i = 0; i < input.length;) {
    const ch = input[i];
    if (ch !== '%') {
      out += ch;
      i++;
      continue;
    }

    const firstPair = parseHexPair(input, i + 1);
    if (firstPair === null) {
      out += ch;
      i++;
      continue;
    }

    if (firstPair === 0x25) {
      // Greedily consume nested %25 chain: %25 + raw-hex-pair + raw-hex-pair ...
      let j = i + 3;
      let lastPair = 0x25;
      let sawNested = false;
      while (j + 1 < input.length) {
        const nextPair = parseHexPair(input, j);
        if (nextPair === null) break;
        sawNested = true;
        lastPair = nextPair;
        j += 2;
        if (nextPair !== 0x25) break;
      }
      if (sawNested) {
        wasNested = true;
        const hex = lastPair.toString(16).padStart(2, '0');
        out += `%${hex}`;
        i = j;
        continue;
      }
      // Literal %25 (not a nested chain).
      out += '%25';
      i = i + 3;
      continue;
    }

    out += input.slice(i, i + 3);
    i += 3;
  }

  return { collapsed: out, wasNested };
}

function fullyDecodeLinear(input: string): {
  oneLevelDecoded: string;
  fullyDecoded: string;
  fullyCollapsed: string;
  malformed: boolean;
  remainingPercent: boolean;
} {
  // Linear: one pass for one-level decode, one pass for %25 collapse, one pass to decode collapsed.
  // For mixed residual encodings after collapse decode, at most 2 extra linear passes.
  const one = decodeOnce(input);
  const collapsed = collapseNestedPercent25Linear(input);
  const final = decodeOnce(collapsed.collapsed);

  let malformed = one.malformed || final.malformed || hasMalformedPercentEncoding(input);
  let fullyDecoded = final.decoded;

  let remainingPercent = /%/.test(fullyDecoded);
  if (remainingPercent) {
    const second = decodeOnce(fullyDecoded);
    malformed = malformed || second.malformed;
    if (second.decoded !== fullyDecoded) {
      fullyDecoded = second.decoded;
      remainingPercent = /%/.test(fullyDecoded);
      if (remainingPercent) {
        const third = decodeOnce(fullyDecoded);
        malformed = malformed || third.malformed;
        if (third.decoded !== fullyDecoded) fullyDecoded = third.decoded;
      }
    }
  }

  remainingPercent = /%/.test(fullyDecoded) && decodeOnce(fullyDecoded).decoded !== fullyDecoded;
  return {
    oneLevelDecoded: one.decoded,
    fullyDecoded,
    fullyCollapsed: collapsed.collapsed,
    malformed,
    remainingPercent,
  };
}

function normalizePath(path: string): string {
  const withSlashes = path.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  const segments = withSlashes.split('/');
  const out: string[] = [];
  for (const seg of segments) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length > 0) out.pop();
      continue;
    }
    out.push(seg);
  }
  return `/${out.join('/')}`;
}

function targetsMcpPath(normalized: string): boolean {
  return normalized === '/v1/mcp' || normalized.startsWith('/v1/mcp/');
}

function hasMcpLikeStructure(normalizedLower: string): boolean {
  return targetsMcpPath(normalizedLower) || normalizedLower === '/mcp' || normalizedLower.startsWith('/mcp/');
}

function containsMcpTokenHint(lower: string): boolean {
  // Literal or single-encoded MCP token hints. Used only as a plausibility signal.
  if (lower.includes('mcp')) return true;
  // encoded 'm'/'M' followed by c/p-ish
  if (/(?:%6d|%4d)(?:%63|%43|c)(?:%70|%50|p)/i.test(lower)) return true;
  // split encoding
  if ((lower.includes('%6d') || lower.includes('%4d')) && (lower.includes('cp') || lower.includes('%63%70') || lower.includes('%43%50'))) return true;
  if (lower.includes('m') && (lower.includes('%63%70') || lower.includes('%43%50'))) return true;
  return false;
}

function startsWithMcpSegmentPrefix(normalizedLower: string): boolean {
  // Matches /v1/mcp as a path segment prefix (exact or followed by / or end).
  // Also catches /mcp root forms and malformed residue attached to mcp segment.
  return (
    normalizedLower === '/v1/mcp' ||
    normalizedLower.startsWith('/v1/mcp/') ||
    normalizedLower === '/mcp' ||
    normalizedLower.startsWith('/mcp/') ||
    normalizedLower.startsWith('/v1/mcp%') ||
    normalizedLower.startsWith('/v1/mcp\\')
  );
}

function isMcpPlausible(rawPathname: string, candidates: string[]): boolean {
  // Any candidate (raw/one-level/fully decoded/collapsed) normalizes to MCP-like target.
  for (const candidate of candidates) {
    const normalizedLower = normalizePath(candidate).toLowerCase();
    if (hasMcpLikeStructure(normalizedLower)) return true;
    if (startsWithMcpSegmentPrefix(normalizedLower)) return true;
  }

  const lower = rawPathname.toLowerCase();
  const rawNormalizedLower = normalizePath(lower);

  if (hasMcpLikeStructure(rawNormalizedLower)) return true;
  if (startsWithMcpSegmentPrefix(rawNormalizedLower)) return true;

  const hasEncodingSignals = /%|\\|\/\/|\/\.(?:\/|$)|\/\.\.(?:\/|$)/.test(lower);
  if (!hasEncodingSignals) return false;

  // Collapse nested %25 layers to reveal intended encoded bytes (linear, arbitrary nesting).
  const collapsed = collapseNestedPercent25Linear(lower);
  const collapsedDecoded = decodeOnce(collapsed.collapsed).decoded.toLowerCase();
  const collapsedNormalized = normalizePath(collapsedDecoded).toLowerCase();
  const collapsedRawNormalized = normalizePath(collapsed.collapsed).toLowerCase();

  if (hasMcpLikeStructure(collapsedNormalized) || startsWithMcpSegmentPrefix(collapsedNormalized)) return true;
  if (hasMcpLikeStructure(collapsedRawNormalized) || startsWithMcpSegmentPrefix(collapsedRawNormalized)) return true;

  // Require MCP token hint in MCP-segment position, not just anywhere in /v1/*.
  const hasMcpHint = containsMcpTokenHint(lower) || containsMcpTokenHint(collapsed.collapsed) || containsMcpTokenHint(collapsedDecoded);
  if (!hasMcpHint) {
    // Encoded slash between /v1 and mcp where mcp is literal but separator encoded.
    const slashToMcp = /(?:^|\/)v1(?:%2f|%252f|%5c|\\|\/\/)\s*mcp/i.test(lower) || /(?:^|\/)v1(?:%2f|%5c|\\|\/\/)\s*mcp/i.test(collapsed.collapsed);
    if (slashToMcp) return true;
    return false;
  }

  // MCP hint present: plausible only if in MCP-segment position under /v1 or /mcp root.
  if (lower.startsWith('/v1/') || lower.startsWith('/v1%') || lower.startsWith('/v1\\') || lower.startsWith('//v1')) {
    const afterV1 = lower.replace(/^\/\/?v1(?:\/|%2f|%5c|\\)+/i, '');
    const afterV1Collapsed = collapsed.collapsed.replace(/^\/\/?v1(?:\/|%2f|%5c|\\)+/i, '');
    const mcpSegmentLike = /^(?:mcp|%6d%63%70|%4d%43%50)(?:\/|%|\\|$)/i;
    if (mcpSegmentLike.test(afterV1) || mcpSegmentLike.test(afterV1Collapsed)) return true;
    const afterV1CollapsedDecoded = decodeOnce(afterV1Collapsed).decoded.toLowerCase();
    if (mcpSegmentLike.test(afterV1CollapsedDecoded) || afterV1CollapsedDecoded.startsWith('mcp/') || afterV1CollapsedDecoded === 'mcp') return true;
  }

  // /mcp root with encoding
  if (lower.startsWith('/%6d') || lower.startsWith('/%4d') || lower.startsWith('/mcp%') || lower.startsWith('/mcp\\')) return true;

  return false;
}

function hasPathNormalizationSignals(pathname: string): boolean {
  return /%|\\|\/\/|\/\.(?:\/|$)|\/\.\.(?:\/|$)/.test(pathname);
}

export function classifyMcpPath(routerPath: string, requestUrl: string): McpPathClass {
  let pathname = '/';
  try {
    pathname = new URL(requestUrl).pathname;
  } catch {
    // malformed URL: fail closed only when it could plausibly target MCP
    const collapsed = collapseNestedPercent25Linear(requestUrl.toLowerCase());
    const maybePlausible = /mcp|%6d|%4d|\/v1/i.test(requestUrl) || containsMcpTokenHint(collapsed.collapsed);
    return maybePlausible ? 'ambiguous' : 'none';
  }

  // Router path is routing-only context from Hono. It may be normalized/decoded.
  // Accept exact/subpath only when the URL pathname is the canonical literal MCP path.
  // Noncanonical encoded/normalized aliases (e.g. /v1/m%63p, /v1/%6dcp) fall through to
  // ambiguous classification. This uses the best available URL pathname representation;
  // it does not assume WHATWG URL preserves original request-target bytes.
  if (routerPath === '/v1/mcp') {
    if (pathname === '/v1/mcp') return 'exact';
    // fall through: noncanonical MCP-targeting alias
  } else if (routerPath.startsWith('/v1/mcp/')) {
    if (pathname.startsWith('/v1/mcp/') && !hasPathNormalizationSignals(pathname)) return 'subpath';
    // fall through: noncanonical MCP-targeting alias/subpath
  }

  // Fast path: no encoding/normalization signals. Hono routerPath already handled exact/subpath.
  // Plain case-only variants (e.g. /v1/MCP) have no encoding signals and are treated as none,
  // matching existing behavior (Hono won't route them; global CORS applies, no MCP auth).
  const hasEncodingSignals = /%|\\|\/\/|\/\.(?:\/|$)|\/\.\.(?:\/|$)/.test(pathname);
  const rawNormalized = normalizePath(pathname);
  const rawNormalizedLower = rawNormalized.toLowerCase();
  if (!hasEncodingSignals) {
    return 'none';
  }

  // Absurdly long encoded path: avoid expensive work; fail closed only when MCP-plausible.
  if (pathname.length > MAX_PATHNAME_LENGTH) {
    const collapsed = collapseNestedPercent25Linear(pathname.toLowerCase());
    const cheapCandidates = [pathname, collapsed.collapsed, decodeOnce(collapsed.collapsed).decoded];
    const maybePlausible = isMcpPlausible(pathname, cheapCandidates);
    return maybePlausible ? 'ambiguous' : 'none';
  }

  // Linear-time decode/collapse analysis for classification only (never routing).
  // No repeated whole-string decode loops; arbitrary nesting handled by one-pass %25-chain collapse.
  const decoded = fullyDecodeLinear(pathname);
  const candidates = [pathname, decoded.oneLevelDecoded, decoded.fullyDecoded, decoded.fullyCollapsed];

  const plausible = isMcpPlausible(pathname, candidates);

  // If any candidate normalizes to an MCP target, treat as ambiguous.
  for (const candidate of candidates) {
    const normalized = normalizePath(candidate).toLowerCase();
    if (targetsMcpPath(normalized)) {
      return 'ambiguous';
    }
    // Encoded traversal resolving to /mcp root from an MCP-plausible source is ambiguous.
    if (plausible && (normalized === '/mcp' || normalized.startsWith('/mcp/'))) {
      return 'ambiguous';
    }
  }

  // Also inspect collapsed-%25 + one decode form (structural view) for arbitrary nesting.
  const collapsed = collapseNestedPercent25Linear(pathname.toLowerCase());
  const collapsedOnce = decodeOnce(collapsed.collapsed).decoded;
  for (const candidate of [collapsed.collapsed, collapsedOnce]) {
    const normalized = normalizePath(candidate).toLowerCase();
    if (targetsMcpPath(normalized)) return 'ambiguous';
    if (plausible && (normalized === '/mcp' || normalized.startsWith('/mcp/'))) return 'ambiguous';
  }

  if (!plausible) return 'none';

  // Fail closed for MCP-plausible paths that remain ambiguous/malformed/undecidable.
  if (decoded.malformed) return 'ambiguous';
  if (decoded.remainingPercent) return 'ambiguous';

  // MCP-plausible but encoding signals present: reject when raw normalized still targets MCP shape.
  if (hasMcpLikeStructure(rawNormalizedLower)) return 'ambiguous';

  // Encoded separators/backslashes/null near MCP-like tokens are never safe to pass through.
  const lower = pathname.toLowerCase();
  if ((lower.includes('%2f') || lower.includes('%5c') || lower.includes('%00') || lower.includes('\\'))
    && (containsMcpTokenHint(lower) || containsMcpTokenHint(collapsed.collapsed) || plausible)) {
    return 'ambiguous';
  }

  // Any remaining MCP-plausible encoded/normalized form is ambiguous (fail closed).
  return 'ambiguous';
}

export type McpOriginDecision =
  | { ok: true; origin: string | null }
  | { ok: false; status: 403; error: string };

const ALLOWED_MCP_ORIGINS = new Set([
  'https://jadwaloka.id',
  'https://www.jadwaloka.id',
  'https://app.jadwaloka.id',
  'https://admin.jadwaloka.id',
]);

function normalizeConfiguredOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.origin !== value && value !== url.origin + '/') {
      // Allow configured values that are exact origins or origin + trailing slash only.
      // We'll accept exact origin serialization.
    }
    return url.origin;
  } catch {
    return null;
  }
}

export function validateMcpOrigin(originHeader: string | undefined, env: {
  FRONTEND_SITE_URL?: string;
  FRONTEND_APP_URL?: string;
  FRONTEND_ADMIN_URL?: string;
  API_PUBLIC_URL?: string;
}): McpOriginDecision {
  if (!originHeader) return { ok: true, origin: null };

  let url: URL;
  try {
    url = new URL(originHeader);
  } catch {
    return { ok: false, status: 403, error: 'Forbidden: untrusted Origin' };
  }

  // Must be exact origin serialization (no path/query/fragment/userinfo/trailing slash differences)
  if (url.origin !== originHeader) {
    return { ok: false, status: 403, error: 'Forbidden: untrusted Origin' };
  }

  const isLoopbackHttp = url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]');
  const isHttps = url.protocol === 'https:';
  if (!isHttps && !isLoopbackHttp) {
    return { ok: false, status: 403, error: 'Forbidden: untrusted Origin' };
  }

  if (isLoopbackHttp) {
    return { ok: true, origin: url.origin };
  }

  const allowed = new Set(ALLOWED_MCP_ORIGINS);
  for (const value of [env.FRONTEND_SITE_URL, env.FRONTEND_APP_URL, env.FRONTEND_ADMIN_URL, env.API_PUBLIC_URL]) {
    const normalized = normalizeConfiguredOrigin(value);
    if (normalized) allowed.add(normalized);
  }

  if (allowed.has(url.origin)) return { ok: true, origin: url.origin };
  return { ok: false, status: 403, error: 'Forbidden: untrusted Origin' };
}
