import { auth, db } from "../../firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";
import {
  Timestamp,
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";

const isNotificationsPage = window.location.pathname.endsWith("/Pages/notifications.html");
const notificationsList = document.getElementById("notifications-list");
const statusElement = document.getElementById("notifications-status");
const markAllButton = document.getElementById("mark-all-read");
let currentUser = null;
let announcements = [];
let states = new Map();
let announcementsReady = false;
let statesReady = false;
let announcementsError = null;
let statesError = null;
let activeAnnouncementListener = null;
let stateListener = null;
let refreshTimer = null;
let expiryTimer = null;
let popupDialog = null;
let popupAnnouncement = null;
let popupQueue = [];
let queuedPopupIds = new Set();
const expandedNotificationIds = new Set();
let popupOpen = false;
let selectedNotificationHandled = false;

if (isNotificationsPage) {
  markAllButton?.addEventListener("click", markAllAsRead);
  const signOutButton = document.querySelector("[data-account-signout]");
  signOutButton?.addEventListener("click", async () => {
    signOutButton.disabled = true;
    try {
      await signOut(auth);
      window.location.replace("../login.html");
    } catch (error) {
      console.error("Could not sign out from notifications:", error);
      setStatus("Sign out failed. Please try again.", "error");
      signOutButton.disabled = false;
    }
  });
}

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    if (isNotificationsPage) window.location.replace("../login.html");
    return;
  }

  currentUser = user;
  try {
    const token = await user.getIdTokenResult(true);
    if (!isStudentRole(token.claims.role)) {
      if (isNotificationsPage) {
        setStatus("Notifications are available to student accounts.", "error");
        notificationsList.replaceChildren();
      }
      updateBadges(null, true);
      return;
    }
    subscribeToNotificationData();
  } catch (error) {
    console.error("Could not initialize student notifications:", error);
    setStatus("Notifications could not be loaded. Check your connection and try again.", "error");
    updateBadges(null, true);
  }
});

function isStudentRole(role) {
  return role === undefined || role === "" || role === "student";
}

window.addEventListener("beforeunload", () => {
  activeAnnouncementListener?.();
  stateListener?.();
  window.clearInterval(refreshTimer);
  window.clearTimeout(expiryTimer);
});

function subscribeToNotificationData() {
  activeAnnouncementListener?.();
  stateListener?.();
  window.clearInterval(refreshTimer);
  announcementsReady = false;
  statesReady = false;
  announcementsError = null;
  statesError = null;
  states = new Map();

  stateListener = onSnapshot(
    collection(db, "users", currentUser.uid, "notifications"),
    (snapshot) => {
      states = new Map(snapshot.docs.map((item) => [item.id, item.data()]));
      statesError = null;
      statesReady = true;
      render();
    },
    (error) => {
      states = new Map();
      statesError = error;
      statesReady = true;
      console.error("Could not load notification read states:", error);
      render();
    },
  );

  refreshAnnouncements();
  refreshTimer = window.setInterval(refreshAnnouncements, 30000);
}

function refreshAnnouncements() {
  activeAnnouncementListener?.();
  announcementsReady = false;
  const now = Timestamp.now();
  // Keep the query narrow; the client also checks the publication window before display.
  const activeQuery = query(
    collection(db, "announcements"),
    where("status", "==", "published"),
    where("publishAt", "<=", now),
    where("expiresAt", ">", now),
  );
  activeAnnouncementListener = onSnapshot(
    activeQuery,
    (snapshot) => {
      announcementsError = null;
      announcements = snapshot.docs
        .map((item) => ({ id: item.id, ...item.data() }))
        .filter(isWithinPublicationWindow)
        .sort((left, right) => timestampMillis(right.publishAt) - timestampMillis(left.publishAt));
      announcementsReady = true;
      render();
    },
    (error) => {
      announcementsError = error;
      announcementsReady = true;
      console.error("Could not load published announcements:", error);
      render();
    },
  );
}

function render() {
  if (announcementsError) {
    setStatus("Notifications could not be loaded. Check your connection and try again.", "error");
    updateBadges(null, true);
    if (isNotificationsPage) {
      notificationsList.replaceChildren();
      markAllButton.disabled = true;
    }
    return;
  }
  if (!announcementsReady || !statesReady) {
    if (isNotificationsPage) setStatus("Loading notifications…", "loading");
    return;
  }

  const stateUnavailable = Boolean(statesError);
  const activeItems = announcements.filter(isWithinPublicationWindow);
  const unread = stateUnavailable
    ? []
    : activeItems.filter((item) => !states.get(item.id)?.readAt);
  if (stateUnavailable) {
    popupQueue = [];
    queuedPopupIds.clear();
    if (popupDialog?.open) popupDialog.close();
  } else if (popupAnnouncement) {
    const popupState = states.get(popupAnnouncement.id) || {};
    if (
      !isWithinPublicationWindow(popupAnnouncement) ||
      popupState.readAt ||
      popupState.dismissedAt
    ) {
      if (popupDialog.open) popupDialog.close();
    }
  }
  updateBadges(stateUnavailable ? null : unread.length, stateUnavailable);
  clearTimeout(expiryTimer);
  const nextExpiry = activeItems
    .map((item) => timestampMillis(item.expiresAt))
    .filter((value) => value > Date.now())
    .sort((left, right) => left - right)[0];
  if (nextExpiry) {
    expiryTimer = window.setTimeout(render, Math.min(nextExpiry - Date.now() + 50, 2147483647));
  }

  if (isNotificationsPage) renderNotificationList(activeItems, stateUnavailable);
  if (!stateUnavailable) queueUnreadAnnouncements(activeItems);
}

function renderNotificationList(items, stateUnavailable = false) {
  notificationsList.replaceChildren();
  markAllButton.disabled = stateUnavailable || !items.some((item) => !states.get(item.id)?.readAt);
  if (!items.length) {
    notificationsList.append(createElement("p", "notification-empty", "There are no published announcements right now."));
    setStatus(
      stateUnavailable
        ? "Read/dismiss status is unavailable. Announcement state actions are disabled."
        : "",
      stateUnavailable ? "error" : "",
    );
    return;
  }

  const selectedId = new URLSearchParams(window.location.search).get("announcement");
  items.forEach((item) => {
    const state = states.get(item.id) || {};
    const isRead = stateUnavailable ? null : Boolean(state.readAt);
    const cardState = stateUnavailable ? " state-unavailable" : isRead ? " is-read" : " is-unread";
    const card = createElement("article", `notification-item${cardState}`);
    card.dataset.announcementId = item.id;
    const heading = createElement("div", "notification-item-heading");
    const title = createElement("button", "notification-title", item.title || "Announcement");
    title.type = "button";
    const details = createElement("div", "notification-details");
    details.hidden = !expandedNotificationIds.has(item.id);
    details.append(createElement("p", "", item.message || ""));
    title.setAttribute("aria-expanded", String(!details.hidden));
    title.addEventListener("click", async () => {
      const willOpen = details.hidden;
      details.hidden = !willOpen;
      if (willOpen) expandedNotificationIds.add(item.id);
      else expandedNotificationIds.delete(item.id);
      title.setAttribute("aria-expanded", String(willOpen));
      if (willOpen && !stateUnavailable && !states.get(item.id)?.readAt) {
        try {
          await writeNotificationState(item.id, "read");
        } catch (error) {
          console.error("Could not mark notification as read:", error);
          setStatus("Could not update this notification. Please try again.", "error");
        }
      }
    });
    const category = createElement("span", `notification-category notification-category--${categoryClass(item.type)}`, item.type || "Update");
    heading.append(title, category);

    const preview = createElement("p", "notification-preview", previewText(item.message));
    const meta = createElement("div", "notification-meta");
    const date = formatDate(item.publishAt);
    meta.append(
      createElement("time", "", date),
      createElement("span", "notification-read-status", stateUnavailable
        ? "Read status unavailable"
        : isRead ? "Read" : "Unread"),
    );

    const actions = createElement("div", "notification-item-actions");
    if (stateUnavailable) {
      const unavailable = createElement("button", "button-secondary", "Read actions unavailable");
      unavailable.type = "button";
      unavailable.disabled = true;
      actions.append(unavailable);
    } else if (!isRead) {
      const readButton = createElement("button", "button-secondary", "Mark as read");
      readButton.type = "button";
      readButton.addEventListener("click", async () => {
        readButton.disabled = true;
        try {
          await writeNotificationState(item.id, "read");
        } catch (error) {
          console.error("Could not mark notification as read:", error);
          setStatus("Could not update this notification. Please try again.", "error");
          readButton.disabled = false;
        }
      });
      actions.append(readButton);
    }

    card.append(heading, preview, meta, details, actions);
    notificationsList.append(card);

    if (selectedId === item.id && !selectedNotificationHandled) {
      selectedNotificationHandled = true;
      expandedNotificationIds.add(item.id);
      details.hidden = false;
      title.setAttribute("aria-expanded", "true");
      window.requestAnimationFrame(() => {
        card.scrollIntoView({ behavior: "smooth", block: "center" });
        title.focus();
      });
      if (!stateUnavailable && !isRead) {
        writeNotificationState(item.id, "read").catch((error) => {
          console.error("Could not mark opened notification as read:", error);
          setStatus("Could not update this notification. Please try again.", "error");
        });
      }
    }
  });
  setStatus(
    stateUnavailable
      ? `${items.length} published announcement${items.length === 1 ? "" : "s"} shown. Read/dismiss status is unavailable; actions are disabled.`
      : `${items.length} published announcement${items.length === 1 ? "" : "s"}.`,
    stateUnavailable ? "error" : "success",
  );
}

async function markAllAsRead() {
  if (statesError || !statesReady) {
    setStatus("Read-state access is unavailable. Notifications were not changed.", "error");
    markAllButton.disabled = true;
    return;
  }
  const unreadIds = announcements
    .filter(isWithinPublicationWindow)
    .filter((item) => !states.get(item.id)?.readAt)
    .map((item) => item.id);
  if (!unreadIds.length) return;

  markAllButton.disabled = true;
  setStatus("Marking notifications as read…", "loading");
  try {
    for (let index = 0; index < unreadIds.length; index += 10) {
      await Promise.all(unreadIds.slice(index, index + 10).map((id) => writeNotificationState(id, "read")));
    }
    setStatus("All notifications marked as read.", "success");
  } catch (error) {
    console.error("Could not mark all notifications as read:", error);
    setStatus("Some notifications could not be updated. Please try again.", "error");
    markAllButton.disabled = false;
  }
}

async function writeNotificationState(announcementId, action) {
  if (statesError || !statesReady) {
    throw new Error("Read-state access is unavailable.");
  }
  const previous = states.get(announcementId) || {};
  const field = action === "read" ? "readAt" : "dismissedAt";
  if (previous[field]) return;

  await setDoc(
    doc(db, "users", currentUser.uid, "notifications", announcementId),
    {
      announcementId,
      readAt: action === "read" ? serverTimestamp() : previous.readAt || null,
      dismissedAt: action === "dismiss" ? serverTimestamp() : previous.dismissedAt || null,
    },
    { merge: true },
  );
  states.set(announcementId, {
    ...previous,
    announcementId,
    [field]: Timestamp.now(),
  });
  render();
}

function queueUnreadAnnouncements(items) {
  if (isNotificationsPage || !popupDialog) return;
  items.forEach((item) => {
    const state = states.get(item.id) || {};
    if (!state.readAt && !state.dismissedAt && !queuedPopupIds.has(item.id)) {
      queuedPopupIds.add(item.id);
      popupQueue.push(item);
    }
  });
  showNextPopup();
}

function showNextPopup() {
  if (popupOpen || !popupQueue.length || isNotificationsPage) return;
  while (popupQueue.length) {
    const next = popupQueue.shift();
    const state = states.get(next.id) || {};
    if (!isWithinPublicationWindow(next) || state.readAt || state.dismissedAt) continue;
    openPopup(next);
    return;
  }
}

function openPopup(item) {
  popupAnnouncement = item;
  popupOpen = true;
  popupDialog.replaceChildren();

  const panel = createElement("section", "announcement-popup-card");
  const category = createElement("span", `notification-category notification-category--${categoryClass(item.type)}`, item.type || "Update");
  const title = createElement("h2", "", item.title || "Announcement");
  title.id = "announcement-popup-title";
  const date = createElement("time", "announcement-popup-date", formatDate(item.publishAt));
  const message = createElement("p", "announcement-popup-message", item.message || "");
  const feedback = createElement("p", "announcement-popup-feedback");
  feedback.setAttribute("role", "alert");
  feedback.hidden = true;

  const actions = createElement("div", "announcement-popup-actions");
  const makeAction = (label, action, className = "button-secondary") => {
    const button = createElement("button", className, label);
    button.type = "button";
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await action();
      } catch (error) {
        console.error(`Could not ${label.toLowerCase()} announcement:`, error);
        feedback.textContent = "This notification could not be updated. Please try again.";
        feedback.hidden = false;
        button.disabled = false;
      }
    });
    actions.append(button);
  };

  makeAction("Mark as Read", async () => {
    await writeNotificationState(item.id, "read");
    if (popupDialog.open) popupDialog.close();
  }, "button-primary");

  panel.append(category, title, date, message, feedback, actions);
  popupDialog.append(panel);
  popupDialog.setAttribute("aria-labelledby", title.id);
  if (!popupDialog.open) popupDialog.showModal();
}

function createPopup() {
  popupDialog = document.createElement("dialog");
  popupDialog.className = "announcement-popup";
  popupDialog.addEventListener("cancel", (event) => event.preventDefault());
  popupDialog.addEventListener("close", () => {
    popupOpen = false;
    popupAnnouncement = null;
    window.setTimeout(showNextPopup, 180);
  });
  document.body.append(popupDialog);
}

function updateBadges(unreadCount, unavailable = false) {
  const count = Number(unreadCount) || 0;
  const hasUnread = !unavailable && count > 0;

  document.querySelectorAll("[data-notification-count]").forEach((badge) => {
    badge.hidden = !hasUnread;
    badge.classList.remove("is-error");
    badge.textContent = hasUnread ? (count > 99 ? "99+" : String(count)) : "";

    const link = badge.closest("a");
    if (link) {
      link.setAttribute(
        "aria-label",
        hasUnread ? `Notifications, ${count} unread` : "Notifications",
      );
    }
  });
}


function setStatus(message, type) {
  if (!statusElement) return;
  statusElement.textContent = message;
  statusElement.className = `notifications-status${type ? ` is-${type}` : ""}`;
  statusElement.hidden = !message;
}

function isWithinPublicationWindow(item) {
  const now = Date.now();
  const publishAt = timestampMillis(item.publishAt);
  const expiresAt = timestampMillis(item.expiresAt);
  return item.status === "published" && publishAt <= now && expiresAt > now;
}

function timestampMillis(value) {
  if (value?.toMillis) return value.toMillis();
  if (value?.toDate) return value.toDate().getTime();
  if (value instanceof Date) return value.getTime();
  return Number.NaN;
}

function formatDate(value) {
  const millis = timestampMillis(value);
  if (!Number.isFinite(millis)) return "Publication date unavailable";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(millis));
}

function previewText(message) {
  const text = String(message || "").trim();
  return text.length > 180 ? `${text.slice(0, 177)}…` : text;
}

function categoryClass(category) {
  return String(category || "update").toLowerCase().replace(/[^a-z0-9-]/g, "");
}

function createElement(tag, className = "", text = "") {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

createPopup();
