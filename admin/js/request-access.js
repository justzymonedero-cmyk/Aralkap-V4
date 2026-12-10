import { auth } from "../../firebase-config.js";
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";

const $ = (id) => document.getElementById(id);
const loginForm = $("application-login-form");
const applicationPanel = $("application-panel");

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = loginForm.querySelector("button[type=submit]");
  button.disabled = true;
  $("login-error").textContent = "";
  try {
    await signInWithEmailAndPassword(auth, $("login-email").value.trim(), $("login-password").value);
  } catch (error) {
    $("login-error").textContent = error.code?.startsWith("auth/")
      ? "Sign-in failed. Check your email and password."
      : error.message || "Could not sign in.";
  } finally {
    button.disabled = false;
  }
});

$("signout-button").addEventListener("click", async () => {
  const button = $("signout-button");
  button.disabled = true;
  try {
    await signOut(auth);
    location.replace("request-access.html");
  } catch (error) {
    console.error("Could not sign out from the request page", error);
    showFeedback(`Could not sign out: ${error.message || "Please try again."}`, true);
    button.disabled = false;
  }
});

onAuthStateChanged(auth, async (user) => {
  $("feedback").hidden = true;
  if (!user) {
    loginForm.hidden = false;
    applicationPanel.hidden = true;
    return;
  }

  loginForm.hidden = true;
  applicationPanel.hidden = false;
  $("account-email").textContent = user.email || "Signed-in account";
  try {
    const token = await user.getIdTokenResult(true);
    if (["admin", "super_admin"].includes(token.claims.role)) {
      $("account-message").textContent = "This account already has Admin access.";
    } else {
      $("account-message").textContent = "No application was submitted. Current Firestore rules deny client access to adminRequests; submitting an application and checking its status require a trusted backend.";
    }
    $("account-message").hidden = false;
  } catch (error) {
    console.error("Could not verify the signed-in account", error);
    showFeedback(`Could not verify your account: ${error.message || "Please try again."}`, true);
  }
});

function showFeedback(message, isError) {
  const feedback = $("feedback");
  feedback.classList.toggle("notice-error", isError);
  feedback.classList.toggle("notice-success", !isError);
  feedback.textContent = message;
  feedback.hidden = false;
}
