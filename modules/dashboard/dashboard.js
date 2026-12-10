import { auth, db } from "../../firebase-config.js";
import { hasCompleteStudentInformation } from "../student/student-information.js";
import {
  onAuthStateChanged,
  reload,
  signOut,
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  updateDoc,
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";

const today = localDateKey(new Date());
const currentMonth = today.slice(0, 7);
const currency = new Intl.NumberFormat("en-PH", {
  style: "currency",
  currency: "PHP",
});
let currentUser = null;
let dashboardTasks = [];

const elements = {
  welcome: document.getElementById("dashboard-welcome-heading"),
  date: document.getElementById("dashboard-current-date"),
  todo: document.getElementById("dashboard-todo-list"),
  todoLabel: document.getElementById("dashboard-todo-progress-label"),
  todoCount: document.getElementById("dashboard-todo-progress-count"),
  todoBar: document.getElementById("dashboard-todo-progress-bar"),
  remaining: document.getElementById("dashboard-money-remaining"),
  allowance: document.getElementById("dashboard-money-allowance"),
  expenses: document.getElementById("dashboard-money-expenses"),
  savings: document.getElementById("dashboard-money-savings"),
  budgetLabel: document.getElementById("dashboard-budget-label"),
  budgetBar: document.getElementById("dashboard-budget-bar"),
  reviewers: document.getElementById("dashboard-reviewer-list"),
  streak: document.getElementById("dashboard-streak-count"),
  assistantForm: document.getElementById("dashboard-assistant-form"),
  assistantInput: document.getElementById("dashboard-assistant-input"),
};

const accessReason = new URLSearchParams(window.location.search).get("access");
if (accessReason === "admin-required" || accessReason === "super-admin-required") {
  const message = accessReason === "super-admin-required"
    ? "Only Super Admins can open administrator management."
    : "This account does not have Admin Portal access.";
  window.showAppNotification?.("Admin page unavailable", message, "error");
  window.history.replaceState(null, "", window.location.pathname);
}

document.querySelectorAll("[data-account-signout]").forEach((button) => {
  button.addEventListener("click", async () => {
    try {
      await signOut(auth);
      window.location.href = "login.html";
    } catch (error) {
      console.error("Unable to sign out:", error);
      showAppError("Sign out failed", error.message);
    }
  });
});

elements.date.textContent = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  month: "long",
  day: "numeric",
}).format(new Date());

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    window.location.href = "login.html";
    return;
  }
  try {
    const token = await user.getIdTokenResult(true);
    if (["super_admin", "admin"].includes(token.claims.role)) {
      window.location.replace("admin/dashboard.html");
      return;
    }

    await reload(user);
    if (!user.emailVerified || !(await hasCompleteStudentInformation(user))) {
      window.location.replace("signup.html?signup=verify");
      return;
    }
    currentUser = user;
    elements.welcome.textContent = `Welcome back, ${user.displayName || "Student"}`;
    await loadDashboard();
  } catch (error) {
    console.error("Unable to initialize the dashboard:", error);
    showAppError("Dashboard unavailable", error.message);
  }
});

window.addEventListener("aralkap:streak-updated", (event) => {
  const streak = Number(event.detail?.currentStreak);
  if (Number.isFinite(streak)) elements.streak.textContent = String(streak);
});

elements.assistantForm.addEventListener("submit", (event) => {
  event.preventDefault();
  openAssistant(elements.assistantInput.value);
});

document.querySelectorAll("[data-assistant-prompt]").forEach((button) => {
  button.addEventListener("click", () => openAssistant(button.dataset.assistantPrompt));
});

async function loadDashboard() {
  const results = await Promise.allSettled([
    loadTasks(),
    loadTransactions(),
    loadReviewers(),
    loadAccountDetails(),
  ]);
  const panels = ["tasks", "transactions", "reviewers", "account"];
  results.forEach((result, index) => {
    if (result.status === "rejected") {
      console.error(`Unable to load dashboard ${panels[index]}:`, result.reason);
      showPanelError(panels[index], result.reason);
    }
  });
}

async function loadTasks() {
  const taskQuery = query(
    collection(db, "users", currentUser.uid, "tasks"),
    orderBy("dueDate", "asc"),
  );
  const snapshot = await getDocs(taskQuery);
  dashboardTasks = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
  renderTodo();
}

async function loadTransactions() {
  const transactionQuery = query(
    collection(db, "users", currentUser.uid, "transactions"),
    orderBy("date", "desc"),
  );
  const snapshot = await getDocs(transactionQuery);
  const transactions = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
  renderFinance(transactions);
}

async function loadReviewers() {
  const reviewerQuery = query(
    collection(db, "users", currentUser.uid, "reviewers"),
    orderBy("createdAt", "desc"),
  );
  const snapshot = await getDocs(reviewerQuery);
  const reviewers = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
  renderReviewers(reviewers);
}

async function loadAccountDetails() {
  const [profile, streak] = await Promise.all([
    getDoc(doc(db, "users", currentUser.uid)),
    getDoc(doc(db, "users", currentUser.uid, "activity", "streak")),
  ]);
  const fullName = profile.exists() ? profile.data().fullName : "";
  if (fullName) elements.welcome.textContent = `Welcome back, ${fullName}`;
  if (streak.exists()) {
    const currentStreak = Number(streak.data().currentStreak || 0);
    elements.streak.textContent = String(currentStreak);
  }
}

function renderTodo() {
  const todaysTasks = dashboardTasks.filter((task) => task.dueDate === today);
  const completed = todaysTasks.filter(isCompleted).length;
  const percentage = todaysTasks.length
    ? Math.round((completed / todaysTasks.length) * 100)
    : 0;
  elements.todoLabel.textContent = todaysTasks.length
    ? `${completed} of ${todaysTasks.length} tasks completed`
    : "A clear day starts with a plan";
  elements.todoCount.textContent = todaysTasks.length ? `${percentage}%` : "";
  elements.todoBar.style.width = `${percentage}%`;
  updateProgressbar(elements.todoBar, percentage);

  if (!todaysTasks.length) {
    elements.todo.replaceChildren(
      emptyState(
        "No to-dos for today",
        "Add a task due today and it will appear here automatically.",
        "Create a to-do",
        "Pages/tasks.html?create=todo",
      ),
    );
    return;
  }

  elements.todo.replaceChildren(...todaysTasks.map(renderTodoRow));
}

function renderTodoRow(task) {
  const row = createElement("article", `dashboard-todo-row${isCompleted(task) ? " is-complete" : ""}`);
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.className = "dashboard-task-check";
  checkbox.checked = isCompleted(task);
  checkbox.setAttribute("aria-label", `Mark ${task.title || "task"} complete`);
  checkbox.addEventListener("change", async () => {
    const completed = checkbox.checked;
    checkbox.disabled = true;
    try {
      await updateDoc(doc(db, "users", currentUser.uid, "tasks", task.id), {
        completed,
        status: completed ? "Completed" : "To Do",
      });
      task.completed = completed;
      task.status = completed ? "Completed" : "To Do";
      renderTodo();
    } catch (error) {
      checkbox.checked = !completed;
      checkbox.disabled = false;
      console.error("Unable to update task completion:", error);
      showStatus("dashboard-todo-status", "Could not update this task. Please try again.");
    }
  });

  const copy = createElement("div", "dashboard-todo-copy");
  copy.append(createElement("strong", "", task.title || "Untitled task"));
  if (task.description) copy.append(createElement("p", "", task.description));
  const labels = createElement("div", "dashboard-task-labels");
  labels.append(priorityBadge(task.priority));
  if (task.dueTime) labels.append(createElement("span", "dashboard-due-label", `Due ${formatTime(task.dueTime)}`));
  else labels.append(createElement("span", "dashboard-due-label", task.category || "Task"));
  row.append(checkbox, copy, labels);
  return row;
}

function renderFinance(transactions) {
  const activeAllowance = transactions
    .filter((transaction) => isAllowanceActive(transaction))
    .reduce((total, transaction) => total + safeAmount(transaction.amount), 0);
  const monthExpenses = transactions
    .filter((transaction) =>
      transaction.type === "Expenses" &&
      transaction.status !== "cancelled" &&
      transaction.date?.startsWith(currentMonth),
    )
    .reduce((total, transaction) => total + safeAmount(transaction.amount), 0);
  const monthAllowanceReceived = transactions
    .filter((transaction) =>
      transaction.type === "Allowance" &&
      transaction.date?.startsWith(currentMonth),
    )
    .reduce((total, transaction) => total + safeAmount(transaction.amount), 0);
  const monthSavings = transactions
    .filter((transaction) =>
      transaction.type === "Savings" &&
      transaction.status !== "cancelled" &&
      transaction.date?.startsWith(currentMonth),
    )
    .reduce((total, transaction) => total + safeAmount(transaction.amount), 0);
  const remaining = Math.max(0, activeAllowance - monthExpenses);
  const used = activeAllowance > 0
    ? Math.min(100, Math.round((monthExpenses / activeAllowance) * 100))
    : 0;

  elements.remaining.textContent = currency.format(remaining);
  elements.allowance.textContent = currency.format(monthAllowanceReceived);
  elements.expenses.textContent = currency.format(monthExpenses);
  elements.savings.textContent = currency.format(monthSavings);
  elements.budgetLabel.textContent = activeAllowance
    ? `${used}%`
    : "No active allowance";
  elements.budgetBar.style.width = `${used}%`;
  updateProgressbar(elements.budgetBar, used);

}

function renderReviewers(reviewers) {
  if (!reviewers.length) {
    elements.reviewers.replaceChildren(
      emptyState("No saved reviewers yet", "Create a reviewer from your learning materials to keep studying here.", "Generate a reviewer", "Pages/reviewer.html"),
    );
    return;
  }

  elements.reviewers.replaceChildren(
    ...reviewers.slice(0, 3).map((reviewer) => {
      const item = createElement("article", "dashboard-reviewer-item");
      const copy = createElement("div", "dashboard-reviewer-copy");
      copy.append(createElement("strong", "dashboard-reviewer-title", reviewer.title || "Study reviewer"));
      const subject = [reviewer.subjectName || reviewer.subject, reviewer.topicTitle].filter(Boolean).join(" · ");
      if (subject) copy.append(createElement("small", "dashboard-reviewer-subject", subject));
      const sections = getReviewerSectionCount(reviewer);
      const understood = new Set(Array.isArray(reviewer.progress?.understood) ? reviewer.progress.understood : []);
      const progress = sections ? Math.min(100, Math.round(understood.size / sections * 100)) : 0;
      const progressRow = createElement("div", "dashboard-reviewer-progress");
      const track = createElement("div", "dashboard-progress-track");
      const bar = document.createElement("span");
      bar.style.width = `${progress}%`;
      track.append(bar);
      progressRow.append(
        track,
        createElement("small", "", sections ? `${progress}% understood` : "No sections"),
      );
      copy.append(progressRow);
      copy.append(
        createElement(
          "small",
          "dashboard-reviewer-meta",
          `Last studied: ${formatTimestamp(reviewer.progress?.lastStudiedAt)}`,
        ),
      );
      const link = createElement("a", "dashboard-continue-link", "Continue");
      link.href = `Pages/reviewer.html?reviewer=${encodeURIComponent(reviewer.id)}`;
      link.setAttribute("aria-label", `Continue studying ${reviewer.title || "reviewer"}`);
      item.append(copy, link);
      return item;
    }),
  );
}

function getReviewerSectionCount(reviewer) {
  let count = 0;
  if (reviewer.learningObjectives?.length) count += 1;
  if (reviewer.overview || reviewer.summary) count += 1;
  if (reviewer.terms?.length) count += 1;
  count += reviewer.sections?.length || 0;
  if (reviewer.examples?.length) count += 1;
  if (reviewer.comparisons?.length) count += 1;
  if (reviewer.importantPoints?.length || reviewer.keyPoints?.length) count += 1;
  if (reviewer.commonMistakes?.length) count += 1;
  if (reviewer.quickSummary?.length) count += 1;
  if (reviewer.practiceQuestions?.length) count += 1;
  if (reviewer.flashcards?.length) count += 1;
  if (reviewer.supplementaryNotes?.length) count += 1;
  return count || 1;
}

function isAllowanceActive(transaction) {
  if (transaction.type !== "Allowance") return false;
  if (!transaction.cycle || !transaction.cycleEndDate) {
    return transaction.date?.startsWith(currentMonth) || false;
  }
  return Boolean(
    transaction.date &&
    transaction.cycleEndDate &&
    today >= transaction.date &&
    today < transaction.cycleEndDate,
  );
}

function isCompleted(task) {
  return task.completed === true || task.status === "Completed";
}

function safeAmount(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : 0;
}

function localDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatTime(timeString) {
  const [hour, minute] = timeString.split(":").map(Number);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return timeString;
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" })
    .format(new Date(2000, 0, 1, hour, minute));
}

function formatTimestamp(timestamp) {
  const date = timestamp?.toDate ? timestamp.toDate() : timestamp instanceof Date ? timestamp : null;
  if (!date || Number.isNaN(date.getTime())) return "Not studied yet";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date);
}

function priorityBadge(priority = "Medium") {
  const value = String(priority || "Medium");
  const className = value.toLowerCase().replace(/[^a-z]/g, "");
  return createElement("span", `dashboard-priority dashboard-priority--${className}`, value);
}

function createElement(tag, className = "", text = "") {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function emptyState(title, message, linkText, href) {
  const wrapper = createElement("div", "dashboard-empty-state");
  wrapper.append(createElement("strong", "", title));
  wrapper.append(createElement("p", "", message));
  if (linkText && href) {
    const link = createElement("a", "dashboard-button dashboard-button-secondary", linkText);
    link.href = href;
    wrapper.append(link);
  }
  return wrapper;
}

function updateProgressbar(bar, value) {
  const track = bar.closest('[role="progressbar"]');
  if (track) track.setAttribute("aria-valuenow", String(value));
}

function openAssistant(message) {
  const prompt = message.trim();
  if (!prompt) {
    elements.assistantInput.focus();
    return;
  }
  try {
    sessionStorage.setItem("aralkap-dashboard-assistant-draft", prompt);
    window.location.href = "Pages/Acassistant.html";
  } catch (error) {
    console.error("Unable to pass the assistant prompt:", error);
    showAppError("Could not open Acassistant", "Please try opening Acassistant directly and entering your message.");
  }
}

function showPanelError(panel, error) {
  const copy = "This section could not be loaded. Please refresh to try again.";
  if (panel === "tasks") {
    elements.todo.replaceChildren(createElement("p", "dashboard-status", copy));
  } else if (panel === "transactions") {
    elements.remaining.textContent = "Unavailable";
    elements.allowance.textContent = "—";
    elements.expenses.textContent = "—";
    elements.savings.textContent = "—";
  } else if (panel === "reviewers") {
    elements.reviewers.replaceChildren(createElement("p", "dashboard-status", copy));
  } else if (panel === "account") {
    elements.streak.textContent = "—";
  }
  console.error(`Dashboard ${panel} error details:`, error);
}

function showStatus(id, text) {
  const status = document.getElementById(id);
  status.textContent = text;
  status.hidden = false;
  window.setTimeout(() => {
    status.hidden = true;
  }, 5000);
}

function showAppError(title, message) {
  if (window.showAppNotification) {
    window.showAppNotification(title, message || "Please refresh and try again.", "error");
  } else {
    console.error(`${title}: ${message || "Please refresh and try again."}`);
  }
}
