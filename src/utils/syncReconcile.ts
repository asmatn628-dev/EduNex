import type { InstituteBundle, PendingSyncMutation } from '../types/school';

const MAX_LOCAL_APPLIED_IDS = 200;

export type OptimisticMutationApplier = (
  bundle: InstituteBundle,
  mutation: PendingSyncMutation,
  actorName: string
) => InstituteBundle;

export function appendLocalAppliedMutationIds(
  existingIds: string[] | undefined,
  newIds: string[]
): string[] {
  const merged = new Set<string>(Array.isArray(existingIds) ? existingIds : []);
  for (const id of newIds) {
    if (id) merged.add(id);
  }
  const list = Array.from(merged);
  return list.length > MAX_LOCAL_APPLIED_IDS
    ? list.slice(-MAX_LOCAL_APPLIED_IDS)
    : list;
}

/**
 * Computes the remaining pending queue after a sync attempt finishes by filtering
 * the *latest* queue snapshot (preserving any concurrent mutations queued while the
 * network call was in flight) against ackedIds and server-processed IDs.
 */
export function reconcileQueueAfterSync(
  latestQueue: PendingSyncMutation[],
  ackedIds: readonly string[],
  serverProcessedIds?: readonly string[]
): PendingSyncMutation[] {
  if (!Array.isArray(latestQueue) || latestQueue.length === 0) return [];
  const ackedSet = new Set<string>(ackedIds);
  if (Array.isArray(serverProcessedIds)) {
    for (const id of serverProcessedIds) {
      if (id) ackedSet.add(id);
    }
  }
  return latestQueue.filter((m) => m && !ackedSet.has(m.mutationId));
}

/**
 * Replays un-acked pending mutations cleanly onto a base bundle (either a fresh
 * server snapshot or a locally cached bundle on reopen), guaranteeing queued changes
 * such as newly added or deleted students are never lost or resurrected.
 */
export function reconcileBundleWithPendingQueue(params: {
  baseBundle: InstituteBundle;
  pendingQueue: PendingSyncMutation[];
  actorName: string;
  applyMutation: OptimisticMutationApplier;
  isLocalCache?: boolean;
}): {
  bundle: InstituteBundle;
  remainingQueue: PendingSyncMutation[];
  appliedCount: number;
} {
  const { baseBundle, pendingQueue, actorName, applyMutation, isLocalCache = false } = params;
  const serverProcessedSet = new Set<string>(
    Array.isArray(baseBundle.processedMutationIds) ? baseBundle.processedMutationIds : []
  );

  // Strip mutations that the authoritative server already confirms processed
  const remainingQueue =
    !isLocalCache && serverProcessedSet.size > 0
      ? pendingQueue.filter((m) => m && !serverProcessedSet.has(m.mutationId))
      : [...pendingQueue];

  if (remainingQueue.length === 0) {
    return { bundle: baseBundle, remainingQueue, appliedCount: 0 };
  }

  const alreadyInCacheSet = new Set<string>(
    isLocalCache && Array.isArray(baseBundle.localAppliedMutationIds)
      ? baseBundle.localAppliedMutationIds
      : []
  );

  let nextBundle: InstituteBundle = baseBundle;
  const newlyAppliedIds: string[] = [];

  for (const mutation of remainingQueue) {
    if (!mutation || !mutation.mutationId) continue;
    if (serverProcessedSet.has(mutation.mutationId)) continue;
    if (isLocalCache && alreadyInCacheSet.has(mutation.mutationId)) continue;

    try {
      nextBundle = applyMutation(nextBundle, mutation, actorName);
      newlyAppliedIds.push(mutation.mutationId);
    } catch {
      // Do not crash workspace hydration if a single queued item conflicts after remote edits
    }
  }

  if (newlyAppliedIds.length > 0) {
    nextBundle = {
      ...nextBundle,
      localAppliedMutationIds: appendLocalAppliedMutationIds(
        nextBundle.localAppliedMutationIds,
        newlyAppliedIds
      ),
    };
  }

  return {
    bundle: nextBundle,
    remainingQueue,
    appliedCount: newlyAppliedIds.length,
  };
}

/**
 * Reconciles the response of `POST /api/institute/sync` with the *live* pending queue
 * so concurrent mutations added mid-flight or overflow batches (>100 items) remain queued
 * and visible in the UI immediately.
 */
export function reconcileServerSyncResponse(params: {
  serverBundle?: InstituteBundle;
  latestQueue: PendingSyncMutation[];
  ackedIds: readonly string[];
  actorName: string;
  applyMutation: OptimisticMutationApplier;
}): {
  remainingQueue: PendingSyncMutation[];
  bundle?: InstituteBundle;
} {
  const { serverBundle, latestQueue, ackedIds, actorName, applyMutation } = params;
  const remainingQueue = reconcileQueueAfterSync(
    latestQueue,
    ackedIds,
    serverBundle?.processedMutationIds
  );

  if (!serverBundle) {
    return { remainingQueue };
  }

  const withSyncStamp: InstituteBundle = {
    ...serverBundle,
    lastSyncedAt: serverBundle.lastSyncedAt || new Date().toISOString(),
  };

  if (remainingQueue.length === 0) {
    return {
      remainingQueue,
      bundle: {
        ...withSyncStamp,
        localAppliedMutationIds: undefined,
      },
    };
  }

  const reconciled = reconcileBundleWithPendingQueue({
    baseBundle: withSyncStamp,
    pendingQueue: remainingQueue,
    actorName,
    applyMutation,
    isLocalCache: false,
  });

  return {
    remainingQueue: reconciled.remainingQueue,
    bundle: reconciled.bundle,
  };
}
