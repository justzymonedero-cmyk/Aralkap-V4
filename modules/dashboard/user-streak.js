import { auth, db } from "../../firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";
import {
  doc,
  runTransaction,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";

const MANILA_TIME_ZONE = "Asia/Manila";
const REWARD_MILESTONES = [3, 7, 30];

export function localStudyDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: MANILA_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(
    parts.map(({ type, value }) => [type, value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
}

function dayNumber(dateString) {
  return Date.parse(`${dateString}T00:00:00Z`);
}

export async function recordDailyActivity(user) {
  if (!user?.uid) return null;

  const streakRef = doc(db, "users", user.uid, "activity", "streak");
  const today = localStudyDate();

  const streak = await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(streakRef);
    const current = snapshot.exists() ? snapshot.data() : {};

    if (current.lastActiveDate === today) return current;

    const gap = current.lastActiveDate
      ? Math.round(
          (dayNumber(today) - dayNumber(current.lastActiveDate)) / 86400000,
        )
      : 0;
    const currentStreak = gap === 1 ? (current.currentStreak || 0) + 1 : 1;
    const earnedBadges = new Set(current.earnedBadges || []);
    REWARD_MILESTONES.filter((milestone) => currentStreak >= milestone).forEach(
      (milestone) => earnedBadges.add(`streak-${milestone}`),
    );
    const next = {
      currentStreak,
      longestStreak: Math.max(current.longestStreak || 0, currentStreak),
      totalActiveDays: (current.totalActiveDays || 0) + 1,
      earnedBadges: [...earnedBadges],
      lastActiveDate: today,
      updatedAt: serverTimestamp(),
    };
    transaction.set(streakRef, next, { merge: true });
    return next;
  });

  window.dispatchEvent(
    new CustomEvent("aralkap:streak-updated", { detail: streak }),
  );
  return streak;
}

onAuthStateChanged(auth, (user) => {
  if (user?.emailVerified) {
    recordDailyActivity(user).catch((error) => {
      console.error("Unable to update study streak:", error);
    });
  }
});
