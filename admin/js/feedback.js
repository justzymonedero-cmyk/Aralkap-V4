import { auth, db } from "../../firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";
import {
  collection,
  doc,
  getDocs,
  orderBy,
  query,
  updateDoc,
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";

const $ = (id) => document.getElementById(id);
const rows = $("feedback-rows");
const dialog = $("feedback-detail-dialog");
const detailForm = $("feedback-detail-form");
let currentUser = null;
let currentRole = null;
let feedbackItems = [];
let selectedFeedback = null;
let isSaving = false;

$("menu-button").addEventListener("click", () => $("sidebar").classList.toggle("open"));
$("signout-button").addEventListener("click", async () => {
  try {
    await signOut(auth);
    location.replace("login.html");
  } catch (error) {
    console.error("Could not sign out", error);
    showNotice(`Could not sign out: ${error.message}`, true);
  }
});
$("refresh-feedback").addEventListener("click", loadFeedback);
$("feedback-search").addEventListener("input", renderFilteredFeedback);
$("category-filter").addEventListener("change", renderFilteredFeedback);
$("status-filter").addEventListener("change", renderFilteredFeedback);
$("detail-close").addEventListener("click", () => dialog.close());
$("detail-cancel").addEventListener("click", () => dialog.close());
detailForm.addEventListener("submit", saveReview);
dialog.addEventListener("cancel", (event) => {
  if (isSaving) event.preventDefault();
});

onAuthStateChanged(auth, async (user) => {
  if (!user) return location.replace("login.html?admin=required");
  try {
    const token = await user.getIdTokenResult(true);
    const role = token.claims.role;
    if (!["admin", "super_admin"].includes(role)) {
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
      : "Admin · feedback review";
    $("refresh-feedback").disabled = false;
    $("feedback-search").disabled = false;
    $("category-filter").disabled = false;
    $("status-filter").disabled = false;
    $("detail-save").disabled = false;
    await loadFeedback();
  } catch (error) {
    console.error("Could not initialize the feedback inbox", error);
    showNotice(`Could not verify access or load feedback: ${error.message}`, true);
    renderMessageRow("Feedback could not be loaded.");
  }
});

async function loadFeedback() {
  if (!currentRole) return;
  $("refresh-feedback").disabled = true;
  renderMessageRow("Loading feedback…");
  try {
    const feedbackQuery = query(collection(db, "feedback"), orderBy("createdAt", "desc"));
    const snapshot = await getDocs(feedbackQuery);
    feedbackItems = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
    $("feedback-notice").hidden = true;
    renderFilteredFeedback();
  } catch (error) {
    console.error("Could not load student feedback", error);
    feedbackItems = [];
    renderMessageRow("Feedback could not be loaded.");
    showNotice(`Feedback could not be loaded: ${error.message}`, true);
  } finally {
    $("refresh-feedback").disabled = false;
  }
}

function renderFilteredFeedback() {
  const search = $("feedback-search").value.trim().toLowerCase();
  const category = $("category-filter").value;
  const status = $("status-filter").value;
  const filtered = feedbackItems.filter((item) =>
    (!search || String(item.message || "").toLowerCase().includes(search))
    && (category === "all" || item.category === category)
    && (status === "all" || item.status === status));
  renderFeedback(filtered);
}

function renderFeedback(items) {
  rows.replaceChildren();
  if (!items.length) {
    renderMessageRow(feedbackItems.length
      ? "No feedback matches the selected filters."
      : "There are no feedback submissions yet.");
    return;
  }

  for (const item of items) {
    const studentName = item.studentName || item.uid || "Student profile unavailable";
    const studentEmail = item.studentEmail || item.uid || "Email unavailable";
    const row = document.createElement("tr");
    const student = document.createElement("td");
    student.className = "feedback-student-cell";
    const name = document.createElement("strong");
    name.textContent = studentName;
    const email = document.createElement("small");
    email.textContent = studentEmail;
    student.append(name, email);

    const category = document.createElement("td");
    category.textContent = item.category || "Uncategorized";

    const message = document.createElement("td");
    message.className = "feedback-message-cell";
    message.textContent = item.message || "";

    const submitted = document.createElement("td");
    submitted.textContent = formatDate(item.createdAt);

    const status = document.createElement("td");
    const badge = document.createElement("span");
    badge.className = `badge feedback-status status-${item.status || "new"}`;
    badge.textContent = item.status || "new";
    status.append(badge);

    const actions = document.createElement("td");
    const view = document.createElement("button");
    view.className = "table-action";
    view.type = "button";
    view.textContent = "View";
    view.setAttribute("aria-label", `View feedback from ${studentName}`);
    view.addEventListener("click", () => openDetails(item));
    actions.append(view);

    row.append(student, category, message, submitted, status, actions);
    rows.append(row);
  }
}

function openDetails(item) {
  selectedFeedback = item;
  $("detail-name").textContent = item.studentName || item.uid || "Student profile unavailable";
  $("detail-email").textContent = item.studentEmail || item.uid || "Email unavailable";
  $("detail-uid").textContent = item.uid || "UID unavailable";
  $("detail-category").textContent = item.category || "Uncategorized";
  $("detail-rating").textContent = item.rating === null || item.rating === undefined
    ? "Not provided"
    : `${item.rating} / 5`;
  $("detail-date").textContent = formatDate(item.createdAt);
  $("detail-page").textContent = item.page || "Not recorded";
  $("detail-message").textContent = item.message || "";
  $("detail-status").value = item.status || "new";
  $("detail-response").value = item.adminResponse || "";
  $("detail-result").textContent = "";
  $("detail-result").classList.remove("error");
  dialog.showModal();
}

async function saveReview(event) {
  event.preventDefault();
  if (isSaving || !currentUser || !currentRole || !selectedFeedback) return;

  const status = $("detail-status").value;
  const adminResponse = $("detail-response").value.trim();
  if (!["new", "reviewed", "resolved"].includes(status) || adminResponse.length > 2000) {
    $("detail-result").textContent = "Choose a valid status and keep the response under 2,000 characters.";
    $("detail-result").classList.add("error");
    return;
  }
  setSaving(true);
  $("detail-result").textContent = "";
  $("detail-result").classList.remove("error");

  try {
    await updateDoc(doc(db, "feedback", selectedFeedback.id), {
      status,
      adminResponse: adminResponse || null,
    });
    selectedFeedback = { ...selectedFeedback, status, adminResponse: adminResponse || null };
    $("detail-result").textContent = "Feedback review saved.";
    await loadFeedback();
  } catch (error) {
    console.error("Could not update feedback review", error);
    $("detail-result").textContent = error.code === "permission-denied"
      ? "Your account is not authorized to update this feedback."
      : `Feedback review could not be saved: ${error.message}`;
    $("detail-result").classList.add("error");
  } finally {
    setSaving(false);
  }
}

function setSaving(saving) {
  isSaving = saving;
  $("detail-save").disabled = saving;
  $("detail-cancel").disabled = saving;
  $("detail-close").disabled = saving;
  $("detail-save").textContent = saving ? "Saving…" : "Save review";
}

function renderMessageRow(message) {
  const row = document.createElement("tr");
  const cell = document.createElement("td");
  cell.className = "empty-cell";
  cell.colSpan = 6;
  cell.textContent = message;
  row.append(cell);
  rows.replaceChildren(row);
}

function showNotice(message, isError) {
  const notice = $("feedback-notice");
  notice.textContent = message;
  notice.classList.toggle("notice-error", isError);
  notice.hidden = false;
}

function formatDate(value) {
  const date = value && typeof value.toDate === "function" ? value.toDate() : null;
  return date
    ? new Intl.DateTimeFormat("en-PH", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date)
    : "Date unavailable";
}
