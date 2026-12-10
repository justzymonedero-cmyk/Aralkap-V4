const { createHash } = require('node:crypto');

const TIME_ZONE = 'Asia/Manila';
const DAY_IN_MILLISECONDS = 24 * 60 * 60 * 1000;
const DEFAULT_DUE_TIME = '09:00';

function getManilaDateParts(date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const value = (type) => parts.find((item) => item.type === type).value;
  return {
    year: Number(value('year')),
    month: Number(value('month')),
    day: Number(value('day')),
  };
}

function toDateString({ year, month, day }) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function getTodayManilaDate(now = new Date()) {
  return toDateString(getManilaDateParts(now));
}

function getTomorrowManilaDate(now = new Date()) {
  const { year, month, day } = getManilaDateParts(now);
  const tomorrow = new Date(Date.UTC(year, month - 1, day + 1));
  return toDateString({
    year: tomorrow.getUTCFullYear(),
    month: tomorrow.getUTCMonth() + 1,
    day: tomorrow.getUTCDate(),
  });
}

function getTaskDeadline(task) {
  if (!task || typeof task.dueDate !== 'string') return null;
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(task.dueDate);
  if (!dateMatch) return null;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const [defaultHour, defaultMinute] = DEFAULT_DUE_TIME.split(':').map(Number);
  let hour = defaultHour;
  let minute = defaultMinute;

  if (task.dueTime !== undefined && task.dueTime !== null && task.dueTime !== '') {
    if (typeof task.dueTime !== 'string') return null;
    const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(task.dueTime);
    if (!timeMatch) return null;
    hour = Number(timeMatch[1]);
    minute = Number(timeMatch[2]);
  }

  const localDateAsUtc = new Date(0);
  localDateAsUtc.setUTCFullYear(year, month - 1, day);
  localDateAsUtc.setUTCHours(hour, minute, 0, 0);
  if (
    localDateAsUtc.getUTCFullYear() !== year
    || localDateAsUtc.getUTCMonth() + 1 !== month
    || localDateAsUtc.getUTCDate() !== day
  ) {
    return null;
  }

  const manilaParts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(localDateAsUtc);
  const value = (type) => Number(manilaParts.find((item) => item.type === type).value);
  const manilaWallTimeAsUtc = Date.UTC(
    value('year'),
    value('month') - 1,
    value('day'),
    value('hour'),
    value('minute'),
  );
  const offset = manilaWallTimeAsUtc - localDateAsUtc.getTime();
  return new Date(localDateAsUtc.getTime() - offset);
}

function isTaskReminderEligible(task, now = new Date()) {
  if (task?.status !== 'To Do' || task.completed === true) return false;
  const deadline = getTaskDeadline(task);
  const nowMilliseconds = now instanceof Date ? now.getTime() : Number.NaN;
  if (!deadline || !Number.isFinite(nowMilliseconds)) return false;
  const remaining = deadline.getTime() - nowMilliseconds;
  return remaining > 0 && remaining <= DAY_IN_MILLISECONDS;
}

function getTaskReminderId(uid, taskId, deadline) {
  if (
    typeof uid !== 'string'
    || !uid
    || typeof taskId !== 'string'
    || !taskId
    || !(deadline instanceof Date)
    || Number.isNaN(deadline.getTime())
  ) {
    throw new TypeError('A valid user, task, and deadline are required.');
  }
  return createHash('sha256')
    .update(`${uid}/${taskId}/${deadline.toISOString()}`)
    .digest('hex');
}

module.exports = {
  DAY_IN_MILLISECONDS,
  DEFAULT_DUE_TIME,
  TIME_ZONE,
  getTaskDeadline,
  getTaskReminderId,
  getTodayManilaDate,
  getTomorrowManilaDate,
  isTaskReminderEligible,
};
