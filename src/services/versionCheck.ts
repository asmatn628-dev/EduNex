export interface AppVersionMeta {
  deploymentId: string;
  deployedAt: string;
  commitSha?: string;
  env?: string;
  source?: 'vercel' | 'build' | 'runtime' | string;
}

export interface VersionCheckResult {
  changed: boolean;
  current: AppVersionMeta;
  remote: AppVersionMeta | null;
  source: 'api' | 'static' | 'none';
}

const REFRESH_GUARD_KEY = 'edunex_version_refresh_guard_v1';
const CHECK_THROTTLE_MS = 15_000;
const POLL_INTERVAL_MS = 60_000;
const MAX_REFRESH_ATTEMPTS_PER_VERSION = 2;
const REFRESH_GUARD_WINDOW_MS = 60_000;

export const CURRENT_APP_VERSION: AppVersionMeta =
  typeof __APP_VERSION_META__ !== 'undefined' && __APP_VERSION_META__
    ? __APP_VERSION_META__
    : {
        deploymentId: 'unknown',
        deployedAt: '',
        commitSha: '',
        env: 'production',
      };

let started = false;
let inFlightCheck: Promise<VersionCheckResult> | null = null;
let lastCheckedAt = 0;
let initialApiBaseline: AppVersionMeta | null = null;
let refreshingNow = false;
const activeSuspendReasons = new Map<string, number>();

export function isVersionAutoRefreshSuspended(): boolean {
  return activeSuspendReasons.size > 0;
}

/**
 * Temporarily prevents automatic page reloads (e.g. while an OS file picker,
 * receipt upload, or payment proof modal is open). Returns an idempotent
 * release function with an optional grace delay after returning from a picker.
 */
export function suspendVersionAutoRefresh(reason: string): (graceMs?: number) => void {
  const key = reason.trim() || 'default';
  activeSuspendReasons.set(key, (activeSuspendReasons.get(key) || 0) + 1);
  let released = false;
  return (graceMs = 0) => {
    if (released) return;
    released = true;
    const decrement = () => {
      const next = (activeSuspendReasons.get(key) || 1) - 1;
      if (next <= 0) {
        activeSuspendReasons.delete(key);
      } else {
        activeSuspendReasons.set(key, next);
      }
    };
    if (graceMs > 0 && typeof window !== 'undefined') {
      window.setTimeout(decrement, graceMs);
    } else {
      decrement();
    }
  };
}

function buildVersionKey(meta: Partial<AppVersionMeta> | null | undefined): string {
  if (!meta) return '';
  return `${meta.deploymentId || ''}@${meta.deployedAt || ''}`;
}

function isPlaceholderBuildId(id: string | undefined): boolean {
  return !id || id === 'unknown' || id.startsWith('build-');
}

function hasVersionMismatch(remote: AppVersionMeta, source: 'api' | 'static'): boolean {
  if (source === 'static') {
    const idChanged =
      Boolean(remote.deploymentId) &&
      Boolean(CURRENT_APP_VERSION.deploymentId) &&
      remote.deploymentId !== CURRENT_APP_VERSION.deploymentId;
    const timeChanged =
      Boolean(remote.deployedAt) &&
      Boolean(CURRENT_APP_VERSION.deployedAt) &&
      remote.deployedAt !== CURRENT_APP_VERSION.deployedAt;
    return idChanged || timeChanged;
  }

  // Authoritative Vercel / server API comparison:
  // 1) Compare against initial API baseline captured when this tab booted
  if (initialApiBaseline) {
    const apiIdChanged =
      Boolean(remote.deploymentId) &&
      Boolean(initialApiBaseline.deploymentId) &&
      remote.deploymentId !== initialApiBaseline.deploymentId;
    const apiTimeChanged =
      Boolean(remote.deployedAt) &&
      Boolean(initialApiBaseline.deployedAt) &&
      remote.deployedAt !== initialApiBaseline.deployedAt;
    if (apiIdChanged || apiTimeChanged) return true;
  }

  // 2) Compare against build-time baked metadata when both share real deployment IDs or timestamps
  if (
    remote.deploymentId &&
    !isPlaceholderBuildId(remote.deploymentId) &&
    !isPlaceholderBuildId(CURRENT_APP_VERSION.deploymentId) &&
    remote.deploymentId !== CURRENT_APP_VERSION.deploymentId
  ) {
    return true;
  }

  if (
    (remote.source === 'build' || remote.source === 'runtime') &&
    remote.deployedAt &&
    CURRENT_APP_VERSION.deployedAt &&
    remote.deployedAt !== CURRENT_APP_VERSION.deployedAt
  ) {
    return true;
  }

  return false;
}

interface RefreshGuardState {
  targetKey: string;
  attempts: number;
  lastAt: number;
}

function canAttemptHardRefresh(targetKey: string): boolean {
  try {
    const raw = sessionStorage.getItem(REFRESH_GUARD_KEY);
    if (!raw) return true;
    const parsed = JSON.parse(raw) as RefreshGuardState;
    if (
      parsed.targetKey === targetKey &&
      Date.now() - parsed.lastAt < REFRESH_GUARD_WINDOW_MS &&
      parsed.attempts >= MAX_REFRESH_ATTEMPTS_PER_VERSION
    ) {
      return false;
    }
    return true;
  } catch {
    return true;
  }
}

function recordRefreshAttempt(targetKey: string): void {
  try {
    const raw = sessionStorage.getItem(REFRESH_GUARD_KEY);
    const parsed = raw ? (JSON.parse(raw) as RefreshGuardState) : null;
    const sameTarget =
      parsed &&
      parsed.targetKey === targetKey &&
      Date.now() - parsed.lastAt < REFRESH_GUARD_WINDOW_MS;
    const next: RefreshGuardState = {
      targetKey,
      attempts: sameTarget ? parsed.attempts + 1 : 1,
      lastAt: Date.now(),
    };
    sessionStorage.setItem(REFRESH_GUARD_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors in private mode
  }
}

export function clearRefreshGuardIfCurrentMatches(remote: AppVersionMeta): void {
  try {
    const raw = sessionStorage.getItem(REFRESH_GUARD_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as RefreshGuardState;
    if (parsed.targetKey === buildVersionKey(remote)) {
      sessionStorage.removeItem(REFRESH_GUARD_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export async function performHardRefresh(targetKey?: string): Promise<void> {
  if (refreshingNow) return;
  if (targetKey) {
    if (!canAttemptHardRefresh(targetKey)) return;
    recordRefreshAttempt(targetKey);
  }
  refreshingNow = true;

  try {
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations().catch(() => []);
      await Promise.all(registrations.map((reg) => reg.unregister().catch(() => false)));
    }
    if ('caches' in window) {
      const cacheKeys = await window.caches.keys().catch(() => []);
      await Promise.all(cacheKeys.map((key) => window.caches.delete(key).catch(() => false)));
    }
  } catch {
    // Proceed to hard reload even if cache cleanup fails
  }

  try {
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('_refresh', String(Date.now()));
    window.location.replace(nextUrl.toString());
  } catch {
    window.location.reload();
  }
}

async function fetchJsonNoStore(url: string): Promise<AppVersionMeta | null> {
  try {
    const sep = url.includes('?') ? '&' : '?';
    const res = await fetch(`${url}${sep}_t=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Pragma: 'no-cache',
      },
    });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return null;
    const data = (await res.json()) as Partial<AppVersionMeta>;
    if (!data || (!data.deploymentId && !data.deployedAt)) return null;
    return {
      deploymentId: String(data.deploymentId || ''),
      deployedAt: String(data.deployedAt || ''),
      commitSha: data.commitSha ? String(data.commitSha) : '',
      env: data.env ? String(data.env) : '',
      source: data.source ? String(data.source) : undefined,
    };
  } catch {
    return null;
  }
}

export async function checkForNewDeployment(options?: {
  force?: boolean;
  autoRefresh?: boolean;
}): Promise<VersionCheckResult> {
  const force = Boolean(options?.force);
  const autoRefresh = options?.autoRefresh !== false;

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { changed: false, current: CURRENT_APP_VERSION, remote: null, source: 'none' };
  }

  if (!force && inFlightCheck) {
    return inFlightCheck;
  }
  if (!force && Date.now() - lastCheckedAt < CHECK_THROTTLE_MS) {
    return { changed: false, current: CURRENT_APP_VERSION, remote: null, source: 'none' };
  }

  inFlightCheck = (async (): Promise<VersionCheckResult> => {
    lastCheckedAt = Date.now();
    const [apiVersion, staticVersion] = await Promise.all([
      fetchJsonNoStore('/api/version'),
      fetchJsonNoStore('/version.json'),
    ]);

    if (apiVersion && !initialApiBaseline) {
      initialApiBaseline = apiVersion;
    }

    if (apiVersion && hasVersionMismatch(apiVersion, 'api')) {
      const targetKey = buildVersionKey(apiVersion);
      if (autoRefresh && !isVersionAutoRefreshSuspended()) {
        await performHardRefresh(targetKey);
      }
      return {
        changed: true,
        current: CURRENT_APP_VERSION,
        remote: apiVersion,
        source: 'api',
      };
    }

    if (staticVersion && hasVersionMismatch(staticVersion, 'static')) {
      const targetKey = buildVersionKey(staticVersion);
      if (autoRefresh && !isVersionAutoRefreshSuspended()) {
        await performHardRefresh(targetKey);
      }
      return {
        changed: true,
        current: CURRENT_APP_VERSION,
        remote: staticVersion,
        source: 'static',
      };
    }

    const matchedRemote = apiVersion || staticVersion;
    if (matchedRemote) {
      clearRefreshGuardIfCurrentMatches(matchedRemote);
    }

    return {
      changed: false,
      current: CURRENT_APP_VERSION,
      remote: matchedRemote,
      source: apiVersion ? 'api' : staticVersion ? 'static' : 'none',
    };
  })().finally(() => {
    inFlightCheck = null;
  });

  return inFlightCheck;
}

function stripRefreshQueryParam(): void {
  try {
    const currentUrl = new URL(window.location.href);
    if (currentUrl.searchParams.has('_refresh')) {
      currentUrl.searchParams.delete('_refresh');
      window.history.replaceState({}, document.title, currentUrl.pathname + currentUrl.search + currentUrl.hash);
    }
  } catch {
    // Ignore history API errors
  }
}

export function startVersionAutoRefresh(): void {
  if (started || typeof window === 'undefined') return;
  started = true;

  stripRefreshQueryParam();

  // Initial check shortly after boot so rendering is never blocked
  window.setTimeout(() => {
    void checkForNewDeployment({ force: true, autoRefresh: true });
  }, 1500);

  const onResume = () => {
    if (document.visibilityState === 'visible') {
      void checkForNewDeployment({ autoRefresh: true });
    }
  };

  window.addEventListener('focus', () => {
    void checkForNewDeployment({ autoRefresh: true });
  });
  window.addEventListener('online', () => {
    void checkForNewDeployment({ force: true, autoRefresh: true });
  });
  document.addEventListener('visibilitychange', onResume);

  window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      void checkForNewDeployment({ autoRefresh: true });
    }
  }, POLL_INTERVAL_MS);
}
