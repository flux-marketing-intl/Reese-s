import assert from 'node:assert/strict';
import { approvedQuestions, draftFirstMessage, parseProposals, renderDraft, type DraftJob } from './composer.ts';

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
  const draft = renderDraft(job, 'help with house cleaning', parseProposals([
    { key: 'type', purpose: 'quote', reason: 'Level of cleaning', ask: 'whether you want a regular clean or a deep clean' },
    { key: 'size', purpose: 'quote', reason: 'Crew time', ask: 'roughly how large the home is' },
  ]));
  assert.equal(
    draft,
    "Hi Sam! This is Jordan. I saw your post that you're looking for help with house cleaning. We'd be happy to help! Could you let us know whether you want a regular clean or a deep clean and roughly how large the home is so we can put together an estimate for you?",
  );
});

Deno.test('omits already answered questions and uses the team name as a fallback', () => {
  const draft = renderDraft({ ...job, post_text: '', sender_name: null }, 'help with house cleaning', []);
  assert.match(draft, /^Hi Sam! This is the Reese’s team\. I understand you're looking for/);
  assert.ok(!draft.includes('?'));
});

Deno.test('discards rejected questions even if the reviewer also approves them', () => {
  const proposals = parseProposals([
    { key: 'type', purpose: 'quote', reason: 'Level of cleaning', ask: 'whether you want regular or deep cleaning' },
    { key: 'size', purpose: 'quote', reason: 'Crew time', ask: 'roughly how large the home is' },
    { key: 'unknown', purpose: 'quote', reason: 'Generic count', ask: 'how many items need work' },
  ]);
  assert.deepEqual(approvedQuestions(proposals, {
    approved_ids: [1, 99, 2, 2], rejected: [{ id: 1, reason: 'answered' }],
  }).map(({ ask }) => ask), ['roughly how large the home is']);
});

Deno.test('uses one scheduling question only when there are no approved quote questions', () => {
  const proposals = parseProposals([
    { key: 'preferred-day', purpose: 'next_step', reason: 'Coordinate the cleaning', ask: 'when you’d like the cleaning done' },
    { key: 'size', purpose: 'quote', reason: 'Crew time', ask: 'roughly how large the home is' },
  ]);
  const bothApproved = approvedQuestions(proposals, { approved_ids: [1, 2], rejected: [] });
  assert.deepEqual(bothApproved, [proposals[1]]);
  const schedulingOnly = approvedQuestions(proposals, {
    approved_ids: [1, 2], rejected: [{ id: 2, reason: 'answered' }],
  });
  assert.match(
    renderDraft(job, 'help with house cleaning', schedulingOnly),
    /We'd be happy to help! Could you let us know when you’d like the cleaning done\?$/,
  );
  assert.deepEqual(approvedQuestions(proposals, {
    approved_ids: [1], rejected: [{ id: 1, reason: 'answered' }],
  }), []);
});

Deno.test('uses a missing quote detail found by the reviewer before a scheduling question', () => {
  const proposals = parseProposals([
    { key: 'day', purpose: 'next_step', reason: 'Coordinate the clean', ask: 'when you’d like the cleaning done' },
  ]);
  const review = {
    approved_ids: [1],
    rejected: [],
    fallback_question: {
      key: 'size', purpose: 'quote', reason: 'Crew time', ask: 'roughly how large the home is',
    },
  };
  assert.equal(approvedQuestions(proposals, review)[0].ask, 'roughly how large the home is');
  review.fallback_question.ask = 'whether you can send pictures of the home';
  assert.deepEqual(approvedQuestions(proposals, review), proposals);
});

Deno.test('checks open-ended proposals against job notes in a separate call', async () => {
  const originalFetch = globalThis.fetch;
  const captured: string[] = [];
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(String(options?.body));
    const facts = JSON.parse(body.messages[1].content);
    captured.push(body.response_format.json_schema.name);
    assert.equal(facts.job_notes, 'The replacement shower door is already on site.');
    const content = captured.length === 1 ? {
      job_phrase: 'install a shower door',
      questions: [
        { key: 'supply', purpose: 'quote', reason: 'Changes materials', ask: 'whether you already have the shower door' },
        { key: 'old-door', purpose: 'quote', reason: 'Changes removal labor', ask: 'whether an existing shower door needs to be removed' },
      ],
    } : {
      job_phrase: 'someone to install a shower door',
      approved_ids: [2], rejected: [{ id: 1, reason: 'answered', evidence: 'already on site' }],
    };
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }] });
  };
  try {
    const draft = await draftFirstMessage('fixture', {
      ...job, service: 'Handyman', post_text: 'Looking for shower door installation.',
      job_context: 'The replacement shower door is already on site.',
    });
    assert.deepEqual(captured, ['quote_message_plan', 'quote_message_review']);
    assert.match(draft, /looking for someone to install a shower door/);
    assert.match(draft, /whether an existing shower door needs to be removed/);
    assert.doesNotMatch(draft, /already have/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
