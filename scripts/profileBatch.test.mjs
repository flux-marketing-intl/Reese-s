import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BATCH_MAX_CONCURRENT,
  CLOSE_CONFIRM_POLLS,
  STARTUP_TIMEOUT_MS,
  computeAvailableLaunchSlots,
  createIdleBatchState,
  dequeueNextBatchItem,
  markBatchLaunchFailed,
  markBatchLaunchSuccess,
  reconcileBatchWithOpenedIds,
  startOrAppendBatch,
  stopBatchQueueState,
} from '../src/lib/profileBatch.ts';

function makeProfiles(count, inactiveIndices = []) {
  const inactiveSet = new Set(inactiveIndices);
  return Array.from({ length: count }, (_, idx) => ({
    id: `uuid-${idx + 1}`,
    ix_profile_id: String(100 + idx + 1),
    profile_name: `Profile ${idx + 1}`,
    is_active: !inactiveSet.has(idx),
  }));
}

test('queues up to 6 concurrent profiles, skipping inactive rows', () => {
  const selected = makeProfiles(12, [2, 5]); // 10 active, 2 inactive
  const { nextState, addedCount, skippedInactive } = startOrAppendBatch(
    createIdleBatchState(),
    selected,
    new Set(),
    BATCH_MAX_CONCURRENT,
    1000,
  );

  assert.equal(BATCH_MAX_CONCURRENT, 6);
  assert.equal(nextState.status, 'running');
  assert.equal(addedCount, 10);
  assert.equal(skippedInactive, 2);
  assert.equal(nextState.queue.length, 10);
  assert.equal(computeAvailableLaunchSlots(nextState), 6);
});

test('counts already-open selected profiles toward the 6 concurrent slots without relaunching them', () => {
  const selected = makeProfiles(8);
  const alreadyOpen = new Set(['101', '102']);
  const { nextState, preOpenedCount } = startOrAppendBatch(
    createIdleBatchState(),
    selected,
    alreadyOpen,
    BATCH_MAX_CONCURRENT,
    1000,
  );

  assert.equal(preOpenedCount, 2);
  assert.equal(nextState.activeSlots.length, 2);
  assert.equal(nextState.queue.length, 6);
  assert.equal(computeAvailableLaunchSlots(nextState), 4);
});

test('counts unrelated open profiles and adopts queued profiles opened outside the batch', () => {
  const opened = new Set(['901', '902', '903', '904', '905', '906']);
  const { nextState } = startOrAppendBatch(createIdleBatchState(), makeProfiles(2), opened);
  assert.equal(computeAvailableLaunchSlots(nextState, opened), 0);

  const changed = new Set(['101', '901', '902', '903', '904']);
  const { nextState: reconciled } = reconcileBatchWithOpenedIds(nextState, changed);
  assert.equal(reconciled.activeSlots[0].ixProfileId, '101');
  assert.equal(reconciled.activeSlots[0].sawOpened, true);
  assert.deepEqual(reconciled.queue.map((profile) => profile.ix_profile_id), ['102']);
  assert.equal(computeAvailableLaunchSlots(reconciled, changed), 1);
});

test('never opens more than 6 while unconfirmed slots exist and requires 2 close polls', () => {
  const selected = makeProfiles(7);
  let state = startOrAppendBatch(
    createIdleBatchState(),
    selected,
    new Set(),
    BATCH_MAX_CONCURRENT,
    1000,
  ).nextState;

  // Launch first 6
  for (let i = 0; i < 6; i++) {
    const deq = dequeueNextBatchItem(state);
    assert.ok(deq.item);
    state = markBatchLaunchSuccess(deq.nextState, deq.item, 2000 + i * 100);
  }
  assert.equal(state.activeSlots.length, 6);
  assert.equal(state.queue.length, 1);
  assert.equal(computeAvailableLaunchSlots(state), 0);

  // Even 30s later, if /opened hasn't confirmed slot 106 open yet, do NOT overflow to profile 107
  const openedPartial = new Set(['101', '102', '103', '104', '105']);
  let rec = reconcileBatchWithOpenedIds(state, openedPartial, 32_000, STARTUP_TIMEOUT_MS, CLOSE_CONFIRM_POLLS);
  state = rec.nextState;
  assert.equal(state.activeSlots.length, 6);
  assert.equal(computeAvailableLaunchSlots(state), 0);

  // All 6 are observed open -> sawOpened becomes true
  const openedAllSix = new Set(['101', '102', '103', '104', '105', '106']);
  state = reconcileBatchWithOpenedIds(state, openedAllSix, 35_000).nextState;
  assert.equal(state.activeSlots.every((s) => s.sawOpened), true);

  // First close poll for 101 -> waits for second confirmation poll before releasing slot
  const afterCloseOne = new Set(['102', '103', '104', '105', '106']);
  rec = reconcileBatchWithOpenedIds(state, afterCloseOne, 60_000);
  state = rec.nextState;
  assert.equal(state.activeSlots.length, 6);
  assert.equal(computeAvailableLaunchSlots(state), 0);

  // Second consecutive closed poll for 101 -> slot releases cleanly and #7 launches
  rec = reconcileBatchWithOpenedIds(state, afterCloseOne, 62_500);
  state = rec.nextState;
  assert.deepEqual(rec.newlyCompletedIds, ['101']);
  assert.equal(state.activeSlots.length, 5);
  assert.equal(computeAvailableLaunchSlots(state), 1);

  const seventh = dequeueNextBatchItem(state);
  assert.equal(seventh.item?.ix_profile_id, '107');
  state = markBatchLaunchSuccess(seventh.nextState, seventh.item, 63_000);
  state = reconcileBatchWithOpenedIds(state, new Set(['102', '103', '104', '105', '106', '107']), 65_000).nextState;

  // Two polls after all windows close -> batch completes
  state = reconcileBatchWithOpenedIds(state, new Set(), 120_000).nextState;
  assert.equal(state.status, 'running');
  state = reconcileBatchWithOpenedIds(state, new Set(), 122_500).nextState;
  assert.equal(state.status, 'completed');
  assert.equal(state.completedIds.length, 7);
});

test('times out unconfirmed startup slot to failedProfiles instead of counting it completed', () => {
  const selected = makeProfiles(2);
  let state = startOrAppendBatch(createIdleBatchState(), selected, new Set(), BATCH_MAX_CONCURRENT, 1000).nextState;
  const first = dequeueNextBatchItem(state);
  state = markBatchLaunchSuccess(first.nextState, first.item, 2000);

  // After 90s without ever appearing open, marks timed out into failedProfiles (not completedIds)
  const rec = reconcileBatchWithOpenedIds(state, new Set(), 2000 + STARTUP_TIMEOUT_MS);
  state = rec.nextState;
  assert.equal(rec.timedOutProfiles.length, 1);
  assert.equal(state.failedProfiles.length, 1);
  assert.equal(state.completedIds.length, 0);
  assert.equal(state.status, 'running');
});

test('failed launches free the launching slot so remaining queued profiles continue', () => {
  const selected = makeProfiles(2);
  let state = startOrAppendBatch(createIdleBatchState(), selected, new Set(), BATCH_MAX_CONCURRENT, 1000).nextState;
  const first = dequeueNextBatchItem(state);
  state = markBatchLaunchFailed(first.nextState, first.item, 'Proxy offline', 2000);

  assert.equal(state.failedProfiles.length, 1);
  assert.equal(state.launchingIds.length, 0);
  assert.equal(state.status, 'running');
  assert.equal(computeAvailableLaunchSlots(state), 6);

  const second = dequeueNextBatchItem(state);
  state = markBatchLaunchSuccess(second.nextState, second.item, 3000);
  assert.equal(state.activeSlots.length, 1);

  // Stopping queue empties pending queue while keeping status stopped
  state = stopBatchQueueState(state, 4000);
  assert.equal(state.status, 'stopped');
  assert.equal(state.queue.length, 0);
});
