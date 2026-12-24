import assert from 'node:assert/strict';
import { quoteQuestions, selectQuoteQuestions } from './quote-questions.ts';

Deno.test('known quote details are excluded before Luna sees the menu', () => {
  const fence = quoteQuestions('Fencing', 'Install 240 feet of wood fencing.', 'Old fence already removed.');
  assert.deepEqual(fence.map(({ id }) => id), ['scope']);
  const heater = quoteQuestions('Plumbing', 'Replace a 50-gallon gas water heater.', 'Unit in garage.');
  assert.deepEqual(heater.map(({ id }) => id), ['scope']);
});

Deno.test('a specific job in the post can narrow a broad service', () => {
  const gutter = quoteQuestions('Handyman', 'Clean the gutters on a two-story home.', '');
  assert.deepEqual(gutter.map(({ id }) => id), ['scope', 'gutter_run']);
  const mounting = quoteQuestions('General handyman service', 'Mount a 65-inch TV.', '');
  assert.deepEqual(mounting.map(({ id }) => id), ['scope', 'tv_mount', 'tv_wall']);
});

Deno.test('only two catalog questions marked needed can be selected', () => {
  const paint = quoteQuestions('Painting', 'Looking for exterior painting.', '');
  const needed = (id: string) => ({ id, state: 'needed' });
  assert.deepEqual(
    selectQuoteQuestions(paint, [
      needed('outside_catalog'), needed('paint_prep'), needed('paint_extent'), needed('paint_surfaces'),
    ]),
    ['which surfaces you would like painted', 'roughly how large the area is'],
  );
  assert.deepEqual(
    selectQuoteQuestions(paint, [
      needed('paint_extent'), { id: 'paint_extent', state: 'answered' }, { id: 'paint_prep', state: 'uncertain' },
    ]),
    [],
  );
});

Deno.test('recognizes a narrow job and uses quote inputs for that job', () => {
  const charger = quoteQuestions('Electrician', 'Need help installing an EV charger.', 'Already bought the charger.');
  assert.ok(charger.some(({ id }) => id === 'ev_distance'));
  assert.ok(!charger.some(({ id }) => id === 'electrical_extent'));
  const vent = quoteQuestions('General handyman service', 'Need the dryer vent cleaned.', '');
  assert.ok(vent.some(({ id }) => id === 'vent_outlet'));
  assert.ok(!vent.some(({ id }) => id === 'repair_item'));
});

Deno.test('uses the CSV pair when both details are still needed', () => {
  const dryer = quoteQuestions('Dryer Repair', 'Need help repairing my dryer.', '');
  assert.deepEqual(
    selectQuoteQuestions(dryer, [
      { id: 'repair_item', state: 'needed' }, { id: 'repair_symptom', state: 'needed' },
    ], 'Dryer Repair'),
    ['what problem you are seeing with it', 'the make and model'],
  );
  assert.deepEqual(
    selectQuoteQuestions(dryer, [
      { id: 'repair_item', state: 'answered' }, { id: 'repair_symptom', state: 'needed' },
    ], 'Dryer Repair'),
    ['what problem you are seeing with it'],
  );
});

Deno.test('uncommon jobs get applicable quote criteria based on the kind of work', () => {
  const unusual = quoteQuestions('Custom railing fabrication', 'Need to build a railing for a ramp.', '');
  assert.ok(unusual.some(({ id }) => id === 'job_size'));
  assert.ok(unusual.some(({ id }) => id === 'job_materials'));
});
