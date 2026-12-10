import { auth, db } from "../../firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";
import { collection, getDocs } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";
import { normalizeYearLevel } from "../../modules/student/student-information.js";

const $ = (id) => document.getElementById(id);
const PAGE_SIZE = 25;
const pageNotice = $("page-notice");
const directoryPanel = $("student-directory-panel");
const studentRows = $("student-rows");
const studentError = $("student-error");
const searchInput = $("student-search");
const courseFilter = $("course-filter");
const yearFilter = $("year-filter");
const dateSort = $("date-sort");
const refreshButton = $("refresh-students");
const pagination = $("student-pagination");
const previousButton = $("previous-page");
const nextButton = $("next-page");
let students = [];
let currentPage = 1;

$("menu-button").addEventListener("click", () => $("sidebar").classList.toggle("open"));
$("signout-button").addEventListener("click", async () => {
  const button = $("signout-button");
  button.disabled = true;
  try {
    await signOut(auth);
    location.replace("login.html");
  } catch (error) {
    console.error("Could not sign out from the student directory", error);
    showPageNotice(`Could not sign out: ${error.message || "Please try again."}`, true);
    button.disabled = false;
  }
});
$("refresh-students").addEventListener("click", loadStudents);
searchInput.addEventListener("input", resetAndRender);
courseFilter.addEventListener("change", resetAndRender);
yearFilter.addEventListener("change", resetAndRender);
dateSort.addEventListener("change", resetAndRender);
previousButton.addEventListener("click", () => {
  currentPage = Math.max(1, currentPage - 1);
  renderStudents();
});
nextButton.addEventListener("click", () => {
  currentPage += 1;
  renderStudents();
});

onAuthStateChanged(auth, async (user) => {
  if (!user) return location.replace("login.html?admin=required");
  try {
    const token = await user.getIdTokenResult(true);
    if (token.claims.role !== "super_admin") {
      $("role-label").textContent = "Super Admin access required";
      $("user-email").textContent = user.email || "Administrator";
      showPageNotice("Only a verified Super Admin can open the student directory.", true);
      return;
    }

    $("role-label").textContent = "Super Admin · student profiles";
    $("user-email").textContent = user.email || "Administrator";
    document.querySelectorAll("[data-super-admin-only]").forEach((link) => {
      link.hidden = false;
    });
    pageNotice.hidden = true;
    directoryPanel.hidden = false;
    await loadStudents();
  } catch (error) {
    console.error("Could not verify student directory access", error);
    showPageNotice(`Could not verify Super Admin access: ${error.message || "Please try again."}`, true);
  }
});

async function loadStudents() {
  refreshButton.disabled = true;
  studentError.hidden = true;
  studentRows.setAttribute("aria-busy", "true");
  studentRows.replaceChildren(makeMessageRow("Loading student profiles…"));
  $("student-summary").textContent = "Loading student profiles…";

  try {
    const snapshot = await getDocs(collection(db, "users"));
    students = snapshot.docs
      .map((item) => normalizeStudentProfile(item.id, item.data()))
      .filter((student) => student.isStudentProfile);
    updateFilterOptions();
    currentPage = 1;
    renderStudents();
  } catch (error) {
    console.error("Could not load student profiles", error);
    students = [];
    studentRows.replaceChildren(makeMessageRow(
      error.code === "permission-denied"
        ? "Firestore rules denied access to student profiles."
        : "Student profiles could not be loaded.",
    ));
    $("student-summary").textContent = "Student directory unavailable.";
    pagination.hidden = true;
    studentError.textContent = error.code === "permission-denied"
      ? "The current Firestore rules do not yet allow Super Admin directory reads. The proposed users/{uid} rule must be approved and published before this page can load profiles."
      : `Could not load student profiles: ${error.message || "Check the connection and try again."}`;
    studentError.hidden = false;
  } finally {
    studentRows.setAttribute("aria-busy", "false");
    refreshButton.disabled = false;
  }
}

function normalizeStudentProfile(uid, data) {
  const fullName = firstText(data.fullName, data.name);
  const email = firstText(data.email);
  const course = firstText(data.course, data.program, data.courseName, data.courseStrand, data.strand);
  const rawYearLevel = firstText(data.yearLevel, data.collegeLevel, data.year);
  const yearLevel = normalizeYearLevel(rawYearLevel) || rawYearLevel;
  const college = firstText(data.college, data.school, data.university, data.collegeName);
  const gender = firstText(data.gender, data.sex);
  const age = Number(data.age ?? data.studentAge);
  const completionFromFields = Boolean(
    fullName &&
    gender &&
    Number.isFinite(age) &&
    age >= 1 &&
    age <= 120 &&
    college &&
    course &&
    normalizeYearLevel(rawYearLevel),
  );
  const isComplete = data.studentInformationComplete === true || completionFromFields;
  const isStudentProfile = data.studentInformationComplete === true ||
    Boolean(course || yearLevel || college || gender || data.age != null || data.studentAge != null);

  return {
    id: uid,
    fullName: fullName || "Name unavailable",
    email: email || "—",
    course: course || "—",
    yearLevel: yearLevel || "—",
    registrationDate: formatDate(data.createdAt),
    registrationMillis: timestampMillis(data.createdAt),
    isComplete,
    isStudentProfile,
  };
}

function firstText(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function timestampMillis(value) {
  if (value?.toMillis) return value.toMillis();
  if (value?.toDate) return value.toDate().getTime();
  const date = value instanceof Date ? value : value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.getTime() : null;
}

function formatDate(value) {
  const millis = timestampMillis(value);
  return millis == null
    ? "—"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(millis));
}

function updateFilterOptions() {
  const selectedCourse = courseFilter.value;
  const courses = [...new Set(students.map((student) => student.course).filter((value) => value !== "—"))]
    .sort((left, right) => left.localeCompare(right));
  courseFilter.replaceChildren(new Option("All courses", ""));
  courses.forEach((course) => courseFilter.add(new Option(course, course)));
  if (courses.includes(selectedCourse)) courseFilter.value = selectedCourse;

  const selectedYear = yearFilter.value;
  const years = [...new Set(students.map((student) => student.yearLevel).filter((value) => value !== "—"))]
    .sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
  yearFilter.replaceChildren(new Option("All year levels", ""));
  years.forEach((year) => yearFilter.add(new Option(year, year)));
  if (years.includes(selectedYear)) yearFilter.value = selectedYear;
}

function resetAndRender() {
  currentPage = 1;
  renderStudents();
}

function renderStudents() {
  const search = searchInput.value.trim().toLocaleLowerCase();
  const selectedCourse = courseFilter.value;
  const selectedYear = yearFilter.value;
  const direction = dateSort.value === "oldest" ? 1 : -1;
  const filtered = students
    .filter((student) =>
      (!search || student.fullName.toLocaleLowerCase().includes(search) ||
        student.email.toLocaleLowerCase().includes(search)) &&
      (!selectedCourse || student.course === selectedCourse) &&
      (!selectedYear || student.yearLevel === selectedYear),
    )
    .sort((left, right) => {
      if (left.registrationMillis == null) return right.registrationMillis == null ? 0 : 1;
      if (right.registrationMillis == null) return -1;
      return (left.registrationMillis - right.registrationMillis) * direction;
    });

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  currentPage = Math.min(currentPage, pageCount);
  const start = (currentPage - 1) * PAGE_SIZE;
  const visible = filtered.slice(start, start + PAGE_SIZE);
  studentRows.replaceChildren();

  if (!filtered.length) {
    studentRows.append(makeMessageRow(
      students.length
        ? "No student profiles match the current search and filters."
        : "No student profiles found.",
    ));
  } else {
    visible.forEach((student) => studentRows.append(makeStudentRow(student)));
  }

  $("student-summary").textContent = filtered.length
    ? `Showing ${start + 1}–${Math.min(start + PAGE_SIZE, filtered.length)} of ${filtered.length} matching profiles (${students.length} student profiles total).`
    : `0 matching profiles (${students.length} student profiles total).`;
  $("pagination-summary").textContent = `${filtered.length.toLocaleString()} matching profiles`;
  $("page-label").textContent = `Page ${currentPage} of ${pageCount}`;
  previousButton.disabled = currentPage <= 1;
  nextButton.disabled = currentPage >= pageCount;
  pagination.hidden = filtered.length === 0;
}

function makeStudentRow(student) {
  const row = document.createElement("tr");
  [
    student.fullName,
    student.email,
    student.course,
    student.yearLevel,
    student.registrationDate,
  ].forEach((value) => {
    const cell = document.createElement("td");
    cell.textContent = value;
    row.append(cell);
  });

  const statusCell = document.createElement("td");
  const status = document.createElement("span");
  status.className = `badge ${student.isComplete ? "complete" : "incomplete"}`;
  status.textContent = student.isComplete ? "Complete" : "Incomplete";
  statusCell.append(status);
  row.append(statusCell);
  return row;
}

function makeMessageRow(message) {
  const row = document.createElement("tr");
  const cell = document.createElement("td");
  cell.className = "empty-cell";
  cell.colSpan = 6;
  cell.textContent = message;
  row.append(cell);
  return row;
}

function showPageNotice(message, isError = false) {
  pageNotice.className = `notice${isError ? " notice-error" : ""}`;
  pageNotice.textContent = message;
  pageNotice.hidden = false;
}
