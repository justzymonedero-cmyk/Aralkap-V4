const {
  DEFAULT_DUE_TIME,
  TIME_ZONE,
} = require('./task-reminder-date');

const TASKS_PAGE_URL = 'https://aralkap-c07de.web.app/Pages/tasks.html';
const REMINDER_SUBJECT = 'AralKap Reminder: Your task is due tomorrow';

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatDueDate(deadline) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    dateStyle: 'long',
  }).format(deadline);
}

function formatDueTime(task, deadline) {
  if (!task.dueTime) {
    return '9:00 AM (default when no time is set)';
  }
  return new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    hour: 'numeric',
    minute: '2-digit',
  }).format(deadline);
}

function buildTaskReminderEmail({ firstName, task, deadline }) {
  const greetingName = typeof firstName === 'string' ? firstName.trim() : '';
  const title = typeof task.title === 'string' && task.title.trim()
    ? task.title.trim()
    : 'Untitled task';
  const category = typeof task.category === 'string' && task.category.trim()
    ? task.category.trim()
    : 'Not specified';
  const priority = typeof task.priority === 'string' && task.priority.trim()
    ? task.priority.trim()
    : 'Not specified';
  const dueDate = formatDueDate(deadline);
  const dueTime = formatDueTime(task, deadline);
  const greeting = greetingName ? `Hi ${greetingName},` : 'Hi there,';

  return {
    subject: REMINDER_SUBJECT,
    text: [
      greeting,
      '',
      `This is a friendly reminder that "${title}" is approaching its deadline.`,
      `Category: ${category}`,
      `Priority: ${priority}`,
      `Due date: ${dueDate}`,
      `Due time: ${dueTime}`,
      '',
      `Review your task in AralKap: ${TASKS_PAGE_URL}`,
    ].join('\n'),
    html: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(REMINDER_SUBJECT)}</title>
  </head>
  <body style="margin:0;background:#f5f3fa;color:#071124;font-family:Arial,Helvetica,sans-serif;">
    <div style="max-width:600px;margin:0 auto;padding:24px 16px;">
      <div style="overflow:hidden;border:1px solid #e8e3f1;border-radius:16px;background:#ffffff;">
        <div style="padding:24px;background:#0E367C;color:#ffffff;font-size:20px;font-weight:700;">AralKap</div>
        <div style="padding:24px;">
          <h1 style="margin:0 0 16px;color:#092653;font-size:24px;line-height:1.3;">Your task is due tomorrow</h1>
          <p style="margin:0 0 20px;line-height:1.6;">${escapeHtml(greeting)} This is a friendly reminder that your task is approaching its deadline.</p>
          <div style="margin:0 0 24px;padding:18px;border:1px solid #e8e3f1;border-radius:12px;background:#faf9fc;">
            <p style="margin:0 0 12px;font-size:18px;font-weight:700;line-height:1.4;">${escapeHtml(title)}</p>
            <p style="margin:6px 0;line-height:1.5;"><strong>Category:</strong> ${escapeHtml(category)}</p>
            <p style="margin:6px 0;line-height:1.5;"><strong>Priority:</strong> ${escapeHtml(priority)}</p>
            <p style="margin:6px 0;line-height:1.5;"><strong>Due date:</strong> ${escapeHtml(dueDate)}</p>
            <p style="margin:6px 0;line-height:1.5;"><strong>Due time:</strong> ${escapeHtml(dueTime)}</p>
          </div>
          <p style="margin:0 0 24px;line-height:1.6;">Take a moment to review your plan and finish before the deadline.</p>
          <p style="margin:0;text-align:center;">
            <a href="${TASKS_PAGE_URL}" style="display:inline-block;padding:14px 22px;border-radius:10px;background:#0E367C;color:#ffffff;font-weight:700;text-decoration:none;">Open My Tasks</a>
          </p>
        </div>
        <div style="padding:16px 24px;border-top:1px solid #eeeaf4;color:#6b6678;font-size:12px;line-height:1.5;">This reminder was sent by AralKap. Please sign in to manage your tasks.</div>
      </div>
    </div>
  </body>
</html>`,
  };
}

function wasAcceptedByProvider(info, recipient) {
  return Array.isArray(info?.accepted) && info.accepted.some((address) => {
    const acceptedAddress = typeof address === 'string'
      ? address
      : address?.address;
    return typeof acceptedAddress === 'string'
      && acceptedAddress.toLowerCase() === recipient.toLowerCase();
  });
}

async function sendClaimedTaskReminder({
  sendMail,
  message,
  recipient,
  claim,
  finish,
}) {
  try {
    const info = await sendMail(message);
    if (!wasAcceptedByProvider(info, recipient)) {
      throw new Error('The email provider did not accept the reminder recipient.');
    }
  } catch (error) {
    await finish(claim, false);
    throw error;
  }

  await finish(claim, true);
}

module.exports = {
  REMINDER_SUBJECT,
  TASKS_PAGE_URL,
  buildTaskReminderEmail,
  sendClaimedTaskReminder,
};
