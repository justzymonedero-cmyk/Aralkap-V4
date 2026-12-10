import { auth, db } from "../../../firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";
import { collection, doc, getCountFromServer, getDoc, getDocs, limit, orderBy, query, Timestamp, where } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";

const $ = (id) => document.getElementById(id);
const rows = $("announcement-rows");
const notice = $("access-notice");
$("menu-button").addEventListener("click", () => $("sidebar").classList.toggle("open"));
$("refresh-dashboard").addEventListener("click", refreshDashboard);
$("signout-button").addEventListener("click", async () => {
  const button = $("signout-button");
  button.disabled = true;
  notice.hidden = true;
  try {
    await signOut(auth);
    location.replace("login.html");
  } catch (error) {
    console.error("Admin dashboard sign-out failed", error);
    notice.hidden = false;
    notice.textContent = `Could not sign out: ${error.message || "Please try again."}`;
    button.disabled = false;
  }
});

onAuthStateChanged(auth, async (user) => {
  if (!user) return location.replace("login.html");
  try {
    const token = await user.getIdTokenResult(true);
    const role = token.claims.role;
    if (!["super_admin", "admin"].includes(role)) {
      return location.replace("../dashboard.html?access=admin-required");
    }
    document.querySelectorAll("[data-super-admin-only]").forEach((link) => {
      link.hidden = role !== "super_admin";
    });
    $("user-email").textContent = user.email || "Administrator";
    $("user-avatar").textContent = (user.email || "A").slice(0, 1).toUpperCase();
    $("role-label").textContent = role === "super_admin" ? "Super Admin · full access" : "Admin · announcements and dashboard";
    $("refresh-dashboard").disabled = false;
    await Promise.all([
      loadAdministratorProfile(user, role),
      loadStudentCount(role),
      loadAnnouncements(),
      loadMaintenance(),
    ]);
  } catch (error) {
    console.error("Admin dashboard load failed", error);
    notice.hidden = false;
    notice.textContent = "Dashboard data could not be loaded. Check Firebase permissions and connection.";
  }
});

async function loadAdministratorProfile(user, role) {
  const profileName = $("profile-name");
  const profileEmail = $("profile-email");
  const profileDepartment = $("profile-department");
  const profilePosition = $("profile-position");
  const profileRole = $("profile-role");
  $("profile-note").hidden = true;
  $("profile-picture").hidden = true;
  $("profile-picture").removeAttribute("src");
  $("profile-placeholder").hidden = false;
  profileName.textContent = user.displayName || "Name unavailable";
  profileEmail.textContent = user.email || "Email unavailable";
  profileDepartment.textContent = "—";
  profilePosition.textContent = "—";
  profileRole.textContent = role === "super_admin" ? "Super Admin" : "Admin";
  $("profile-placeholder").textContent = (user.displayName || user.email || "A").trim().slice(0, 1).toUpperCase();
  const authPhotoUrl = safeProfilePictureUrl(user.photoURL);
  if (authPhotoUrl) {
    $("profile-picture").src = authPhotoUrl;
    $("profile-picture").alt = profileName.textContent;
    $("profile-picture").hidden = false;
    $("profile-placeholder").hidden = true;
  }

  try {
    const snapshot = await getDoc(doc(db, "users", user.uid));
    if (!snapshot.exists()) {
      $("profile-note").hidden = false;
      $("profile-note").textContent = "No users profile exists for this account. No profile was created or changed.";
      return;
    }

    const profile = snapshot.data();
    profileName.textContent = profile.fullName || user.displayName || "Name unavailable";
    profileDepartment.textContent = profile.department || "—";
    profilePosition.textContent = profile.position || "—";
    const photoUrl = safeProfilePictureUrl(profile.profilePicture || profile.photoURL);
    if (photoUrl) {
      const picture = $("profile-picture");
      picture.src = photoUrl;
      picture.alt = profileName.textContent;
      picture.hidden = false;
      $("profile-placeholder").hidden = true;
    }
  } catch (error) {
    console.error("Could not load the signed-in administrator profile", error);
    $("profile-note").hidden = false;
    $("profile-note").textContent = "Could not read your users profile. Only this account's profile is requested; no write was attempted.";
  }
}

function safeProfilePictureUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value, window.location.href);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

async function refreshDashboard() {
  const button = $("refresh-dashboard");
  button.disabled = true;
  try {
    const user = auth.currentUser;
    if (!user) return location.replace("login.html");
    const token = await user.getIdTokenResult(true);
    await Promise.all([
      loadAdministratorProfile(user, token.claims.role),
      loadStudentCount(token.claims.role),
      loadAnnouncements(),
      loadMaintenance(),
    ]);
  } catch (error) {
    console.error("Could not refresh dashboard data", error);
    notice.hidden = false;
    notice.textContent = `Dashboard refresh failed: ${error.message || "Check Firebase permissions and connection."}`;
  } finally {
    button.disabled = false;
  }
}

async function loadStudentCount(role) {
  const count = $("student-count");
  const explanation = $("student-count-explanation");
  if (role !== "super_admin") {
    count.textContent = "Unavailable";
    explanation.textContent = "Student profile counts are available to Super Admins only.";
    return;
  }

  try {
    const snapshot = await getCountFromServer(
      query(
        collection(db, "users"),
        where("studentInformationComplete", "==", true),
      ),
    );
    count.textContent = snapshot.data().count.toLocaleString();
    explanation.textContent = "Complete Firestore student profiles; this is not a Firebase Authentication account count.";
  } catch (error) {
    count.textContent = "Unavailable";
    explanation.textContent = error.code === "permission-denied"
      ? "Current Firestore rules deny this count. Super Admin users read access must be approved and published first."
      : `Student profile count unavailable: ${error.message || "Check the connection and try again."}`;
    console.error("Could not count student profiles", error);
  }
}

async function loadAnnouncements() {
  try {
    const now = Timestamp.now();
    const published = query(
      collection(db, "announcements"),
      where("status", "==", "published"),
      where("publishAt", "<=", now),
      where("expiresAt", ">", now)
    );
    const [countSnapshot, recentSnapshot] = await Promise.all([
      getCountFromServer(published),
      getDocs(query(collection(db, "announcements"), orderBy("updatedAt", "desc"), limit(6))),
    ]);
    $("announcement-count").textContent = countSnapshot.data().count.toLocaleString();
    renderAnnouncements(recentSnapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
  } catch (error) {
    $("announcement-count").textContent = "Unavailable";
    rows.innerHTML = '<tr><td colspan="4" class="empty-cell">Announcements unavailable (collection may not exist or access is denied).</td></tr>';
    console.error("Could not load announcements", error);
  }
}

function renderAnnouncements(items) {
  rows.replaceChildren();
  if (!items.length) {
    rows.innerHTML = '<tr><td colspan="4" class="empty-cell">No announcements found.</td></tr>';
    return;
  }
  items.forEach((item) => {
    const row = document.createElement("tr");
    const title = document.createElement("td"); title.textContent = item.title || "Untitled announcement";
    const type = document.createElement("td"); type.textContent = item.type || "Update";
    const status = document.createElement("td"); const badge = document.createElement("span");
    badge.className = `badge ${item.status === "published" ? "published" : "draft"}`;
    badge.textContent = item.status || "Draft"; status.append(badge);
    const date = document.createElement("td"); date.textContent = formatDate(item.publishedAt || item.updatedAt || item.createdAt);
    row.append(title, type, status, date); rows.append(row);
  });
}

async function loadMaintenance() {
  try {
    const snapshot = await getDoc(doc(db, "settings", "maintenance"));
    if (!snapshot.exists()) {
      $("maintenance-status").textContent = "Not configured";
      $("maintenance-detail").textContent = "No maintenance setting found";
      return;
    }
    const data = snapshot.data();
    $("maintenance-status").textContent = data.enabled ? "Active" : "Inactive";
    $("maintenance-detail").textContent = data.enabled ? (data.message || "Maintenance notice enabled") : "No active maintenance notice";
  } catch (error) {
    $("maintenance-status").textContent = "Unavailable";
    $("maintenance-detail").textContent = "Could not read maintenance setting";
    console.error("Could not read maintenance setting", error);
  }
}

function formatDate(value) {
  const date = value?.toDate ? value.toDate() : value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(date) : "—";
}
