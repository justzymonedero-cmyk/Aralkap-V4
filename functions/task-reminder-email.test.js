const test = require('node:test');
const assert = require('node:assert/strict');
const {
  REMINDER_SUBJECT,
  TASKS_PAGE_URL,
  buildTaskReminderEmail,
  sendClaimedTaskReminder,
} = require('./task-reminder-email');

test('builds a professional email with escaped task data and the production Tasks URL', () => {
  const message = buildTaskReminderEmail({
    firstName: 'Alex',
    task: {
      title: '<Final project>',
      category: 'School',
      priority: 'High',
      dueTime: '15:30',
    },
    deadline: new Date('2026-12-10T07:30:00Z'),
  });

  assert.equal(message.subject, REMINDER_SUBJECT);
  assert.match(message.html, /Hi Alex,/);
  assert.match(message.html, /&lt;Final project&gt;/);
  assert.match(message.html, /Category:<\/strong> School/);
  assert.match(message.html, /Priority:<\/strong> High/);
  assert.match(message.html, /Due time:<\/strong> 3:30 PM/);
  assert.match(message.html, new RegExp(TASKS_PAGE_URL.replaceAll('.', '\\.')));
  assert.match(message.text, /Due date:/);
  assert.match(message.text, /Due time: 3:30 PM/);
});

test('documents the default 9:00 AM deadline in date-only reminder email', () => {
  const message = buildTaskReminderEmail({
    task: {
      title: 'Read chapter',
      category: 'Study',
      priority: 'Normal',
      dueTime: '',
    },
    deadline: new Date('2026-12-10T01:00:00Z'),
  });

  assert.match(message.text, /9:00 AM \(default when no time is set\)/);
  assert.match(message.html, /9:00 AM \(default when no time is set\)/);
  assert.match(message.text, /Hi there,/);
});

test('marks sent only after the mocked provider accepts the email', async () => {
  const events = [];
  await sendClaimedTaskReminder({
    sendMail: async (message) => {
      events.push(['provider', message.subject]);
      return { accepted: ['student@example.test'] };
    },
    message: { subject: REMINDER_SUBJECT },
    recipient: 'student@example.test',
    claim: { id: 'claim' },
    finish: async (claim, sent) => {
      events.push(['finish', claim.id, sent]);
    },
  });

  assert.deepEqual(events, [
    ['provider', REMINDER_SUBJECT],
    ['finish', 'claim', true],
  ]);
});

test('releases a claim when mocked provider delivery fails or rejects recipient', async () => {
  for (const sendMail of [
    async () => {
      throw new Error('simulated provider failure');
    },
    async () => ({ accepted: [], rejected: ['student@example.test'] }),
  ]) {
    const finished = [];
    await assert.rejects(
      sendClaimedTaskReminder({
        sendMail,
        message: { subject: REMINDER_SUBJECT },
        recipient: 'student@example.test',
        claim: { id: 'claim' },
        finish: async (claim, sent) => finished.push([claim.id, sent]),
      }),
    );
    assert.deepEqual(finished, [['claim', false]]);
  }
});
