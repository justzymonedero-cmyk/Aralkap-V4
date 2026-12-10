const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DAY_IN_MILLISECONDS,
  getTaskDeadline,
  getTaskReminderId,
  getTodayManilaDate,
  getTomorrowManilaDate,
  isTaskReminderEligible,
} = require('./task-reminder-date');

const task = {
  dueDate: '2026-12-10',
  dueTime: '08:00',
  status: 'To Do',
  completed: false,
};

test('is eligible when the deadline is exactly 24 hours away', () => {
  assert.equal(
    isTaskReminderEligible(task, new Date('2026-12-09T00:00:00Z')),
    true,
  );
});

test('is eligible when less than 24 hours remain', () => {
  assert.equal(
    isTaskReminderEligible(
      { ...task, dueTime: '07:59' },
      new Date('2026-12-09T00:00:00Z'),
    ),
    true,
  );
});

test('is not eligible when more than 24 hours remain', () => {
  assert.equal(
    isTaskReminderEligible(
      { ...task, dueTime: '08:01' },
      new Date('2026-12-09T00:00:00Z'),
    ),
    false,
  );
});

test('uses 9:00 AM Asia/Manila for a task with no dueTime', () => {
  const deadline = getTaskDeadline({
    dueDate: '2026-12-10',
    dueTime: '',
  });
  assert.equal(deadline.toISOString(), '2026-12-10T01:00:00.000Z');
  assert.equal(
    isTaskReminderEligible(
      { ...task, dueTime: '' },
      new Date('2026-12-09T01:00:00Z'),
    ),
    true,
  );
});

test('does not send for completed tasks', () => {
  assert.equal(
    isTaskReminderEligible(
      { ...task, completed: true },
      new Date('2026-12-09T00:00:00Z'),
    ),
    false,
  );
  assert.equal(
    isTaskReminderEligible(
      { ...task, status: 'Completed' },
      new Date('2026-12-09T00:00:00Z'),
    ),
    false,
  );
});

test('does not send for overdue tasks', () => {
  assert.equal(
    isTaskReminderEligible(
      { ...task, dueDate: '2026-12-08' },
      new Date('2026-12-09T00:00:00Z'),
    ),
    false,
  );
});

test('does not send when dueDate is missing or malformed', () => {
  assert.equal(
    isTaskReminderEligible(
      { ...task, dueDate: undefined },
      new Date('2026-12-09T00:00:00Z'),
    ),
    false,
  );
  assert.equal(getTaskDeadline({ dueDate: '2026-02-30', dueTime: '' }), null);
});

test('keeps reminder identity stable for a deadline and changes it when updated', () => {
  const originalDeadline = getTaskDeadline(task);
  const updatedDeadline = getTaskDeadline({ ...task, dueTime: '08:30' });
  const originalId = getTaskReminderId('student-1', 'task-1', originalDeadline);

  assert.equal(
    getTaskReminderId('student-1', 'task-1', originalDeadline),
    originalId,
  );
  assert.notEqual(
    getTaskReminderId('student-1', 'task-1', updatedDeadline),
    originalId,
  );
});

test('uses Asia/Manila calendar days across midnight', () => {
  const beforeMidnight = new Date('2026-12-08T15:59:00Z');
  const afterMidnight = new Date('2026-12-08T16:00:00Z');
  assert.equal(getTodayManilaDate(beforeMidnight), '2026-12-08');
  assert.equal(getTomorrowManilaDate(beforeMidnight), '2026-12-09');
  assert.equal(getTodayManilaDate(afterMidnight), '2026-12-09');
  assert.equal(getTomorrowManilaDate(afterMidnight), '2026-12-10');
});

test('the reminder window is exactly 24 hours and closes at the deadline', () => {
  assert.equal(DAY_IN_MILLISECONDS, 24 * 60 * 60 * 1000);
  assert.equal(
    isTaskReminderEligible(task, new Date('2026-12-10T00:00:00Z')),
    false,
  );
});

test('rejects invalid dueTime instead of guessing a deadline', () => {
  assert.equal(
    getTaskDeadline({ dueDate: '2026-12-10', dueTime: '25:00' }),
    null,
  );
});
