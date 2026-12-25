import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BATCH_MAX_CONCURRENT,
  LAUNCH_GRACE_MS,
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

test('queues up to 5 concurrent profiles, skipping inactive rows', () => {
  const selected = makeProfiles(12, [2, 5]); // 10 active, 2 inactive
  const { nextState, addedCount, skippedInactive } = startOrAppendBatch(
    createIdleBatchState(),
    selected,
    new Set(),
    BATCH_MAX_CONCURRENT,
    1000,
  );

  assert.equal(nextState.status, 'running');
  assert.equal(addedCount, 10);
  assert.equal(skippedInactive, 2);
  assert.equal(nextState.queue.length, 10);
  assert.equal(computeAvailableLaunchSlots(nextState), 5);
});

test('counts already-open selected profiles toward the 5 concurrent slots without relaunching them', () => {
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
  assert.equal(computeAvailableLaunchSlots(nextState), 3);
});

test('respects launch grace period, frees slot on close, and completes batch cleanly', () => {
  const selected = makeProfiles(6);
  let state = startOrAppendBatch(
    createIdleBatchState(),
    selected,
    new Set(),
    BATCH_MAX_CONCURRENT,
    1000,
  ).nextState;

  // Launch first 5
  const launched = [];
  for (let i = 0; i < 5; i++) {
    const deq = dequeueNextBatchItem(state);
    assert.ok(deq.item);
    launched.push(deq.item);
    state = markBatchLaunchSuccess(deq.nextState, deq.item, 2000 + i * 100);
  }
  assert.equal(state.activeSlots.length, 5);
  assert.equal(state.queue.length, 1);
  assert.equal(computeAvailableLaunchSlots(state), 0);

  // At t=5000 (within 18s grace), even if /opened hasn't reflected profile 105 yet, do not drop it
  const openedPartial = new Set(['101', '102', '103', '104']);
  let rec = reconcileBatchWithOpenedIds(state, openedPartial, 5000, LAUNCH_GRACE_MS);
  state = rec.nextState;
  assert.equal(state.activeSlots.length, 5);
  assert.equal(computeAvailableLaunchSlots(state), 0);

  // At t=7000 all 5 are observed open
  const openedAllFive = new Set(['101', '102', '103', '104', '105']);
  state = reconcileBatchWithOpenedIds(state, openedAllFive, 7000, LAUNCH_GRACE_MS).nextState;
  assert.equal(state.activeSlots.every((s) => s.sawOpened), true);

  // At t=60000 extension closes profile 101 -> slot frees immediately, #6 (106) can launch!
  const afterCloseOne = new Set(['102', '103', '104', '105']);
  rec = reconcileBatchWithOpenedIds(state, afterCloseOne, 60000, LAUNCH_GRACE_MS);
  state = rec.nextState;
  assert.deepEqual(rec.newlyCompletedIds, ['101']);
  assert.equal(state.activeSlots.length, 4);
  assert.equal(computeAvailableLaunchSlots(state), 1);

  const sixth = dequeueNextBatchItem(state);
  assert.equal(sixth.item?.ix_profile_id, '106');
  state = markBatchLaunchSuccess(sixth.nextState, sixth.item, 61000);
  state = reconcileBatchWithOpenedIds(state, new Set(['102', '103', '104', '105', '106']), 63000).nextState;

  // All remaining close -> status transitions to completed
  state = reconcileBatchWithOpenedIds(state, new Set(), 120000).nextState;
  assert.equal(state.status, 'completed');
  assert.equal(state.completedIds.length, 6);
});

test('failed launches free the launching slot so remaining queued profiles continue', () => {
  const selected = makeProfiles(2);
  let state = startOrAppendBatch(createIdleBatchState(), selected, new Set(), 5, 1000).nextState;
  const first = dequeueNextBatchItem(state);
  state = markBatchLaunchFailed(first.nextState, first.item, 'Proxy offline', 2000);

  assert.equal(state.failedProfiles.length, 1);
  assert.equal(state.launchingIds.length, 0);
  assert.equal(state.status, 'running');
  assert.equal(computeAvailableLaunchSlots(state), 5);

  const second = dequeueNextBatchItem(state);
  state = markBatchLaunchSuccess(second.nextState, second.item, 3000);
  assert.equal(state.activeSlots.length, 1);

  // Stopping queue empties pending queue while keeping status stopped
  state = stopBatchQueueState(state, 4000);
  assert.equal(state.status, 'stopped');
  assert.equal(state.queue.length, 0);
});
