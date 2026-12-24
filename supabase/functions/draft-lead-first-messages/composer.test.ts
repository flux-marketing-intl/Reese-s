import assert from 'node:assert/strict';
import { renderDraft, type DraftJob } from './composer.ts';
import { quoteQuestions } from './quote-questions.ts';

const job: DraftJob = {
  lead_id: 1,
  claim_token: '',
  context_version: '',
  customer_name: 'Sam Example',
  sender_name: 'Jordan Example',
  service: 'House Cleaning',
  area: 'Austin',
  post_text: 'Looking for a cleaner for my house.',
  job_context: '',
};

Deno.test('uses the team’s template with two quote details in one sentence', () => {
  const draft = renderDraft(job, {
    job_phrase: 'help with house cleaning',
    assessments: [
      { id: 'clean_type', state: 'needed' },
      { id: 'clean_size', state: 'needed' },
    ],
  }, quoteQuestions(job.service, job.post_text, job.job_context));
  assert.equal(
    draft,
    "Hi Sam! This is Jordan. I saw your post that you're looking for help with house cleaning. We'd be happy to help! Could you let us know whether you want a regular clean or a deep clean and roughly how large the home is so we can put together an estimate for you?",
  );
});

Deno.test('omits already answered questions and uses the team name as a fallback', () => {
  const draft = renderDraft({ ...job, post_text: '', sender_name: null }, {
    job_phrase: 'help with house cleaning',
    assessments: [{ id: 'clean_size', state: 'answered' }],
  }, quoteQuestions(job.service, job.post_text, job.job_context));
  assert.match(draft, /^Hi Sam! This is the Reese’s team\. I understand you're looking for/);
  assert.ok(!draft.includes('?'));
});
