export const AUTO_SYNC_INTERVAL_MS = 3 * 60 * 1000;
export const AUTO_SYNC_HEARTBEAT_MS = 15 * 1000;
export const AUTO_SYNC_ERROR_COOLDOWN_MS = 60 * 1000;
export const AUTO_SYNC_RESUME_DEBOUNCE_MS = 2 * 1000;

export type AutoSyncImmediateTrigger = 'app_open' | 'push_received' | 'batch_continue';

export type AutoSyncTriggerReason =
  | AutoSyncImmediateTrigger
  | 'reconnect'
  | 'pending_age'
  | 'interval'
  | null;

export interface AutoSyncEvaluationInput {
  isOnline: boolean;
  hasSession: boolean;
  isSyncing: boolean;
  pendingCount: number;
  nowMs: number;
  lastSyncAtMs: number | null;
  lastFailedAtMs?: number | null;
  oldestPendingQueuedAtMs?: number | null;
  reconnectedOnline?: boolean;
  immediateTrigger?: AutoSyncImmediateTrigger | null;
  intervalMs?: number;
  errorCooldownMs?: number;
}

export interface AutoSyncEvaluationResult {
  shouldSync: boolean;
  reason: AutoSyncTriggerReason;
}

/**
 * Parses an ISO timestamp (e.g., queuedAt or lastSyncedAt) into epoch milliseconds,
 * returning null for invalid or missing timestamps.
 */
export function parseSyncTimestampMs(value?: string | null): number | null {
  if (!value || typeof value !== 'string') return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Returns the earliest `queuedAt` epoch timestamp across pending offline mutations.
 */
export function getOldestPendingTimestampMs(
  queue: ReadonlyArray<{ queuedAt?: string | null }>
): number | null {
  let oldest: number | null = null;
  for (const item of queue) {
    const ms = parseSyncTimestampMs(item?.queuedAt);
    if (ms === null) continue;
    if (oldest === null || ms < oldest) {
      oldest = ms;
    }
  }
  return oldest;
}

/**
 * Evaluates whether automatic background sync should fire right now using wall-clock
 * timestamps so app launches, incoming push notifications, or background timer throttling
 * sync immediately or within the 3-minute interval.
 */
export function evaluateAutoSyncDue(input: AutoSyncEvaluationInput): AutoSyncEvaluationResult {
  const {
    isOnline,
    hasSession,
    isSyncing,
    pendingCount,
    nowMs,
    lastSyncAtMs,
    lastFailedAtMs = null,
    oldestPendingQueuedAtMs = null,
    reconnectedOnline = false,
    immediateTrigger = null,
    intervalMs = AUTO_SYNC_INTERVAL_MS,
    errorCooldownMs = AUTO_SYNC_ERROR_COOLDOWN_MS,
  } = input;

  if (!isOnline || !hasSession || isSyncing) {
    return { shouldSync: false, reason: null };
  }

  // Always sync immediately on app launch, incoming push, or continuing a multi-batch (>100) flush
  if (
    immediateTrigger === 'push_received' ||
    immediateTrigger === 'app_open' ||
    immediateTrigger === 'batch_continue'
  ) {
    return { shouldSync: true, reason: immediateTrigger };
  }

  // Immediate flush when coming back online with queued mutations
  if (reconnectedOnline && pendingCount > 0) {
    return { shouldSync: true, reason: 'reconnect' };
  }

  // Prevent tight retry loops on a failing endpoint unless interval elapsed or reconnect occurred
  if (
    lastFailedAtMs !== null &&
    nowMs >= lastFailedAtMs &&
    nowMs - lastFailedAtMs < errorCooldownMs
  ) {
    return { shouldSync: false, reason: null };
  }

  // If any pending mutation has waited >= intervalMs since queuing, flush immediately
  if (
    pendingCount > 0 &&
    oldestPendingQueuedAtMs !== null &&
    nowMs - oldestPendingQueuedAtMs >= intervalMs
  ) {
    return { shouldSync: true, reason: 'pending_age' };
  }

  // Periodic wall-clock 3-minute sync interval (immune to timer suspension / restarts)
  if (lastSyncAtMs === null || nowMs - lastSyncAtMs >= intervalMs) {
    return { shouldSync: true, reason: 'interval' };
  }

  return { shouldSync: false, reason: null };
}

export function getNextAutoSyncRemainingMs(
  lastSyncAtMs: number | null,
  nowMs: number,
  intervalMs = AUTO_SYNC_INTERVAL_MS
): number {
  if (lastSyncAtMs === null || !Number.isFinite(lastSyncAtMs)) {
    return 0;
  }
  const elapsed = Math.max(0, nowMs - lastSyncAtMs);
  return Math.max(0, intervalMs - elapsed);
}

export function formatTimeRemainingShort(msRemaining: number): string {
  if (!Number.isFinite(msRemaining) || msRemaining <= 0) return 'due now';
  const totalSeconds = Math.ceil(msRemaining / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}
