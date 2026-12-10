const test = require('node:test');
const assert = require('node:assert/strict');
const { getTaskDeadline } = require('./task-reminder-date');
const { createTaskReminderLedger } = require('./task-reminder-ledger');

class FakeTimestamp {
  constructor(milliseconds) {
    this.milliseconds = milliseconds;
  }

  toMillis() {
    return this.milliseconds;
  }

  static fromMillis(milliseconds) {
    return new FakeTimestamp(milliseconds);
  }

  static fromDate(date) {
    return new FakeTimestamp(date.getTime());
  }
}

class FakeFirestore {
  constructor() {
    this.documents = new Map();
    this.transactionQueue = Promise.resolve();
  }

  collection(collectionName) {
    return {
      doc: (id) => ({
        id,
        path: `${collectionName}/${id}`,
      }),
    };
  }

  async runTransaction(callback) {
    let release;
    const previous = this.transactionQueue;
    this.transactionQueue = new Promise((resolve) => {
      release = resolve;
    });
    await previous;

    const transaction = {
      get: async (ref) => {
        const data = this.documents.get(ref.path);
        return {
          exists: Boolean(data),
          get: (field) => data?.[field],
        };
      },
      set: (ref, data) => this.documents.set(ref.path, { ...data }),
      update: (ref, data) => {
        const current = this.documents.get(ref.path);
        const updated = { ...current };
        for (const [field, value] of Object.entries(data)) {
          if (value === FakeFirestore.DELETE) delete updated[field];
          else updated[field] = value;
        }
        this.documents.set(ref.path, updated);
      },
      delete: (ref) => this.documents.delete(ref.path),
    };

    try {
      return await callback(transaction);
    } finally {
      release();
    }
  }
}

FakeFirestore.DELETE = Symbol('delete');

function createLedger(db, now = () => Date.now()) {
  return createTaskReminderLedger({
    db,
    Timestamp: FakeTimestamp,
    FieldValue: {
      serverTimestamp: () => ({ serverTimestamp: true }),
      delete: () => FakeFirestore.DELETE,
    },
    now,
    createLeaseId: (() => {
      let nextId = 0;
      return () => `lease-${++nextId}`;
    })(),
  });
}

const task = {
  dueDate: '2026-12-10',
  dueTime: '09:00',
};

test('prevents overlapping claims and duplicate sends for the same deadline', async () => {
  const db = new FakeFirestore();
  const ledger = createLedger(db, () => Date.parse('2026-12-09T01:00:00Z'));
  const deadline = getTaskDeadline(task);

  const claims = await Promise.all([
    ledger.claim('student-1', 'task-1', task, deadline),
    ledger.claim('student-1', 'task-1', task, deadline),
  ]);
  const successfulClaims = claims.filter(Boolean);
  assert.equal(successfulClaims.length, 1);
  assert.equal(
    await ledger.claim('student-1', 'task-1', task, deadline),
    null,
  );

  await ledger.finish(successfulClaims[0], true);
  assert.equal(
    await ledger.claim('student-1', 'task-1', task, deadline),
    null,
  );
});

test('allows retry after a failed provider attempt releases its claim', async () => {
  const db = new FakeFirestore();
  const ledger = createLedger(db, () => Date.parse('2026-12-09T01:00:00Z'));
  const deadline = getTaskDeadline(task);
  const firstClaim = await ledger.claim('student-1', 'task-1', task, deadline);

  await ledger.finish(firstClaim, false);
  const retryClaim = await ledger.claim('student-1', 'task-1', task, deadline);

  assert.ok(retryClaim);
  assert.notEqual(retryClaim.leaseId, firstClaim.leaseId);
});

test('allows a new reminder claim when the deadline changes', async () => {
  const db = new FakeFirestore();
  const ledger = createLedger(db, () => Date.parse('2026-12-09T01:00:00Z'));
  const originalDeadline = getTaskDeadline(task);
  const originalClaim = await ledger.claim(
    'student-1',
    'task-1',
    task,
    originalDeadline,
  );
  await ledger.finish(originalClaim, true);

  const updatedTask = { ...task, dueTime: '10:00' };
  const updatedClaim = await ledger.claim(
    'student-1',
    'task-1',
    updatedTask,
    getTaskDeadline(updatedTask),
  );

  assert.ok(updatedClaim);
});
