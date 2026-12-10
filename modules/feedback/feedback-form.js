import { auth, db } from "../../firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";
import {
  addDoc,
  collection,
  doc,
  getDoc,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";

const dialog = document.getElementById("feedback-dialog");
const form = document.getElementById("feedback-form");
const submitButton = document.getElementById("feedback-submit");
const cancelButton = document.getElementById("feedback-cancel");
const closeButton = document.getElementById("feedback-close");
const authMessage = document.getElementById("feedback-auth-message");
const loginLink = document.getElementById("feedback-login-link");
const result = document.getElementById("feedback-result");
let currentUser = null;
let authReady = false;
let isSubmitting = false;
const allowedCategories = new Set(["Bug Report", "Feature Request", "General Feedback"]);

document.querySelectorAll("[data-open-feedback]").forEach((button) => {
  button.addEventListener("click", () => {
    result.textContent = "";
    result.classList.remove("error");
    dialog.showModal();
  });
});

if (window.location.hash === "#feedback-dialog") {
  result.textContent = "";
  result.classList.remove("error");
  dialog.showModal();
}

cancelButton.addEventListener("click", () => dialog.close());
closeButton.addEventListener("click", () => dialog.close());
dialog.addEventListener("cancel", (event) => {
  if (isSubmitting) event.preventDefault();
});
form.addEventListener("submit", submitFeedback);
form.addEventListener("change", updateRatingSelection);

onAuthStateChanged(auth, (user) => {
  authReady = true;
  currentUser = user;
  submitButton.disabled = !user || isSubmitting;
  authMessage.textContent = user
    ? `Signed in as ${user.email || "your AralKap account"}.`
    : "Sign in to your student account before submitting feedback.";
  loginLink.hidden = Boolean(user);
}, (error) => {
  authReady = true;
  currentUser = null;
  submitButton.disabled = true;
  authMessage.textContent = "We could not verify your sign-in. Please refresh the page and try again.";
  loginLink.hidden = false;
  console.error("Could not verify the feedback submitter", error);
});

async function submitFeedback(event) {
  event.preventDefault();
  if (isSubmitting) return;
  const user = auth.currentUser;
  if (!authReady || !user) {
    result.textContent = "Sign in before submitting feedback.";
    result.classList.add("error");
    return;
  }

  const category = document.getElementById("feedback-category").value;
  const message = document.getElementById("feedback-message").value.trim();
  const ratingValue = form.querySelector('input[name="rating"]:checked')?.value || "";
  const rating = ratingValue === "" ? null : Number(ratingValue);
  if (!allowedCategories.has(category)) {
    result.textContent = "Choose a valid feedback category.";
    result.classList.add("error");
    return;
  }
  if (!message || message.length > 2000) {
    result.textContent = "Enter a message between 1 and 2,000 characters.";
    result.classList.add("error");
    return;
  }
  if (rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > 5)) {
    result.textContent = "Choose a rating from 1 to 5 stars, or leave it blank.";
    result.classList.add("error");
    return;
  }
  if (window.location.pathname.length > 250) {
    result.textContent = "This page address is too long to attach to feedback.";
    result.classList.add("error");
    return;
  }

  setSubmitting(true);
  result.textContent = "";
  result.classList.remove("error");

  try {
    const profileSnapshot = await getDoc(doc(db, "users", user.uid));
    if (!profileSnapshot.exists()) {
      result.textContent = "Your student profile could not be found. Complete student setup before sending feedback.";
      result.classList.add("error");
      return;
    }

    const profile = profileSnapshot.data();
    const studentName = [profile.fullName, profile.name]
      .find((value) => typeof value === "string"
        && value.trim().length > 0
        && value.length <= 120) || "";
    if (!studentName || !user.email) {
      result.textContent = "Your student name or authenticated email is unavailable. Update your account information and try again.";
      result.classList.add("error");
      return;
    }

    await addDoc(collection(db, "feedback"), {
      uid: user.uid,
      studentName,
      studentEmail: user.email,
      category,
      message,
      rating,
      page: window.location.pathname,
      status: "new",
      createdAt: serverTimestamp(),
    });

    form.reset();
    updateRatingSelection();
    result.textContent = "Thank you. Your feedback was submitted successfully.";
  } catch (error) {
    console.error("Could not submit student feedback", error);
    result.textContent = error.code === "permission-denied"
      ? "Your feedback could not be accepted for this account. Sign in with an AralKap student account and try again."
      : `Feedback could not be submitted. ${error.message || "Please try again."}`;
    result.classList.add("error");
  } finally {
    setSubmitting(false);
  }
}

function updateRatingSelection() {
  form.querySelectorAll(".feedback-rating-options label").forEach((label) => {
    label.classList.toggle("is-selected", label.querySelector("input").checked);
  });
}

function setSubmitting(submitting) {
  isSubmitting = submitting;
  submitButton.disabled = submitting || !currentUser;
  cancelButton.disabled = submitting;
  closeButton.disabled = submitting;
  submitButton.textContent = submitting ? "Submitting…" : "Submit Feedback";
}
