import { auth, db } from "../../firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";

const $ = (id) => document.getElementById(id);

$("menu-button").addEventListener("click", () => $("sidebar").classList.toggle("open"));
$("signout-button").addEventListener("click", async () => {
  const button = $("signout-button");
  button.disabled = true;
  try {
    await signOut(auth);
    location.replace("login.html");
  } catch (error) {
    console.error("Could not sign out", error);
    showFeedback(`Could not sign out: ${error.message || "Please try again."}`, true);
    button.disabled = false;
  }
});

onAuthStateChanged(auth, async (user) => {
  if (!user) return location.replace("login.html?admin=required");
  try {
    const token = await user.getIdTokenResult(true);
    const role = token.claims.role;
    if (!["admin", "super_admin"].includes(role)) {
      return location.replace("../dashboard.html?access=admin-required");
    }

    document.querySelectorAll("[data-super-admin-only]").forEach((link) => {
      link.hidden = role !== "super_admin";
    });
    $("administrator-role-label").textContent = role === "super_admin" ? "Super Admin" : "Admin";
    $("signed-in-email").textContent = user.email || "Administrator";
    await loadProfile(user, role);
  } catch (error) {
    console.error("Could not verify administrator access", error);
    showFeedback(`Could not verify administrator access: ${error.message || "Please try again."}`, true);
  }
});

async function loadProfile(user, role) {
  $("profile-name").textContent = user.displayName || "Name unavailable";
  $("profile-email").textContent = user.email || "Email unavailable";
  $("profile-department").textContent = "—";
  $("profile-position").textContent = "—";
  $("profile-role").textContent = role === "super_admin" ? "Super Admin" : "Admin";
  $("profile-placeholder").textContent = (user.displayName || user.email || "A").trim().slice(0, 1).toUpperCase();
  $("profile-picture").hidden = true;
  $("profile-picture").removeAttribute("src");
  $("feedback").hidden = true;

  try {
    const snapshot = await getDoc(doc(db, "users", user.uid));
    if (!snapshot.exists()) {
      showFeedback("No users profile exists for this account. Authentication details are shown where available; no profile was created.", false);
      setProfilePicture(user.photoURL);
      return;
    }

    const profile = snapshot.data();
    $("profile-name").textContent = profile.fullName || user.displayName || "Name unavailable";
    $("profile-department").textContent = profile.department || "—";
    $("profile-position").textContent = profile.position || "—";
    setProfilePicture(profile.profilePicture || profile.photoURL || user.photoURL);
  } catch (error) {
    console.error("Could not read the signed-in administrator profile", error);
    showFeedback("Could not read your users profile. Only this account's document was requested; no write was attempted.", true);
    setProfilePicture(user.photoURL);
  }
}

function setProfilePicture(value) {
  if (typeof value !== "string" || !value.trim()) return;
  try {
    const url = new URL(value, window.location.href);
    if (url.protocol !== "https:") return;
    const picture = $("profile-picture");
    picture.src = url.href;
    picture.alt = $("profile-name").textContent;
    picture.hidden = false;
    $("profile-placeholder").hidden = true;
  } catch {
    return;
  }
}

function showFeedback(message, isError) {
  const feedback = $("feedback");
  feedback.classList.toggle("notice-error", isError);
  feedback.classList.toggle("notice-success", false);
  feedback.classList.toggle("notice-warning", !isError);
  feedback.textContent = message;
  feedback.hidden = false;
}
