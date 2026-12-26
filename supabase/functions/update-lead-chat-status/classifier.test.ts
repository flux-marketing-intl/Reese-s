import { classifyLeadChat, type ChatMessage } from './classifier.ts';

const sent_at = '2026-12-26T12:00:00Z';
const messages: ChatMessage[] = [
  { id: 'outbound', direction: 'outgoing', body: 'Do you still need a handyman?', has_attachment: false, sent_at },
  { id: 'reply', direction: 'incoming', body: 'How soon could they come?', has_attachment: false, sent_at },
];

Deno.test('classifies a current reply only with valid customer evidence', async () => {
  for (const [evidence, confidence, expected] of [
    ['reply', 0.93, 'Interested'],
    ['outbound', 0.93, 'review'],
    ['reply', 0.75, 'review'],
  ] as const) {
    const fakeFetch: typeof fetch = (_input, init) => {
      const body = JSON.parse(String(init?.body));
      if (body.model !== 'gpt-6-luna' || body.store !== false) throw new Error('Unexpected OpenAI settings');
      return Promise.resolve(Response.json({ choices: [{ finish_reason: 'stop', message: {
        content: JSON.stringify({ status: 'Interested', confidence, evidence }),
      } }] }));
    };
    const result = await classifyLeadChat('test-key', 'Handyman', messages, fakeFetch);
    if (result.status !== expected) throw new Error(`Expected ${expected}, received ${result.status}`);
  }
});

Deno.test('routes attachment-only replies to review without using OpenAI', async () => {
  const fakeFetch: typeof fetch = () => Promise.reject(new Error('OpenAI should not be called'));
  const result = await classifyLeadChat('test-key', 'Handyman', [messages[0], {
    ...messages[1], body: '', has_attachment: true,
  }], fakeFetch);
  if (result.status !== 'review') throw new Error(`Expected review, received ${result.status}`);
});
