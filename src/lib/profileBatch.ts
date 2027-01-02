import type { BrowserProfile } from '../types/database';

export const BATCH_MAX_CONCURRENT = 6;
export const STARTUP_TIMEOUT_MS = 90_000;
export const CLOSE_CONFIRM_POLLS = 2;
export const LAUNCH_STAGGER_MS = 3500;

export type BatchProfileRef = Pick<
  BrowserProfile,
  'id' | 'ix_profile_id' | 'profile_name' | 'is_active'
>;

export interface ActiveBatchSlot {
  id: string;
  ixProfileId: string;
  profileName: string;
  launchedAt: number;
  sawOpened: boolean;
  missedPolls: number;
  preOpened: boolean;
}

export interface FailedBatchProfile {
  ixProfileId: string;
  profileName: string;
  error: string;
}

export interface BatchQueueState {
  status: 'idle' | 'running' | 'completed' | 'stopped';
  maxConcurrent: number;
  queue: BatchProfileRef[];
  activeSlots: ActiveBatchSlot[];
  launchingIds: string[];
  completedIds: string[];
  failedProfiles: FailedBatchProfile[];
  skippedInactiveCount: number;
  totalEnqueued: number;
  startedAt: number | null;
  finishedAt: number | null;
}

export function createIdleBatchState(
  maxConcurrent = BATCH_MAX_CONCURRENT,
): BatchQueueState {
  return {
    status: 'idle',
    maxConcurrent,
    queue: [],
    activeSlots: [],
    launchingIds: [],
    completedIds: [],
    failedProfiles: [],
    skippedInactiveCount: 0,
    totalEnqueued: 0,
    startedAt: null,
    finishedAt: null,
  };
}

function finalizeIfDone(state: BatchQueueState, now: number): BatchQueueState {
  if (
    state.status === 'running' &&
    state.queue.length === 0 &&
    state.activeSlots.length === 0 &&
    state.launchingIds.length === 0
  ) {
    return {
      ...state,
      status: 'completed',
      finishedAt: now,
    };
  }
  return state;
}

/**
 * Starts a new batch or appends newly selected profiles to an active queue.
 * - Inactive profiles are skipped and counted.
 * - Selected profiles already open in ixBrowser join activeSlots as monitored
 *   concurrent slots so they count toward the maxConcurrent cap without relaunching.
 */
export function startOrAppendBatch(
  prev: BatchQueueState,
  selectedProfiles: BatchProfileRef[],
  openedIds: Set<string>,
  maxConcurrent = BATCH_MAX_CONCURRENT,
  now = Date.now(),
): { nextState: BatchQueueState; addedCount: number; skippedInactive: number; preOpenedCount: number } {
  const base =
    prev.status === 'running' ? prev : createIdleBatchState(maxConcurrent);

  const trackedIxIds = new Set<string>([
    ...base.queue.map((p) => String(p.ix_profile_id)),
    ...base.activeSlots.map((s) => s.ixProfileId),
    ...base.launchingIds,
  ]);

  const nextQueue = [...base.queue];
  const nextActiveSlots = [...base.activeSlots];
  let skippedInactive = 0;
  let addedCount = 0;
  let preOpenedCount = 0;

  for (const p of selectedProfiles) {
    const ixId = String(p.ix_profile_id ?? '').trim();
    if (!ixId || trackedIxIds.has(ixId)) continue;

    if (p.is_active === false) {
      skippedInactive += 1;
      continue;
    }

    trackedIxIds.add(ixId);
    if (openedIds.has(ixId)) {
      nextActiveSlots.push({
        id: p.id,
        ixProfileId: ixId,
        profileName: p.profile_name,
        launchedAt: now,
        sawOpened: true,
        missedPolls: 0,
        preOpened: true,
      });
      preOpenedCount += 1;
    } else {
      nextQueue.push({
        id: p.id,
        ix_profile_id: ixId,
        profile_name: p.profile_name,
        is_active: p.is_active,
      });
    }
    addedCount += 1;
  }

  if (addedCount === 0 && base.status !== 'running') {
    return {
      nextState: {
        ...base,
        skippedInactiveCount: base.skippedInactiveCount + skippedInactive,
      },
      addedCount: 0,
      skippedInactive,
      preOpenedCount: 0,
    };
  }

  const nextState: BatchQueueState = {
    ...base,
    status: 'running',
    maxConcurrent,
    queue: nextQueue,
    activeSlots: nextActiveSlots,
    skippedInactiveCount: base.skippedInactiveCount + skippedInactive,
    totalEnqueued: base.totalEnqueued + addedCount,
    startedAt: base.startedAt ?? now,
    finishedAt: null,
  };

  return { nextState, addedCount, skippedInactive, preOpenedCount };
}

/**
 * Reconciles activeSlots against live open ixBrowser IDs.
 * - Never treats an unconfirmed slot (sawOpened === false) as closed on a short timer.
 * - Only releases a slot as completed after sawOpened === true AND it stays absent
 *   for `closeConfirmPolls` consecutive polls (preventing transient false opens).
 * - If a launched profile never shows up open after `startupTimeoutMs`, moves it to
 *   failedProfiles instead of counting it as completed.
 */
export function reconcileBatchWithOpenedIds(
  state: BatchQueueState,
  openedIds: Set<string>,
  now = Date.now(),
  startupTimeoutMs = STARTUP_TIMEOUT_MS,
  closeConfirmPolls = CLOSE_CONFIRM_POLLS,
): {
  nextState: BatchQueueState;
  newlyCompletedIds: string[];
  timedOutProfiles: FailedBatchProfile[];
} {
  if (state.status !== 'running' && state.activeSlots.length === 0) {
    return { nextState: state, newlyCompletedIds: [], timedOutProfiles: [] };
  }

  const nextActive: ActiveBatchSlot[] = [];
  const newlyCompletedIds: string[] = [];
  const timedOutProfiles: FailedBatchProfile[] = [];

  for (const slot of state.activeSlots) {
    if (openedIds.has(slot.ixProfileId)) {
      nextActive.push(
        slot.sawOpened && slot.missedPolls === 0
          ? slot
          : { ...slot, sawOpened: true, missedPolls: 0 },
      );
      continue;
    }

    if (slot.sawOpened) {
      const nextMissed = slot.missedPolls + 1;
      if (nextMissed >= closeConfirmPolls) {
        newlyCompletedIds.push(slot.ixProfileId);
      } else {
        nextActive.push({ ...slot, missedPolls: nextMissed });
      }
      continue;
    }

    if (now - slot.launchedAt >= startupTimeoutMs) {
      timedOutProfiles.push({
        ixProfileId: slot.ixProfileId,
        profileName: slot.profileName,
        error: 'Profile window did not report as open within 90s',
      });
    } else {
      nextActive.push(slot);
    }
  }

  const nextCompleted =
    newlyCompletedIds.length > 0
      ? [...state.completedIds, ...newlyCompletedIds]
      : state.completedIds;

  const nextFailed =
    timedOutProfiles.length > 0
      ? [...state.failedProfiles, ...timedOutProfiles]
      : state.failedProfiles;

  const queue = state.queue.filter((profile) => {
    const ixProfileId = String(profile.ix_profile_id);
    if (!openedIds.has(ixProfileId)) return true;
    nextActive.push({
      id: profile.id,
      ixProfileId,
      profileName: profile.profile_name,
      launchedAt: now,
      sawOpened: true,
      missedPolls: 0,
      preOpened: true,
    });
    return false;
  });

  const updated: BatchQueueState = {
    ...state,
    queue,
    activeSlots: nextActive,
    completedIds: nextCompleted,
    failedProfiles: nextFailed,
  };

  return {
    nextState: finalizeIfDone(updated, now),
    newlyCompletedIds,
    timedOutProfiles,
  };
}

export function computeAvailableLaunchSlots(state: BatchQueueState, openedIds: Iterable<string> = []): number {
  if (state.status !== 'running') return 0;
  const occupied = new Set(openedIds);
  for (const slot of state.activeSlots) occupied.add(slot.ixProfileId);
  for (const id of state.launchingIds) occupied.add(id);
  return Math.max(0, state.maxConcurrent - occupied.size);
}

export function dequeueNextBatchItem(
  state: BatchQueueState,
): { nextState: BatchQueueState; item: BatchProfileRef | null } {
  if (computeAvailableLaunchSlots(state) <= 0 || state.queue.length === 0) {
    return { nextState: state, item: null };
  }
  const [item, ...rest] = state.queue;
  const ixId = String(item.ix_profile_id);
  const nextState: BatchQueueState = {
    ...state,
    queue: rest,
    launchingIds: state.launchingIds.includes(ixId)
      ? state.launchingIds
      : [...state.launchingIds, ixId],
  };
  return { nextState, item };
}

export function markBatchLaunchSuccess(
  state: BatchQueueState,
  item: BatchProfileRef,
  now = Date.now(),
): BatchQueueState {
  const ixId = String(item.ix_profile_id);
  const remainingLaunching = state.launchingIds.filter((id) => id !== ixId);
  const alreadyActive = state.activeSlots.some((s) => s.ixProfileId === ixId);
  const nextActive = alreadyActive
    ? state.activeSlots
    : [
        ...state.activeSlots,
        {
          id: item.id,
          ixProfileId: ixId,
          profileName: item.profile_name,
          launchedAt: now,
          sawOpened: false,
          missedPolls: 0,
          preOpened: false,
        },
      ];
  return {
    ...state,
    launchingIds: remainingLaunching,
    activeSlots: nextActive,
  };
}

export function markBatchLaunchFailed(
  state: BatchQueueState,
  item: BatchProfileRef,
  error: string,
  now = Date.now(),
): BatchQueueState {
  const ixId = String(item.ix_profile_id);
  const updated: BatchQueueState = {
    ...state,
    launchingIds: state.launchingIds.filter((id) => id !== ixId),
    failedProfiles: [
      ...state.failedProfiles,
      { ixProfileId: ixId, profileName: item.profile_name, error },
    ],
  };
  return finalizeIfDone(updated, now);
}

export function stopBatchQueueState(
  state: BatchQueueState,
  now = Date.now(),
): BatchQueueState {
  if (state.status !== 'running') return state;
  return {
    ...state,
    status: 'stopped',
    queue: [],
    finishedAt: now,
  };
}
