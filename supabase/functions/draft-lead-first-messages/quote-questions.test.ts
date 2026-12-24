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
    ['Which surfaces would you like painted?', 'About how large is the area that needs painting?'],
  );
  assert.deepEqual(
    selectQuoteQuestions(paint, [
      needed('paint_extent'), { id: 'paint_extent', state: 'answered' }, { id: 'paint_prep', state: 'uncertain' },
    ]),
    [],
  );
});
