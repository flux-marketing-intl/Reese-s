import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { fetchOpenedIxProfileIds, launchIxBrowserProfile } from '../lib/ixbrowser';
import { recordBrowserProfileLaunch } from '../lib/profileLaunch';
import {
  BATCH_MAX_CONCURRENT,
  LAUNCH_STAGGER_MS,
  computeAvailableLaunchSlots,
  createIdleBatchState,
  dequeueNextBatchItem,
  markBatchLaunchFailed,
  markBatchLaunchSuccess,
  reconcileBatchWithOpenedIds,
  startOrAppendBatch,
  stopBatchQueueState,
  type BatchQueueState,
} from '../lib/profileBatch';
import { useAuth } from './AuthContext';
import { useToast } from './ToastContext';
import type { BrowserProfile } from '../types/database';

interface ProfileBatchContextValue {
  batchState: BatchQueueState;
  openedProfileIds: Set<string>;
  refreshOpenedProfiles: () => Promise<Set<string> | null>;
  markProfilePendingOpen: (ixProfileId: string, durationMs?: number) => void;
  clearProfilePendingOpen: (ixProfileId: string) => void;
  startBatchProfiles: (profiles: BrowserProfile[]) => Promise<void>;
  stopBatchQueue: () => void;
  dismissBatchBanner: () => void;
}

const ProfileBatchContext = createContext<ProfileBatchContextValue | null>(null);

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

export function ProfileBatchProvider({ children }: { children: React.ReactNode }) {
  const { user, profile } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [batchState, setBatchState] = useState<BatchQueueState>(() =>
    createIdleBatchState(BATCH_MAX_CONCURRENT),
  );
  const batchRef = useRef<BatchQueueState>(batchState);
  const profileLookupRef = useRef<Map<string, BrowserProfile>>(new Map());
  const pumpInFlightRef = useRef(false);
  const pendingOpenUntilRef = useRef<Map<string, number>>(new Map());
  const [openedProfileIds, setOpenedProfileIds] = useState<Set<string>>(() => new Set());
  const refreshInFlightRef = useRef<Promise<Set<string> | null> | null>(null);

  const updateBatchState = useCallback(
    (updater: (prev: BatchQueueState) => BatchQueueState) => {
      const next = updater(batchRef.current);
      batchRef.current = next;
      setBatchState(next);
      return next;
    },
    [],
  );

  const actorName = profile?.full_name || user?.email?.split('@')[0] || 'Unknown';
  const actorEmail = profile?.email ?? user?.email ?? null;

  const markProfilePendingOpen = useCallback((ixProfileId: string, durationMs = 8000) => {
    const ixId = String(ixProfileId);
    pendingOpenUntilRef.current.set(ixId, Date.now() + durationMs);
    setOpenedProfileIds((prev) => {
      const next = new Set(prev);
      next.add(ixId);
      return next;
    });
  }, []);

  const clearProfilePendingOpen = useCallback((ixProfileId: string) => {
    const ixId = String(ixProfileId);
    pendingOpenUntilRef.current.delete(ixId);
    setOpenedProfileIds((prev) => {
      const next = new Set(prev);
      next.delete(ixId);
      return next;
    });
  }, []);

  const notifyBatchFinishedIfChanged = useCallback(
    (prevStatus: BatchQueueState['status'], nextState: BatchQueueState) => {
      if (prevStatus === 'running' && nextState.status === 'completed') {
        const doneCount = nextState.completedIds.length;
        const failCount = nextState.failedProfiles.length;
        toast(
          failCount > 0
            ? `Batch finished: ${doneCount} completed, ${failCount} failed`
            : `Batch finished: ${doneCount} ${doneCount === 1 ? 'profile' : 'profiles'} completed`,
          failCount > 0 ? 'error' : 'default',
        );
      }
    },
    [toast],
  );

  const launchSingleSafe = useCallback(async (ixId: string): Promise<{ ok: boolean; error?: string }> => {
    try {
      await launchIxBrowserProfile(ixId);
      return { ok: true };
    } catch (firstErr) {
      const probe = await fetchOpenedIxProfileIds();
      if (probe.ok && probe.ids.has(ixId)) {
        return { ok: true };
      }
      await sleep(2000);
      const probeAfterWait = await fetchOpenedIxProfileIds();
      if (probeAfterWait.ok && probeAfterWait.ids.has(ixId)) {
        return { ok: true };
      }
      try {
        await launchIxBrowserProfile(ixId);
        return { ok: true };
      } catch (retryErr) {
        const probeFinal = await fetchOpenedIxProfileIds();
        if (probeFinal.ok && probeFinal.ids.has(ixId)) {
          return { ok: true };
        }
        return {
          ok: false,
          error:
            retryErr instanceof Error
              ? retryErr.message
              : firstErr instanceof Error
                ? firstErr.message
                : 'Launch failed',
        };
      }
    }
  }, []);

  const pumpBatchQueue = useCallback(async () => {
    if (pumpInFlightRef.current) return;
    pumpInFlightRef.current = true;

    try {
      while (batchRef.current.status === 'running') {
        if (computeAvailableLaunchSlots(batchRef.current) <= 0 || !batchRef.current.queue.length) break;
        const opened = await fetchOpenedIxProfileIds();
        const current = batchRef.current;
        const head = current.queue[0];
        if (!opened.ok || current.status !== 'running' || !head) break;
        const occupied = new Set(opened.ids);
        const now = Date.now();
        for (const [id, until] of pendingOpenUntilRef.current) {
          if (until > now) occupied.add(id);
        }
        // The regular poll adopts a queued profile opened outside this batch.
        if (occupied.has(String(head.ix_profile_id)) || computeAvailableLaunchSlots(current, occupied) <= 0) break;

        const { nextState, item } = dequeueNextBatchItem(batchRef.current);
        if (!item) break;
        const ixId = String(item.ix_profile_id);
        markProfilePendingOpen(ixId, 20_000);
        batchRef.current = nextState;
        setBatchState(nextState);

        const res = await launchSingleSafe(ixId);

        // User may have clicked Stop Queue while this launch was in flight
        if (res.ok) {
          const prevStatus = batchRef.current.status;
          const afterSuccess = markBatchLaunchSuccess(batchRef.current, item, Date.now());
          batchRef.current = afterSuccess;
          setBatchState(afterSuccess);

          markProfilePendingOpen(ixId, 15_000);

          const fullProfile = profileLookupRef.current.get(item.id) ?? {
            id: item.id,
            launch_history: [],
          };
          void recordBrowserProfileLaunch(fullProfile, actorName, actorEmail).then((recorded) => {
            queryClient.setQueryData<BrowserProfile[]>(['browser_profiles_list'], (old) =>
              old?.map((row) => (row.id === item.id ? { ...row, ...recorded } : row)),
            );
            void queryClient.invalidateQueries({ queryKey: ['browser_profiles_list'] });
            void queryClient.invalidateQueries({ queryKey: ['browser_profiles_map'] });
          });

          if (prevStatus === 'running' && computeAvailableLaunchSlots(afterSuccess) > 0 && afterSuccess.queue.length > 0) {
            await sleep(LAUNCH_STAGGER_MS);
          }
        } else {
          clearProfilePendingOpen(ixId);
          const prevStatus = batchRef.current.status;
          const afterFail = markBatchLaunchFailed(
            batchRef.current,
            item,
            res.error || 'Launch failed',
            Date.now(),
          );
          batchRef.current = afterFail;
          setBatchState(afterFail);
          toast(`Skipped ${item.profile_name}: ${res.error || 'Launch failed'}`, 'error');
          notifyBatchFinishedIfChanged(prevStatus, afterFail);
          await sleep(400);
        }
      }
    } finally {
      pumpInFlightRef.current = false;
    }
  }, [
    actorEmail,
    actorName,
    clearProfilePendingOpen,
    launchSingleSafe,
    markProfilePendingOpen,
    notifyBatchFinishedIfChanged,
    queryClient,
    toast,
  ]);

  const pollOpenedProfiles = useCallback(async (): Promise<Set<string> | null> => {
    const res = await fetchOpenedIxProfileIds();
    if (!res.ok) {
      if (batchRef.current.activeSlots.some((slot) => slot.missedPolls > 0)) {
        updateBatchState((prev) => ({
          ...prev,
          activeSlots: prev.activeSlots.map((slot) =>
            slot.missedPolls > 0 ? { ...slot, missedPolls: 0 } : slot,
          ),
        }));
      }
      return null;
    }

    const now = Date.now();
    const merged = new Set(res.ids);
    for (const [id, until] of pendingOpenUntilRef.current.entries()) {
      if (until > now) {
        merged.add(id);
      } else {
        pendingOpenUntilRef.current.delete(id);
      }
    }
    setOpenedProfileIds(merged);

    if (batchRef.current.status === 'running' || batchRef.current.activeSlots.length > 0) {
      const prevStatus = batchRef.current.status;
      const { nextState, timedOutProfiles } = reconcileBatchWithOpenedIds(batchRef.current, res.ids, now);
      if (nextState !== batchRef.current) {
        batchRef.current = nextState;
        setBatchState(nextState);
        for (const timedOut of timedOutProfiles) {
          toast(`${timedOut.profileName}: ${timedOut.error}`, 'error');
        }
        notifyBatchFinishedIfChanged(prevStatus, nextState);
      }
      if (
        nextState.status === 'running' &&
        computeAvailableLaunchSlots(nextState, merged) > 0 &&
        nextState.queue.length > 0
      ) {
        void pumpBatchQueue();
      }
    }

    return res.ids;
  }, [notifyBatchFinishedIfChanged, pumpBatchQueue, updateBatchState]);

  const refreshOpenedProfiles = useCallback(() => {
    if (!refreshInFlightRef.current) {
      refreshInFlightRef.current = pollOpenedProfiles().finally(() => {
        refreshInFlightRef.current = null;
      });
    }
    return refreshInFlightRef.current;
  }, [pollOpenedProfiles]);

  // Keep polling open ixBrowser windows faster while a batch is active (2.5s vs 5s visible-only)
  useEffect(() => {
    void refreshOpenedProfiles();
    const isRunning = batchState.status === 'running';
    const intervalMs = isRunning ? 2500 : 5000;

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void refreshOpenedProfiles();
      }
    };
    const interval = window.setInterval(() => {
      if (isRunning || document.visibilityState === 'visible') {
        void refreshOpenedProfiles();
      }
    }, intervalMs);

    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [batchState.status, refreshOpenedProfiles]);

  // React quickly when M&M's reports completion (last_completed_at) in Supabase Realtime
  useEffect(() => {
    const channel = supabase
      .channel('browser-profiles-batch-sync')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'browser_profiles' },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['browser_profiles_list'] });
          window.setTimeout(() => void refreshOpenedProfiles(), 1200);
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [queryClient, refreshOpenedProfiles]);

  const startBatchLockRef = useRef<Promise<void>>(Promise.resolve());

  const startBatchProfiles = useCallback(
    async (profiles: BrowserProfile[]) => {
      if (!profiles.length) return;
      const run = startBatchLockRef.current
        .catch(() => {})
        .then(async () => {
          for (const p of profiles) {
            profileLookupRef.current.set(p.id, p);
          }

          const freshOpened = await refreshOpenedProfiles();
          if (!freshOpened) {
            toast('Could not verify open profiles. Check the ixBrowser Local API and bridge.', 'error');
            return;
          }

          const now = Date.now();
          const occupied = new Set(freshOpened);
          for (const [id, until] of pendingOpenUntilRef.current.entries()) {
            if (until > now) occupied.add(id);
          }

          const { nextState, addedCount, skippedInactive, preOpenedCount } = startOrAppendBatch(
            batchRef.current,
            profiles,
            occupied,
            BATCH_MAX_CONCURRENT,
            now,
          );

          batchRef.current = nextState;
          setBatchState(nextState);

          if (addedCount === 0) {
            if (skippedInactive > 0) {
              toast('Selected profiles are inactive. Set profiles to Active first.', 'error');
            } else {
              toast('Selected profiles are already in the active batch.');
            }
            return;
          }

          const notes: string[] = [];
          notes.push(
            `Queued ${addedCount} ${addedCount === 1 ? 'profile' : 'profiles'} (max ${BATCH_MAX_CONCURRENT} concurrent)`,
          );
          if (preOpenedCount > 0) notes.push(`${preOpenedCount} already open`);
          if (skippedInactive > 0) notes.push(`${skippedInactive} inactive skipped`);
          toast(notes.join(' · '));

          void pumpBatchQueue();
        });

      startBatchLockRef.current = run;
      await run;
    },
    [pumpBatchQueue, refreshOpenedProfiles, toast],
  );

  const stopBatchQueue = useCallback(() => {
    const next = stopBatchQueueState(batchRef.current, Date.now());
    batchRef.current = next;
    setBatchState(next);
    toast('Batch queue stopped (open windows will finish normally)');
  }, [toast]);

  const dismissBatchBanner = useCallback(() => {
    updateBatchState((prev) =>
      prev.status === 'running' ? prev : createIdleBatchState(BATCH_MAX_CONCURRENT),
    );
  }, [updateBatchState]);

  return (
    <ProfileBatchContext.Provider
      value={{
        batchState,
        openedProfileIds,
        refreshOpenedProfiles,
        markProfilePendingOpen,
        clearProfilePendingOpen,
        startBatchProfiles,
        stopBatchQueue,
        dismissBatchBanner,
      }}
    >
      {children}
    </ProfileBatchContext.Provider>
  );
}

export function useProfileBatch(): ProfileBatchContextValue {
  const ctx = useContext(ProfileBatchContext);
  if (!ctx) {
    throw new Error('useProfileBatch must be used within ProfileBatchProvider');
  }
  return ctx;
}
