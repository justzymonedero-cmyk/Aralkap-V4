# AralKap V4

AralKap is a student companion web application designed to
help students manage their academic responsibilities.

## Features

- Baon Tracker
- AI Assistant
- Task Management
- Reviewer
- Quiz

## Development

AralKap V4 is currently under development.

### Profile avatars

The profile page uses the six bundled choices in `profile/`. New accounts start
with no selected avatar; the chosen avatar ID is saved with the student's
existing Firestore profile. Avatar selection does not require Firebase Storage.

### Task due-date email reminders

The scheduled `sendTaskDueTomorrowEmails` function checks eligible tasks every
15 minutes in the `Asia/Manila` timezone and sends one reminder when the task is
within 24 hours of its deadline. A task without `dueTime` is treated as due at
9:00 AM Asia/Manila on its `dueDate`. Reminders are sent only to active,
email-verified student accounts with a completed AralKap profile. Sent reminder
records are stored in the server-only `taskReminderLogs` collection, keyed by
the exact deadline so changing a task's due date or time permits a new reminder.

The function uses the existing Nodemailer SMTP integration. No email credentials
are stored in the repository; configure a provider account with a verified
sender address and set these Firebase Functions secrets before deployment:

```text
TASK_EMAIL_SMTP_HOST
TASK_EMAIL_SMTP_PORT (465 or 587)
TASK_EMAIL_SMTP_USER
TASK_EMAIL_SMTP_PASSWORD
TASK_EMAIL_FROM
```

Set each value with `firebase functions:secrets:set <SECRET_NAME>`, then deploy
with `firebase deploy --only functions:sendTaskDueTomorrowEmails`. Scheduled
Functions require the Firebase project to have billing enabled. The reminder
button links to `https://aralkap-c07de.web.app/Pages/tasks.html`.
