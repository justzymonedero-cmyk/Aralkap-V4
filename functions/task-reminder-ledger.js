const { randomUUID } = require('node:crypto');
const { getTaskReminderId } = require('./task-reminder-date');

const REMINDER_LEASE_MILLISECONDS = 15 * 60 * 1000;

function createTaskReminderLedger({
  db,
  FieldValue,
  Timestamp,
  now = () => Date.now(),
  createLeaseId = randomUUID,
}) {
  async function claim(uid, taskId, task, deadline) {
    const reminderId = getTaskReminderId(uid, taskId, deadline);
    const reminderRef = db.collection('taskReminderLogs').doc(reminderId);
    const leaseId = createLeaseId();
    const claimed = await db.runTransaction(async (transaction) => {
      const existing = await transaction.get(reminderRef);
      if (existing.exists) {
        if (existing.get('status') === 'sent') return false;
        const startedAt = existing.get('startedAt');
        if (
          existing.get('status') === 'processing'
          && startedAt instanceof Timestamp
          && now() - startedAt.toMillis() < REMINDER_LEASE_MILLISECONDS
        ) {
          return false;
        }
      }

      transaction.set(reminderRef, {
        uid,
        taskId,
        dueDate: task.dueDate,
        dueTime: task.dueTime || '',
        deadlineAt: Timestamp.fromDate(deadline),
        status: 'processing',
        leaseId,
        startedAt: Timestamp.fromMillis(now()),
      });
      return true;
    });

    return claimed ? { reminderRef, leaseId } : null;
  }

  async function finish(claim, sent) {
    await db.runTransaction(async (transaction) => {
      const reminder = await transaction.get(claim.reminderRef);
      if (!reminder.exists || reminder.get('leaseId') !== claim.leaseId) return;
      if (sent) {
        transaction.update(claim.reminderRef, {
          status: 'sent',
          sentAt: FieldValue.serverTimestamp(),
          leaseId: FieldValue.delete(),
        });
      } else {
        transaction.delete(claim.reminderRef);
      }
    });
  }

  return { claim, finish };
}

module.exports = {
  REMINDER_LEASE_MILLISECONDS,
  createTaskReminderLedger,
};
