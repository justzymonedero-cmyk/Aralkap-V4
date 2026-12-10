const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { defineSecret } = require('firebase-functions/params');
const functionsV1 = require('firebase-functions/v1');
const nodemailer = require('nodemailer');
const {
  getTaskDeadline,
  getTodayManilaDate,
  getTomorrowManilaDate,
  isTaskReminderEligible,
} = require('./task-reminder-date');
const { createTaskReminderLedger } = require('./task-reminder-ledger');
const {
  buildTaskReminderEmail,
  sendClaimedTaskReminder,
} = require('./task-reminder-email');

initializeApp();
const auth = getAuth();
const db = getFirestore();
const roles = new Set(['admin', 'super_admin']);
const taskEmailSmtpHost = defineSecret('TASK_EMAIL_SMTP_HOST');
const taskEmailSmtpPort = defineSecret('TASK_EMAIL_SMTP_PORT');
const taskEmailSmtpUser = defineSecret('TASK_EMAIL_SMTP_USER');
const taskEmailSmtpPassword = defineSecret('TASK_EMAIL_SMTP_PASSWORD');
const taskEmailFrom = defineSecret('TASK_EMAIL_FROM');
const taskReminderLedger = createTaskReminderLedger({
  db,
  FieldValue,
  Timestamp,
});

exports.getStudentCount = onCall({ region: 'us-central1' }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in with an administrator account first.');
  }
  const caller = await auth.getUser(request.auth.uid);
  if (!roles.has(caller.customClaims?.role)) {
    throw new HttpsError('permission-denied', 'Administrator access is required.');
  }
  let total = 0;
  let pageToken;
  do {
    const page = await auth.listUsers(1000, pageToken);
    const studentsWithProfiles = page.users.filter((user) => {
      const role = user.customClaims?.role;
      return role === 'student' || role == null;
    });

    for (let index = 0; index < studentsWithProfiles.length; index += 500) {
      const profileRefs = studentsWithProfiles
        .slice(index, index + 500)
        .map((user) => db.doc(`users/${user.uid}`));
      const profiles = await db.getAll(...profileRefs);
      total += profiles.filter((profile) => profile.exists).length;
    }

    pageToken = page.pageToken;
  } while (pageToken);

  return { total };
});

exports.getFeedbackIdentities = onCall({ region: 'us-central1' }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in with an administrator account first.');
  }
  const caller = await auth.getUser(request.auth.uid);
  if (!roles.has(caller.customClaims?.role)) {
    throw new HttpsError('permission-denied', 'Administrator access is required.');
  }

  const feedbackIds = request.data?.feedbackIds;
  if (!Array.isArray(feedbackIds)
      || feedbackIds.length > 100
      || feedbackIds.some((id) => !validString(id, 128) || id.includes('/'))) {
    throw new HttpsError('invalid-argument', 'Provide up to 100 valid feedback document IDs.');
  }

  const uniqueFeedbackIds = [...new Set(feedbackIds)];
  const feedbackSnapshots = uniqueFeedbackIds.length
    ? await db.getAll(...uniqueFeedbackIds.map((id) => db.collection('feedback').doc(id)))
    : [];
  const studentUids = [...new Set(feedbackSnapshots
    .filter((snapshot) => snapshot.exists)
    .map((snapshot) => snapshot.get('uid'))
    .filter((uid) => validString(uid, 128) && !uid.includes('/')))];

  const [profileSnapshots, authUsers] = studentUids.length
    ? await Promise.all([
      db.getAll(...studentUids.map((uid) => db.collection('users').doc(uid))),
      auth.getUsers(studentUids.map((uid) => ({ uid }))),
    ])
    : [[], { users: [] }];
  const profilesByUid = new Map(studentUids.map((uid, index) => [
    uid,
    profileSnapshots[index].exists ? profileSnapshots[index].data() : {},
  ]));
  const authUsersByUid = new Map(authUsers.users.map((user) => [user.uid, user]));

  const identities = feedbackSnapshots.flatMap((snapshot) => {
    if (!snapshot.exists) return [];
    const uid = snapshot.get('uid');
    if (!validString(uid, 128) || uid.includes('/')) return [];

    const profile = profilesByUid.get(uid) || {};
    const account = authUsersByUid.get(uid);
    const name = [profile.fullName, profile.name]
      .find((value) => validString(value, 120)) || '';
    const email = account?.email || (validString(profile.email, 254) ? profile.email : '');
    return [{
      feedbackId: snapshot.id,
      uid,
      name: name || 'Student profile unavailable',
      email: email || 'Email unavailable',
    }];
  });

  return { identities };
});

// Newly created Firebase Auth users receive the least-privileged role on the backend.
exports.assignDefaultStudentRole = functionsV1.auth.user().onCreate(async (user) => {
  const current = await auth.getUser(user.uid);
  if (current.customClaims?.role) return;
  await auth.setCustomUserClaims(user.uid, { ...(current.customClaims || {}), role: 'student' });
});

async function requireSuperAdmin(request) {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in with a Super Admin account first.');
  }
  const caller = await auth.getUser(request.auth.uid);
  if (caller.customClaims?.role !== 'super_admin') {
    throw new HttpsError('permission-denied', 'Super Admin access is required.');
  }
  return caller;
}

function validString(value, maxLength) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength;
}

exports.listStudents = onCall({ region: 'us-central1' }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in with an administrator account first.');
  }
  const caller = await auth.getUser(request.auth.uid);
  if (!roles.has(caller.customClaims?.role)) {
    throw new HttpsError('permission-denied', 'Administrator access is required.');
  }

  const { pageSize = 50, pageToken } = request.data || {};
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100
      || (pageToken != null && (typeof pageToken !== 'string' || pageToken.length > 4096))) {
    throw new HttpsError('invalid-argument', 'Provide a page size from 1 to 100 and a valid page token.');
  }

  const page = await auth.listUsers(pageSize, pageToken || undefined);
  const studentAccounts = page.users.filter((user) => {
    const role = user.customClaims?.role;
    return role === 'student' || role == null;
  });
  const profiles = studentAccounts.length
    ? await db.getAll(...studentAccounts.map((user) => db.doc(`users/${user.uid}`)))
    : [];
  const students = studentAccounts.flatMap((user, index) => {
    const profileSnapshot = profiles[index];
    if (!profileSnapshot.exists) return [];
    const profile = profileSnapshot.data();
    const fullName = [profile.fullName, profile.name]
      .find((value) => typeof value === 'string' && value.trim()) || '';
    const course = [profile.course, profile.courseName, profile.program, profile.courseStrand]
      .find((value) => typeof value === 'string' && value.trim()) || '';
    const yearLevel = [profile.yearLevel, profile.collegeLevel, profile.year]
      .find((value) => typeof value === 'string' && value.trim()) || '';
    return [{
      uid: user.uid,
      fullName,
      email: user.email || '',
      course,
      yearLevel,
      createdAt: user.metadata.creationTime || null,
      profileComplete: profile.studentInformationComplete === true,
    }];
  });

  return { students, nextPageToken: page.pageToken || null };
});

async function ensureAdministratorProfile(user) {
  if (!validString(user.email, 254)) {
    throw new HttpsError('failed-precondition', 'An administrator account must have a valid email address.');
  }

  const profileRef = db.doc(`users/${user.uid}`);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(profileRef);
    const existing = snapshot.exists ? snapshot.data() : {};
    const authDisplayName = validString(user.displayName, 120) ? user.displayName.trim() : '';
    const emailName = user.email.split('@')[0].slice(0, 120);
    const fullName = validString(existing.fullName, 120)
      ? existing.fullName
      : authDisplayName || emailName;
    const profilePicture = existing.profilePicture === null
      || validString(existing.profilePicture, 2048)
      ? existing.profilePicture
      : (validString(user.photoURL, 2048) ? user.photoURL : null);
    const phoneNumber = existing.phoneNumber === null
      || validString(existing.phoneNumber, 32)
      ? existing.phoneNumber
      : (validString(user.phoneNumber, 32) ? user.phoneNumber : null);
    const department = existing.department === null
      || typeof existing.department === 'string' && existing.department.length <= 120
      ? existing.department
      : null;
    const position = existing.position === null
      || typeof existing.position === 'string' && existing.position.length <= 120
      ? existing.position
      : null;
    const creationDate = new Date(user.metadata.creationTime);
    const createdAt = existing.createdAt instanceof Timestamp
      ? existing.createdAt
      : Number.isNaN(creationDate.getTime()) ? Timestamp.now() : Timestamp.fromDate(creationDate);
    const profile = {
      fullName,
      email: user.email,
      profilePicture,
      phoneNumber,
      department,
      position,
      createdAt,
    };
    const missingProfileFields = !snapshot.exists || [
      'fullName', 'email', 'profilePicture', 'phoneNumber', 'department', 'position', 'createdAt',
    ].some((field) => !Object.prototype.hasOwnProperty.call(existing, field))
      || !validString(existing.fullName, 120)
      || !validString(existing.email, 254)
      || !(existing.createdAt instanceof Timestamp);

    if (Object.entries(profile).some(([field, value]) => existing[field] !== value)) {
      transaction.set(profileRef, profile, { merge: true });
    }
    return { profile: { ...existing, ...profile }, missingProfileFields };
  });
}

exports.ensureAdministratorProfile = onCall({ region: 'us-central1' }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in with an administrator account first.');
  }
  const user = await auth.getUser(request.auth.uid);
  if (!roles.has(user.customClaims?.role)) {
    throw new HttpsError('permission-denied', 'Administrator access is required.');
  }
  const result = await ensureAdministratorProfile(user);
  return { success: true, missingProfileFields: result.missingProfileFields };
});

exports.setAdministratorRole = onCall({ region: 'us-central1' }, async (request) => {
  await requireSuperAdmin(request);
  const { email, role } = request.data || {};
  if (typeof email !== 'string' || !email.includes('@') || role !== 'remove') {
    throw new HttpsError('invalid-argument', 'This operation only removes Admin access. Use application review to grant Admin access.');
  }
  let target;
  try { target = await auth.getUserByEmail(email.trim().toLowerCase()); }
  catch { throw new HttpsError('not-found', 'No registered account was found for that email.'); }
  if (target.uid === request.auth.uid) {
    throw new HttpsError('failed-precondition', 'You cannot change your own administrator role.');
  }
  if (target.customClaims?.role === 'super_admin') {
    throw new HttpsError('failed-precondition', 'Super Admin accounts cannot be changed by this operation.');
  }
  const claims = { ...(target.customClaims || {}) };
  claims.role = 'student';
  await auth.setCustomUserClaims(target.uid, claims);
  await db.collection('adminAudit').add({
    actorUid: request.auth.uid, actorEmail: request.auth.token.email || null,
    targetUid: target.uid, targetEmail: target.email || null,
    action: 'remove_admin',
    createdAt: FieldValue.serverTimestamp(),
  });
  return { success: true };
});

exports.submitAdminRequest = onCall({ region: 'us-central1' }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in with an AralKap student account first.');
  }
  const reason = request.data?.reason;
  if (typeof reason !== 'string' || reason.trim().length < 20 || reason.trim().length > 2000) {
    throw new HttpsError('invalid-argument', 'Your application reason must be between 20 and 2,000 characters.');
  }

  let applicant;
  try { applicant = await auth.getUser(request.auth.uid); }
  catch { throw new HttpsError('not-found', 'The signed-in AralKap account could not be found.'); }
  const role = applicant.customClaims?.role;
  if (role && role !== 'student') {
    throw new HttpsError('failed-precondition', 'Only student accounts can request Admin access.');
  }
  if (typeof applicant.email !== 'string' || !applicant.email.length || applicant.email.length > 254) {
    throw new HttpsError('failed-precondition', 'Your account needs a valid email address to apply.');
  }

  const profile = await db.doc(`users/${applicant.uid}`).get();
  if (!profile.exists) {
    throw new HttpsError('failed-precondition', 'Complete your AralKap student profile before applying for Admin access.');
  }
  const profileName = profile.get('fullName');
  const displayName = typeof applicant.displayName === 'string' && applicant.displayName
    ? applicant.displayName
    : typeof profileName === 'string' ? profileName : '';
  if (displayName.length > 120) {
    throw new HttpsError('failed-precondition', 'Your account display name is too long to submit.');
  }

  const requestRef = db.collection('adminRequests').doc(applicant.uid);
  await db.runTransaction(async (transaction) => {
    const existing = await transaction.get(requestRef);
    if (existing.exists && existing.get('status') !== 'rejected') {
      throw new HttpsError('already-exists', 'An application has already been submitted for this account.');
    }
    const application = {
      applicantUid: applicant.uid,
      email: applicant.email,
      displayName,
      reason: reason.trim(),
      status: 'pending',
      createdAt: FieldValue.serverTimestamp(),
      reviewedAt: null,
      reviewedByUid: null,
    };
    if (existing.exists) transaction.set(requestRef, application);
    else transaction.create(requestRef, application);
  });
  return { success: true };
});

function timestampToIso(value) {
  const date = value?.toDate ? value.toDate() : value instanceof Date ? value : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
}

exports.getAdminRequestStatus = onCall({ region: 'us-central1' }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in with your AralKap account first.');
  }
  const applicant = await auth.getUser(request.auth.uid);
  const role = applicant.customClaims?.role;
  if (role && role !== 'student') {
    throw new HttpsError('failed-precondition', 'Only student accounts can view an access request.');
  }

  const requestSnapshot = await db.doc(`adminRequests/${applicant.uid}`).get();
  if (!requestSnapshot.exists) return { request: null };
  const data = requestSnapshot.data();
  if (data.applicantUid !== applicant.uid) {
    throw new HttpsError('data-loss', 'The application record does not match its document ID.');
  }
  return {
    request: {
      applicantUid: data.applicantUid,
      email: data.email,
      displayName: data.displayName,
      reason: data.reason,
      status: data.status,
      createdAt: timestampToIso(data.createdAt),
      reviewedAt: timestampToIso(data.reviewedAt),
      reviewedByUid: data.reviewedByUid || null,
    },
  };
});

exports.listAdminRequests = onCall({ region: 'us-central1' }, async (request) => {
  await requireSuperAdmin(request);
  const snapshot = await db.collection('adminRequests').get();
  const requests = snapshot.docs.map((document) => {
    const data = document.data();
    if (data.applicantUid !== document.id) {
      throw new HttpsError('data-loss', 'An application document ID does not match its applicant UID.');
    }
    return {
      applicantUid: data.applicantUid,
      email: data.email,
      displayName: data.displayName,
      reason: data.reason,
      status: data.status,
      createdAt: timestampToIso(data.createdAt),
      reviewedAt: timestampToIso(data.reviewedAt),
      reviewedByUid: data.reviewedByUid || null,
    };
  });
  return { requests };
});

exports.reviewAdminRequest = onCall({ region: 'us-central1' }, async (request) => {
  await requireSuperAdmin(request);
  const { applicantUid, decision } = request.data || {};
  if (typeof applicantUid !== 'string' || !applicantUid.length || applicantUid.length > 128
      || !['approved', 'rejected'].includes(decision)) {
    throw new HttpsError('invalid-argument', 'Provide an applicant UID and an approved/rejected decision.');
  }

  let applicant;
  try { applicant = await auth.getUser(applicantUid); }
  catch { throw new HttpsError('not-found', 'The applicant account could not be found.'); }
  if (applicant.customClaims?.role === 'super_admin') {
    throw new HttpsError('failed-precondition', 'A Super Admin account cannot be reviewed as an applicant.');
  }

  const requestRef = db.collection('adminRequests').doc(applicantUid);
  const auditRef = db.collection('adminAudit').doc();
  await db.runTransaction(async (transaction) => {
    const application = await transaction.get(requestRef);
    if (!application.exists || application.get('applicantUid') !== applicantUid) {
      throw new HttpsError('not-found', 'The Admin access request could not be found.');
    }
    if (application.get('status') !== 'pending') {
      throw new HttpsError('failed-precondition', 'This application has already been reviewed.');
    }
    transaction.update(requestRef, {
      status: decision,
      reviewedAt: FieldValue.serverTimestamp(),
      reviewedByUid: request.auth.uid,
    });
    transaction.set(auditRef, {
      actorUid: request.auth.uid,
      actorEmail: request.auth.token.email || null,
      targetUid: applicantUid,
      targetEmail: applicant.email || null,
      action: decision === 'approved' ? 'grant_admin' : 'reject_admin_request',
      createdAt: FieldValue.serverTimestamp(),
    });
  });

  if (decision === 'approved') {
    try {
      await ensureAdministratorProfile(applicant);
      await auth.setCustomUserClaims(applicantUid, { ...(applicant.customClaims || {}), role: 'admin' });
    } catch (error) {
      await db.runTransaction(async (transaction) => {
        const application = await transaction.get(requestRef);
        if (application.exists && application.get('status') === 'approved'
            && application.get('reviewedByUid') === request.auth.uid) {
          transaction.update(requestRef, { status: 'pending', reviewedAt: null, reviewedByUid: null });
          transaction.delete(auditRef);
        }
      });
      throw new HttpsError('internal', `Could not grant Admin access: ${error.message}`);
    }
  }
  return { success: true, status: decision };
});

exports.listAdministrators = onCall({ region: 'us-central1' }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in with a Super Admin account first.');
  }
  const caller = await auth.getUser(request.auth.uid);
  if (caller.customClaims?.role !== 'super_admin') {
    throw new HttpsError('permission-denied', 'Super Admin access is required.');
  }
  const administratorAccounts = [];
  let pageToken;
  do {
    const page = await auth.listUsers(1000, pageToken);
    for (const user of page.users) {
      const role = user.customClaims?.role;
      if (role === 'admin' || role === 'super_admin') administratorAccounts.push({ user, role });
    }
    pageToken = page.pageToken;
  } while (pageToken);

  const administrators = await Promise.all(administratorAccounts.map(async ({ user, role }) => {
    const { profile, missingProfileFields } = await ensureAdministratorProfile(user);
    return {
      uid: user.uid,
      fullName: profile.fullName,
      email: user.email,
      role,
      profilePicture: profile.profilePicture || null,
      department: profile.department,
      position: profile.position,
      createdAt: user.metadata.creationTime || null,
      accountStatus: user.disabled ? 'disabled' : 'active',
      missingProfileFields,
    };
  }));
  return { administrators };
});

exports.setMaintenanceMode = onCall({ region: 'us-central1' }, async (request) => {
  await requireSuperAdmin(request);
  const { enabled, message = '' } = request.data || {};
  if (typeof enabled !== 'boolean' || typeof message !== 'string' || message.length > 500) {
    throw new HttpsError('invalid-argument', 'A boolean enabled value and message up to 500 characters are required.');
  }
  await db.doc('settings/maintenance').set({ enabled, message: message.trim(), updatedAt: FieldValue.serverTimestamp(), updatedBy: request.auth.uid }, { merge: true });
  return { success: true };
});

exports.sendTaskDueTomorrowEmails = onSchedule({
  schedule: 'every 15 minutes',
  timeZone: 'Asia/Manila',
  region: 'us-central1',
  maxInstances: 1,
  concurrency: 1,
  timeoutSeconds: 540,
  retryCount: 3,
  minBackoffSeconds: 60,
  secrets: [
    taskEmailSmtpHost,
    taskEmailSmtpPort,
    taskEmailSmtpUser,
    taskEmailSmtpPassword,
    taskEmailFrom,
  ],
}, async () => {
  const host = taskEmailSmtpHost.value().trim();
  const port = Number(taskEmailSmtpPort.value());
  const username = taskEmailSmtpUser.value().trim();
  const password = taskEmailSmtpPassword.value();
  const from = taskEmailFrom.value().trim();
  if (!host || ![465, 587].includes(port) || !username || !password || !from) {
    throw new Error('Task reminder SMTP secrets are missing or invalid.');
  }

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user: username, pass: password },
    connectionTimeout: 30_000,
    greetingTimeout: 30_000,
    socketTimeout: 120_000,
  });
  const now = new Date();
  const dueDates = [...new Set([
    getTodayManilaDate(now),
    getTomorrowManilaDate(now),
  ])];
  let scanned = 0;
  let sent = 0;
  let failed = 0;
  const userPromises = new Map();
  const profilePromises = new Map();

  for (const dueDate of dueDates) {
    let lastDocument = null;
    while (true) {
      let taskQuery = db.collectionGroup('tasks')
        .where('dueDate', '==', dueDate)
        .where('status', '==', 'To Do')
        .limit(100);
      if (lastDocument) taskQuery = taskQuery.startAfter(lastDocument);
      const page = await taskQuery.get();
      if (page.empty) break;

      for (const taskSnapshot of page.docs) {
        scanned += 1;
        const task = taskSnapshot.data();
        if (!isTaskReminderEligible(task, now)) continue;
        const deadline = getTaskDeadline(task);
        if (!deadline) continue;

        const path = taskSnapshot.ref.path.split('/');
        if (path.length !== 4 || path[0] !== 'users' || path[2] !== 'tasks') {
          console.warn('Skipping task reminder for unexpected task document:', taskSnapshot.id);
          continue;
        }

        const uid = path[1];
        try {
          if (!userPromises.has(uid)) userPromises.set(uid, auth.getUser(uid));
          const user = await userPromises.get(uid);
          const role = user.customClaims?.role;
          if (
            user.disabled
            || user.emailVerified !== true
            || typeof user.email !== 'string'
            || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email)
            || (role != null && role !== 'student')
          ) {
            continue;
          }

          if (!profilePromises.has(uid)) {
            profilePromises.set(uid, db.doc(`users/${uid}`).get());
          }
          const profileSnapshot = await profilePromises.get(uid);
          if (
            !profileSnapshot.exists
            || profileSnapshot.get('studentInformationComplete') !== true
          ) {
            continue;
          }

          const claim = await taskReminderLedger.claim(
            uid,
            taskSnapshot.id,
            task,
            deadline,
          );
          if (!claim) continue;

          const latestSnapshot = await taskSnapshot.ref.get();
          const latestTask = latestSnapshot.exists ? latestSnapshot.data() : null;
          const latestDeadline = latestTask ? getTaskDeadline(latestTask) : null;
          if (
            !latestTask
            || !isTaskReminderEligible(latestTask, new Date())
            || !latestDeadline
            || latestDeadline.getTime() !== deadline.getTime()
          ) {
            await taskReminderLedger.finish(claim, false);
            continue;
          }

          const fullName = [
            profileSnapshot.get('fullName'),
            profileSnapshot.get('name'),
            user.displayName,
          ].find((value) => typeof value === 'string' && value.trim()) || '';
          const firstName = fullName.trim().split(/\s+/)[0] || '';
          const message = buildTaskReminderEmail({
            firstName,
            task: latestTask,
            deadline,
          });
          await sendClaimedTaskReminder({
            sendMail: (mail) => transporter.sendMail({
              ...mail,
              from,
              to: user.email,
            }),
            message,
            recipient: user.email,
            claim,
            finish: taskReminderLedger.finish,
          });
          sent += 1;
        } catch (error) {
          failed += 1;
          console.error(
            'Could not send a task reminder:',
            taskSnapshot.id,
            error.code || error.name || 'unknown error',
          );
        }
      }

      lastDocument = page.docs[page.docs.length - 1];
      if (page.size < 100) break;
    }
  }

  console.log(`Task reminder run completed: ${scanned} tasks checked, ${sent} emails sent, ${failed} failures.`);
  if (failed) throw new Error(`Failed to process ${failed} task reminder(s).`);
});
