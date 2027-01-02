import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractUsPhonesFromText, isIncompletePersonName } from '../supabase/functions/_shared/phone-extract.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('incomplete name helper flags single-letter last names like Kenny H.', () => {
  assert.equal(isIncompletePersonName('Kenny H.'), true);
  assert.equal(isIncompletePersonName('Adaeze'), true);
  assert.equal(isIncompletePersonName('Nate Draper'), false);
  assert.equal(extractUsPhonesFromText('Need door repair call 401-555-0182').length, 1);
  assert.equal(extractUsPhonesFromText('Need door repair today').length, 0);
});

test('ai-classifier defers Number Not Found move while active mm_run_id enrichment is pending', () => {
  const src = fs.readFileSync(path.join(ROOT, 'supabase/functions/_shared/ai-classifier.ts'), 'utf8');
  assert.match(src, /awaitingProfileCheck/);
  assert.match(src, /!awaitingProfileCheck\s*&&\s*\n\s*incompleteName\s*&&\s*\n\s*post\.section === 'All Posts'/);
});

test('ingest-raw-post moves incomplete-name Qualified post to Number Not Found only after profile check finds zero phones', () => {
  const src = fs.readFileSync(path.join(ROOT, 'supabase/functions/ingest-raw-post/index.ts'), 'utf8');
  assert.match(src, /import \{ extractUsPhonesFromText, isIncompletePersonName \} from '\.\.\/_shared\/phone-extract\.ts';/);
  assert.match(src, /if \(hasAnyPhone\) \{[\s\S]*movedBackToAllPosts = true;[\s\S]*\} else if \([\s\S]*existingRow\.section === 'All Posts' &&[\s\S]*isIncompletePersonName\(existingRow\.name\)[\s\S]*updatePatch\.section = 'Number Not Found'[\s\S]*movedToNumberNotFound = true/);
});
