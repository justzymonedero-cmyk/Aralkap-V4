import { auth, db } from "../../firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  serverTimestamp,
  Timestamp,
  updateDoc,
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";

const $ = (id) => document.getElementById(id);
const form = $("announcement-form");
const rows = $("announcement-rows");
const feedback = $("feedback");
let currentUser = null;
let currentRole = null;
let editing = null;
let savedAnnouncements = [];

$("menu-button").addEventListener("click", () => $("sidebar").classList.toggle("open"));
$("signout-button").addEventListener("click", async () => {
  await signOut(auth);
  location.replace("login.html");
});
$("refresh-announcements").addEventListener("click", loadAnnouncements);
$("announcement-search").addEventListener("input", renderFilteredAnnouncements);
$("announcement-status-filter").addEventListener("change", renderFilteredAnnouncements);
$("cancel-edit").addEventListener("click", resetForm);
form.addEventListener("submit", saveAnnouncement);

onAuthStateChanged(auth, async (user) => {
  if (!user) return location.replace("login.html?admin=required");
  try {
    const token = await user.getIdTokenResult(true);
    const role = token.claims.role;
    if (!["super_admin", "admin"].includes(role)) {
      return location.replace("../dashboard.html?access=admin-required");
    }

    currentUser = user;
    currentRole = role;
    document.querySelectorAll("[data-super-admin-only]").forEach((link) => {
      link.hidden = role !== "super_admin";
    });
    $("user-email").textContent = user.email || "Administrator";
    $("role-label").textContent = role === "super_admin"
      ? "Super Admin · full access"
      : "Admin · announcements";
    setControlsEnabled(true);
    setDateDefaults();
    await loadAnnouncements();
  } catch (error) {
    console.error("Could not initialize announcements page", error);
    showFeedback(`Could not verify access or load announcements: ${error.message}`, true);
    renderLoadError();
  }
});

async function loadAnnouncements() {
  if (!currentRole) return;
  rows.replaceChildren(makeTableMessage("Loading announcements…"));
  $("refresh-announcements").disabled = true;
  try {
    const snapshot = await getDocs(collection(db, "announcements"));
    savedAnnouncements = snapshot.docs
      .map((item) => ({ id: item.id, ...item.data() }))
      .sort((a, b) => timestampMillis(b.updatedAt || b.createdAt) - timestampMillis(a.updatedAt || a.createdAt));
    renderFilteredAnnouncements();
  } catch (error) {
    console.error("Could not load announcements", error);
    savedAnnouncements = [];
    renderLoadError();
    showFeedback(`Announcements could not be loaded: ${error.message}`, true);
  } finally {
    $("refresh-announcements").disabled = false;
  }
}

function renderFilteredAnnouncements() {
  const search = $("announcement-search").value.trim().toLowerCase();
  const statusFilter = $("announcement-status-filter").value;
  const filtered = savedAnnouncements.filter((announcement) => {
    const matchesSearch = [announcement.title, announcement.message, announcement.type]
      .some((value) => String(value || "").toLowerCase().includes(search));
    const matchesStatus = statusFilter === "all" || announcement.status === statusFilter;
    return matchesSearch && matchesStatus;
  });
  renderAnnouncements(filtered, savedAnnouncements.length > 0 && filtered.length === 0);
}

function renderAnnouncements(announcements, noFilterMatches = false) {
  rows.replaceChildren();
  if (!announcements.length) {
    rows.append(makeTableMessage(noFilterMatches
      ? "No announcements match the current search and status filter."
      : "No announcements yet. Create one above."));
    return;
  }

  for (const announcement of announcements) {
    const row = document.createElement("tr");
    const title = document.createElement("td");
    const titleText = document.createElement("strong");
    titleText.textContent = announcement.title || "Untitled announcement";
    title.append(titleText);

    const type = document.createElement("td");
    type.textContent = announcement.type || "Update";

    const status = document.createElement("td");
    const badge = document.createElement("span");
    badge.className = `badge ${announcement.status === "published" ? "published" : "draft"}`;
    badge.textContent = announcement.status === "published" ? "Published" : "Draft";
    status.append(badge);

    const created = document.createElement("td");
    created.textContent = formatDate(announcement.createdAt);

    const windowCell = document.createElement("td");
    windowCell.textContent = `${formatDate(announcement.publishAt)} – ${formatDate(announcement.expiresAt)}`;

    const actions = document.createElement("td");
    const edit = document.createElement("button");
    edit.className = "table-action";
    edit.type = "button";
    edit.textContent = "Edit";
    edit.addEventListener("click", () => startEdit(announcement));
    actions.append(edit);
    if (currentRole === "super_admin") {
      const remove = document.createElement("button");
      remove.className = "table-action danger";
      remove.type = "button";
      remove.textContent = "Delete";
      remove.addEventListener("click", () => deleteAnnouncement(announcement));
      actions.append(remove);
    }

    row.append(title, type, status, created, windowCell, actions);
    rows.append(row);
  }
}

async function saveAnnouncement(event) {
  event.preventDefault();
  if (!currentUser || !currentRole) return;

  const submitter = event.submitter;
  const requestedStatus = submitter?.value || (editing?.status === "published" ? "published" : "draft");
  const publishDate = new Date($("publish-at").value);
  const expiresDate = new Date($("expires-at").value);
  if (Number.isNaN(publishDate.getTime()) || Number.isNaN(expiresDate.getTime()) || expiresDate <= publishDate) {
    showFeedback("Choose a valid publish window; the expiry must be after the start.", true);
    return;
  }

  const values = {
    title: $("announcement-title").value.trim(),
    message: $("announcement-message").value.trim(),
    type: $("announcement-type").value,
    publishAt: Timestamp.fromDate(publishDate),
    expiresAt: Timestamp.fromDate(expiresDate),
    status: editing?.status === "published" && currentRole === "admin"
      ? "published"
      : requestedStatus,
    updatedAt: serverTimestamp(),
  };
  if (!values.title || !values.message) {
    showFeedback("Enter both a title and a message.", true);
    return;
  }

  setFormBusy(true);
  try {
    if (editing) {
      await updateDoc(doc(db, "announcements", editing.id), values);
      showFeedback("Announcement updated.", false);
    } else {
      await addDoc(collection(db, "announcements"), {
        ...values,
        createdAt: serverTimestamp(),
        authorUid: currentUser.uid,
      });
      showFeedback(values.status === "published" ? "Announcement published." : "Draft saved.", false);
    }
    resetForm();
    await loadAnnouncements();
  } catch (error) {
    console.error("Could not save announcement", error);
    showFeedback(`Announcement was not saved: ${error.message}`, true);
  } finally {
    setFormBusy(false);
  }
}

function startEdit(announcement) {
  editing = announcement;
  $("editor-heading").textContent = "Edit announcement";
  $("announcement-title").value = announcement.title || "";
  $("announcement-message").value = announcement.message || "";
  $("announcement-type").value = announcement.type || "Update";
  $("publish-at").value = toDateInputValue(announcement.publishAt);
  $("expires-at").value = toDateInputValue(announcement.expiresAt);
  $("cancel-edit").hidden = false;
  $("save-draft").hidden = announcement.status === "published" && currentRole === "admin";
  $("publish-announcement").textContent = announcement.status === "published" ? "Save changes" : "Publish";
  $("announcement-title").focus();
}

function resetForm() {
  editing = null;
  form.reset();
  setDateDefaults();
  $("editor-heading").textContent = "Create announcement";
  $("save-draft").hidden = false;
  $("publish-announcement").textContent = "Publish";
  $("cancel-edit").hidden = true;
}

async function deleteAnnouncement(announcement) {
  if (currentRole !== "super_admin") return;
  if (!confirm(`Delete "${announcement.title || "Untitled announcement"}"? This cannot be undone.`)) return;
  try {
    await deleteDoc(doc(db, "announcements", announcement.id));
    showFeedback("Announcement deleted.", false);
    await loadAnnouncements();
  } catch (error) {
    console.error("Could not delete announcement", error);
    showFeedback(`Announcement was not deleted: ${error.message}`, true);
  }
}

function setDateDefaults() {
  const now = new Date();
  const inOneYear = new Date(now);
  inOneYear.setFullYear(inOneYear.getFullYear() + 1);
  $("publish-at").value = toDateInputValue(now);
  $("expires-at").value = toDateInputValue(inOneYear);
}

function setControlsEnabled(enabled) {
  for (const control of form.elements) control.disabled = !enabled;
  $("refresh-announcements").disabled = !enabled;
  $("announcement-search").disabled = !enabled;
  $("announcement-status-filter").disabled = !enabled;
}

function setFormBusy(busy) {
  for (const control of form.elements) control.disabled = busy || !currentRole;
}

function renderLoadError() {
  rows.replaceChildren(makeTableMessage("Could not load announcements. Use Refresh list to try again.", 6));
}

function makeTableMessage(message, colSpan = 6) {
  const row = document.createElement("tr");
  const cell = document.createElement("td");
  cell.className = "empty-cell";
  cell.colSpan = colSpan;
  cell.textContent = message;
  row.append(cell);
  return row;
}

function showFeedback(message, isError) {
  feedback.hidden = false;
  feedback.classList.toggle("notice-error", isError);
  feedback.classList.toggle("notice-success", !isError);
  feedback.textContent = message;
}

function formatDate(value) {
  const date = value?.toDate ? value.toDate() : value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(date)
    : "—";
}

function toDateInputValue(value) {
  const date = value?.toDate ? value.toDate() : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function timestampMillis(value) {
  if (value?.toMillis) return value.toMillis();
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.getTime() : 0;
}
