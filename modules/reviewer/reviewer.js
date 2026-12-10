import { auth, db } from "../../firebase-config.js";
import { hasCompleteStudentInformation } from "../student/student-information.js";
import {
  onAuthStateChanged,
  reload,
  signOut,
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";
import {
  addDoc,
  collection,
  doc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";

const MAX_SOURCE_LENGTH = 16000;
const MAX_SAVED_REVIEWERS = 3;
const DEFAULT_REVIEWER_GATEWAY_BASE_URL = "http://127.0.0.1:3000";
const configuredGatewayBaseUrl =
  typeof window.ARALKAP_GATEWAY_BASE_URL === "string"
    ? window.ARALKAP_GATEWAY_BASE_URL.trim()
    : "";
const REVIEWER_GATEWAY_BASE_URL = (
  configuredGatewayBaseUrl || DEFAULT_REVIEWER_GATEWAY_BASE_URL
).replace(/\/+$/, "");
const form = document.getElementById("reviewer-form");
const fileInput = document.getElementById("study-file");
const textInput = document.getElementById("study-text");
const titleInput = document.getElementById("reviewer-title");
const subjectInput = document.getElementById("reviewer-subject");
const status = document.getElementById("reviewer-status");
const generateButton = document.getElementById("generate-reviewer");
const savedList = document.getElementById("saved-reviewers");
const savedCount = document.getElementById("reviewer-count");
const output = document.getElementById("study-output");
let currentUser = null;
let currentStudySet = null;
let readProgressHandler = null;

document.querySelectorAll("[data-account-signout]").forEach((button) => {
  button.addEventListener("click", async () => {
    await signOut(auth);
    window.location.href = "../login.html";
  });
});

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    window.location.href = "../login.html";
    return;
  }
  try {
    await reload(user);
    if (!user.emailVerified || !(await hasCompleteStudentInformation(user))) {
      window.location.href = "../signup.html?signup=verify";
      return;
    }
    currentUser = user;
    const savedReviewers = await loadSavedReviewers();
    const requestedReviewerId = new URLSearchParams(window.location.search).get("reviewer");
    if (requestedReviewerId) {
      const requestedReviewer = savedReviewers.docs.find(
        (reviewer) => reviewer.id === requestedReviewerId,
      );
      if (requestedReviewer) {
        renderStudySet({ id: requestedReviewer.id, ...requestedReviewer.data() });
      } else {
        setStatus("That saved reviewer is no longer available.", true);
      }
    }
  } catch (error) {
    setStatus(error.message || "Could not load your reviewers.", true);
  }
});

function setStatus(text, isError = false) {
  status.textContent = text;
  status.classList.toggle("is-error", isError);
}

fileInput.addEventListener("change", async () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  if (file.size > 10 * 1024 * 1024) {
    fileInput.value = "";
    setStatus("Choose a file smaller than 10 MB.", true);
    return;
  }
  setStatus("Reading your file…");
  try {
    textInput.value = await extractText(file);
    if (!titleInput.value.trim())
      titleInput.value = file.name.replace(/\.[^.]+$/, "");
    setStatus(
      textInput.value.trim()
        ? "Text extracted. Review it before generating."
        : "No text found in this file.",
      !textInput.value.trim(),
    );
  } catch (error) {
    textInput.value = "";
    setStatus(error.message || "Could not read this file.", true);
  }
});

async function extractText(file) {
  const extension = file.name.split(".").pop().toLowerCase();
  if (["txt", "md", "csv"].includes(extension))
    return (await file.text()).slice(0, MAX_SOURCE_LENGTH);

  if (extension === "pdf") {
    const pdfjs = await import(
      "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs"
    );
    pdfjs.GlobalWorkerOptions.workerSrc =
      "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs";
    const pdf = await pdfjs.getDocument({
      data: new Uint8Array(await file.arrayBuffer()),
    }).promise;
    const pages = [];
    for (let pageNumber = 1; pageNumber <= Math.min(pdf.numPages, 40); pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      pages.push(
        `[Page ${pageNumber}]\n${content.items.map((item) => item.str || "").join(" ")}`,
      );
      if (pages.join("\n\n").length >= MAX_SOURCE_LENGTH) break;
    }
    return pages.join("\n\n").slice(0, MAX_SOURCE_LENGTH);
  }

  if (extension === "docx" || extension === "pptx") {
    const JSZip = (await import("https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm")).default;
    const archive = await JSZip.loadAsync(await file.arrayBuffer());
    const documentPath =
      extension === "docx" ? "word/document.xml" : null;
    const slidePaths =
      extension === "pptx"
        ? Object.keys(archive.files)
            .filter((path) => /^ppt\/slides\/slide\d+\.xml$/.test(path))
            .sort((left, right) => {
              const leftNumber = Number(left.match(/slide(\d+)/)?.[1]);
              const rightNumber = Number(right.match(/slide(\d+)/)?.[1]);
              return leftNumber - rightNumber;
            })
        : [];
    const paths = documentPath
      ? [documentPath]
      : slidePaths;
    if (!paths.length || paths.some((path) => !archive.file(path)))
      throw new Error("This document does not contain readable lesson text.");

    const blocks = [];
    for (const [index, path] of paths.entries()) {
      const xml = await archive.file(path).async("text");
      const parsed = new DOMParser().parseFromString(xml, "application/xml");
      if (parsed.querySelector("parsererror"))
        throw new Error("Could not read the text structure in this document.");
      const text = extension === "docx"
        ? Array.from(parsed.getElementsByTagNameNS("*", "p"))
            .map((paragraph) =>
              Array.from(paragraph.getElementsByTagNameNS("*", "t"))
                .map((node) => node.textContent || "")
                .join(""),
            )
            .filter(Boolean)
            .join("\n")
        : Array.from(parsed.getElementsByTagNameNS("*", "t"))
            .map((node) => node.textContent || "")
            .filter(Boolean)
            .join(" ");
      blocks.push(
        extension === "pptx" ? `[Slide ${index + 1}]\n${text}` : text,
      );
      if (blocks.join("\n\n").length >= MAX_SOURCE_LENGTH) break;
    }
    return blocks.join("\n\n").slice(0, MAX_SOURCE_LENGTH);
  }

  throw new Error("Use a PDF, DOCX, PPTX, TXT, Markdown, or CSV file.");
}

async function requestReviewerGateway(path, payload) {
  if (!currentUser) {
    throw new Error("Sign in again to use Reviewer AI.");
  }

  let token;
  try {
    token = await currentUser.getIdToken();
  } catch {
    throw new Error("Your sign-in session could not be verified. Sign in again.");
  }

  let response;
  try {
    response = await fetch(`${REVIEWER_GATEWAY_BASE_URL}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error(
      `Could not connect to the local AI gateway at ${REVIEWER_GATEWAY_BASE_URL}. Check that it is running and allows this website origin.`,
    );
  }

  let result = null;
  try {
    result = await response.json();
  } catch {
    if (response.ok) {
      throw new Error("The AI gateway returned an unreadable response.");
    }
  }

  if (!response.ok) {
    const errors = {
      401: "Your session has expired. Sign in again.",
      403: "Your account is not authorized to use Reviewer AI.",
      400: "The submitted text or context is invalid. Check its length and try again.",
      413: "The selected source or context is too large.",
      422: "The submitted text or context is invalid. Check its length and try again.",
      429: "Too many AI requests. Please wait a moment and try again.",
      502: "The local AI backend is unavailable. Check that Acassistant is running.",
      503: "The local AI backend is unavailable. Check that Acassistant is running.",
    };
    throw new Error(
      errors[response.status] ||
        result?.error ||
        result?.detail ||
        "The Reviewer AI request could not be completed.",
    );
  }

  return result;
}

function cleanStringList(value) {
  return Array.isArray(value)
    ? value.filter((item) => typeof item === "string")
    : [];
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function serializeComparisonsForFirestore(comparisons) {
  return comparisons.map((comparison) => ({
    ...comparison,
    rows: comparison.rows.map((row) =>
      Object.fromEntries(row.map((cell, index) => [`cell${index}`, cell])),
    ),
  }));
}

async function generateStudySet(notes) {
  const result = await requestReviewerGateway("/reviewer/generate", {
    sourceText: notes.slice(0, MAX_SOURCE_LENGTH),
  });
  if (
    !isRecord(result) ||
    typeof result.summary !== "string" ||
    !result.summary.trim() ||
    !Array.isArray(result.keyPoints) ||
    !result.keyPoints.every((item) => typeof item === "string")
  )
    throw new Error("The AI response was incomplete. Try generating again.");

  result.subjectName =
    typeof result.subjectName === "string" ? result.subjectName : "";
  result.topicTitle =
    typeof result.topicTitle === "string" ? result.topicTitle : "";
  result.description =
    typeof result.description === "string" ? result.description : "";
  result.overview = typeof result.overview === "string" ? result.overview : "";
  result.learningObjectives = cleanStringList(result.learningObjectives);
  result.keyPoints = cleanStringList(result.keyPoints);
  result.importantPoints = cleanStringList(result.importantPoints);
  result.quickSummary = cleanStringList(result.quickSummary);
  result.supplementaryNotes = cleanStringList(result.supplementaryNotes);
  result.terms = Array.isArray(result.terms) ? result.terms : [];
  result.sections = Array.isArray(result.sections) ? result.sections : [];
  result.examples = Array.isArray(result.examples) ? result.examples : [];
  result.comparisons = Array.isArray(result.comparisons) ? result.comparisons : [];
  result.commonMistakes = Array.isArray(result.commonMistakes)
    ? result.commonMistakes
    : [];
  result.practiceQuestions = Array.isArray(result.practiceQuestions)
    ? result.practiceQuestions
    : [];
  result.flashcards = Array.isArray(result.flashcards) ? result.flashcards : [];
  const sourceLabels = new Set(
    [...notes.matchAll(/\[(Page|Slide) \d+\]/g)].map((match) => match[0]),
  );
  const cleanReferences = (item) => ({
    ...item,
    sourceRefs: Array.isArray(item.sourceRefs)
      ? item.sourceRefs.filter(
          (reference) =>
            typeof reference === "string" && sourceLabels.has(reference),
        )
      : [],
  });
  result.terms = result.terms
    .filter(
      (item) =>
        isRecord(item) &&
        typeof item.term === "string" &&
        item.term.trim() &&
        typeof item.definition === "string" &&
        item.definition.trim(),
    )
    .map(cleanReferences);
  result.sections = result.sections
    .filter(
      (item) =>
        isRecord(item) &&
        typeof item.heading === "string" &&
        item.heading.trim(),
    )
    .map((item) => ({
      ...cleanReferences(item),
      content: typeof item.content === "string" ? item.content : "",
      bullets: cleanStringList(item.bullets),
    }))
    .filter((item) => item.content.trim() || item.bullets.length);
  result.examples = result.examples
    .filter(
      (item) =>
        isRecord(item) &&
        typeof item.content === "string" &&
        item.content.trim(),
    )
    .map(cleanReferences);
  result.comparisons = result.comparisons.filter(
    (item) =>
      isRecord(item) &&
      Array.isArray(item.columns) &&
      item.columns.length > 1 &&
      item.columns.length <= 4 &&
      item.columns.every((column) => typeof column === "string") &&
      Array.isArray(item.rows) &&
      item.rows.length > 0 &&
      item.rows.every(
        (row) =>
          Array.isArray(row) &&
          row.length === item.columns.length &&
          row.every((cell) => typeof cell === "string"),
      ),
  ).map(cleanReferences);
  result.commonMistakes = result.commonMistakes.filter(
    (item) =>
      isRecord(item) &&
      typeof item.misconception === "string" &&
      typeof item.correction === "string",
  ).map(cleanReferences);
  result.practiceQuestions = result.practiceQuestions
    .filter(
      (item) =>
        isRecord(item) &&
        typeof item.question === "string" &&
        item.question.trim() &&
        typeof item.answer === "string" &&
        item.answer.trim() &&
        typeof item.explanation === "string" &&
        item.explanation.trim() &&
        (item.type !== "multiple-choice" ||
          (Array.isArray(item.options) &&
            item.options.length === 4 &&
            item.options.every(
              (option) => typeof option === "string" && option.trim(),
            ) &&
            item.options.includes(item.answer))),
    )
    .map((item) => ({
      ...cleanReferences(item),
      type: [
        "multiple-choice",
        "identification",
        "true-false",
        "short-answer",
        "application",
      ].includes(item.type)
        ? item.type
        : "short-answer",
      options: cleanStringList(item.options),
    }));
  result.flashcards = result.flashcards
    .filter(
      (item) =>
        isRecord(item) &&
        typeof item.question === "string" &&
        item.question.trim() &&
        typeof item.answer === "string" &&
        item.answer.trim(),
    )
    .map(cleanReferences);
  result.estimatedStudyMinutes = Number.isFinite(
    Number(result.estimatedStudyMinutes),
  )
    ? Math.max(1, Math.round(Number(result.estimatedStudyMinutes)))
    : Math.max(5, Math.ceil(notes.split(/\s+/).length / 180));
  return result;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!currentUser) return;
  const notes = textInput.value.trim();
  if (notes.length < 100) {
    setStatus("Add at least 100 characters of study text first.", true);
    return;
  }
  generateButton.disabled = true;
  setStatus("Organizing your source into a study reviewer…");
  let reviewerSaved = false;
  let reviewerLimitApplied = false;
  try {
    const studySet = await generateStudySet(notes.slice(0, MAX_SOURCE_LENGTH));
    const title =
      titleInput.value.trim() || fileInput.files?.[0]?.name || "Study reviewer";
    const subjectName = subjectInput.value.trim() || studySet.subjectName || "";
    const savedSet = {
      title,
      subjectName,
      topicTitle: studySet.topicTitle || title,
      description: studySet.description || "",
      sourceName: fileInput.files?.[0]?.name || "Pasted notes",
      sourceFormat: fileInput.files?.[0]?.name.split(".").pop()?.toLowerCase() || "text",
      settings: { mode: "comprehensive" },
      summary: studySet.summary,
      overview: studySet.overview || studySet.summary,
      learningObjectives: studySet.learningObjectives,
      keyPoints: studySet.keyPoints,
      terms: studySet.terms,
      sections: studySet.sections,
      examples: studySet.examples,
      comparisons: serializeComparisonsForFirestore(studySet.comparisons),
      importantPoints: studySet.importantPoints,
      commonMistakes: studySet.commonMistakes,
      quickSummary: studySet.quickSummary,
      practiceQuestions: studySet.practiceQuestions,
      flashcards: studySet.flashcards,
      supplementaryNotes: studySet.supplementaryNotes,
      estimatedStudyMinutes: studySet.estimatedStudyMinutes,
      progress: { understood: [], bookmarked: [], flashcardsReviewed: [] },
      createdAt: serverTimestamp(),
    };
    const documentRef = await addDoc(
      collection(db, "users", currentUser.uid, "reviewers"),
      savedSet,
    );
    reviewerSaved = true;
    renderStudySet({ id: documentRef.id, ...savedSet, createdAt: new Date() });
    const removedCount = await removeExcessSavedReviewers();
    reviewerLimitApplied = true;
    await loadSavedReviewers();
    setStatus(
      removedCount
        ? `${removedCount} older ${removedCount === 1 ? "reviewer was" : "reviewers were"} removed to keep your 3 most recent.`
        : "Reviewer saved to your account.",
    );
  } catch (error) {
    const message = error.message || "Could not create the reviewer.";
    setStatus(
      reviewerSaved
        ? reviewerLimitApplied
          ? `Reviewer saved, but the saved list could not be refreshed: ${message}`
          : `Reviewer saved, but the 3-reviewer limit could not be applied: ${message}`
        : message,
      true,
    );
  } finally {
    generateButton.disabled = false;
  }
});

async function removeExcessSavedReviewers() {
  const savedQuery = query(
    collection(db, "users", currentUser.uid, "reviewers"),
    orderBy("createdAt", "desc"),
  );
  const snapshot = await getDocs(savedQuery);
  const excessReviewers = snapshot.docs.slice(MAX_SAVED_REVIEWERS);
  for (let index = 0; index < excessReviewers.length; index += 500) {
    const batch = writeBatch(db);
    excessReviewers
      .slice(index, index + 500)
      .forEach((reviewer) => batch.delete(reviewer.ref));
    await batch.commit();
  }
  return excessReviewers.length;
}

async function loadSavedReviewers() {
  const savedQuery = query(
    collection(db, "users", currentUser.uid, "reviewers"),
    orderBy("createdAt", "desc"),
  );
  const snapshot = await getDocs(savedQuery);
  savedList.replaceChildren();
  savedCount.textContent = `${snapshot.size} ${snapshot.size === 1 ? "reviewer" : "reviewers"}`;
  if (snapshot.empty) {
    const empty = document.createElement("p");
    empty.className = "feature-empty";
    empty.textContent = "No saved reviewers yet.";
    savedList.append(empty);
    return snapshot;
  }
  snapshot.docs.forEach((item) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "saved-reviewer-button";
    button.textContent = item.data().title || "Study reviewer";
    button.addEventListener("click", () =>
      renderStudySet({ id: item.id, ...item.data() }),
    );
    savedList.append(button);
  });
  return snapshot;
}

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text != null) element.textContent = text;
  return element;
}

function addFormattedText(parent, text, terms = []) {
  const termNames = terms
    .map((item) => item.term)
    .filter((term) => typeof term === "string" && term.length > 1)
    .sort((left, right) => right.length - left.length);
  const boldTerms = termNames.length
    ? `|(${termNames.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`
    : "";
  const matcher = new RegExp(`\\*\\*([^*]+)\\*\\*${boldTerms}`, "gi");
  const blocks = String(text || "").split(/```([\s\S]*?)```/g);
  blocks.forEach((block, index) => {
    if (!block.trim()) return;
    if (index % 2 === 1) {
      parent.append(createElement("pre", "reviewer-code", block.trim()));
      return;
    }
    block.split(/\n{2,}/).forEach((paragraph) => {
      const trimmed = paragraph.trim();
      if (!trimmed) return;
      const element = createElement("p");
      let cursor = 0;
      for (const match of trimmed.matchAll(matcher)) {
        element.append(document.createTextNode(trimmed.slice(cursor, match.index)));
        element.append(createElement("strong", "", match[1] || match[2]));
        cursor = match.index + match[0].length;
      }
      element.append(document.createTextNode(trimmed.slice(cursor)));
      parent.append(element);
    });
  });
}

function normalizeSections(studySet) {
  const sections = [];
  if (studySet.learningObjectives?.length) {
    sections.push({
      heading: "Learning objectives",
      bullets: studySet.learningObjectives,
    });
  }
  if (studySet.overview || studySet.summary) {
    sections.push({
      heading: "Topic overview",
      content: studySet.overview || studySet.summary,
    });
  }
  if (studySet.terms?.length) sections.push({ heading: "Key concepts and definitions", kind: "terms" });
  sections.push(...(studySet.sections || []));
  if (studySet.examples?.length) sections.push({ heading: "Examples and applications", kind: "examples" });
  if (studySet.comparisons?.length) sections.push({ heading: "Compare and contrast", kind: "comparisons" });
  if (studySet.importantPoints?.length || studySet.keyPoints?.length) {
    sections.push({
      heading: "Important points to remember",
      bullets: studySet.importantPoints?.length ? studySet.importantPoints : studySet.keyPoints,
    });
  }
  if (studySet.commonMistakes?.length) sections.push({ heading: "Common mistakes and misconceptions", kind: "mistakes" });
  if (studySet.quickSummary?.length) {
    sections.push({ heading: "Quick summary", bullets: studySet.quickSummary });
  }
  if (studySet.practiceQuestions?.length) sections.push({ heading: "Practice questions and answer key", kind: "questions" });
  if (studySet.flashcards?.length) sections.push({ heading: "Flashcards", kind: "flashcards" });
  if (studySet.supplementaryNotes?.length) {
    sections.push({
      heading: "Supplementary explanations",
      bullets: studySet.supplementaryNotes,
      supplementary: true,
    });
  }

  if (!sections.length) {
    sections.push({ heading: "Key points", bullets: studySet.keyPoints || [] });
  }
  return sections;
}

function renderStudySet(studySet) {
  currentStudySet = studySet;
  markReviewerStudied(studySet);
  const progress = {
    understood: Array.isArray(studySet.progress?.understood)
      ? studySet.progress.understood
      : [],
    bookmarked: Array.isArray(studySet.progress?.bookmarked)
      ? studySet.progress.bookmarked
      : [],
    flashcardsReviewed: Array.isArray(studySet.progress?.flashcardsReviewed)
      ? studySet.progress.flashcardsReviewed
      : [],
  };
  studySet.progress = progress;
  const sections = normalizeSections(studySet);
  output.replaceChildren();
  output.hidden = false;
  output.scrollIntoView({ behavior: "smooth", block: "start" });

  const readingTrack = createElement("div", "reviewer-reading-track");
  readingTrack.setAttribute("aria-label", "Reading progress");
  readingTrack.setAttribute("role", "progressbar");
  readingTrack.setAttribute("aria-valuemin", "0");
  readingTrack.setAttribute("aria-valuemax", "100");
  readingTrack.setAttribute("aria-valuenow", "0");
  const readingBar = createElement("span");
  readingTrack.append(readingBar);
  output.append(readingTrack);

  const cover = createElement("header", "reviewer-cover");
  cover.append(createElement("span", "feature-eyebrow", "STUDY REVIEWER"));
  cover.append(createElement("h2", "", studySet.title || "Study reviewer"));
  if (studySet.description) cover.append(createElement("p", "", studySet.description));
  const metadata = createElement("div", "reviewer-cover-meta");
  [
    studySet.subjectName,
    studySet.topicTitle,
    studySet.sourceName,
    formatCreatedDate(studySet.createdAt),
    studySet.estimatedStudyMinutes
      ? `${studySet.estimatedStudyMinutes} min study`
      : "",
  ].filter((value, index, values) => value && values.indexOf(value) === index)
    .forEach((value) => metadata.append(createElement("span", "", value)));
  cover.append(metadata);
  output.append(cover);

  const toolbar = createElement("div", "reviewer-toolbar");
  const search = createElement("input", "reviewer-search");
  search.type = "search";
  search.placeholder = "Search this reviewer…";
  search.setAttribute("aria-label", "Search within reviewer");
  toolbar.append(search);
  const printButton = createElement("button", "reviewer-action-button", "Print");
  printButton.type = "button";
  printButton.addEventListener("click", () => window.print());
  const exportButton = createElement("button", "reviewer-action-button", "Export");
  exportButton.type = "button";
  exportButton.addEventListener("click", () => exportStudySet(studySet));
  const assistantButton = createElement("button", "reviewer-action-button", "Ask Acassistant");
  assistantButton.type = "button";
  assistantButton.addEventListener("click", () =>
    openAssistantPanel(
      "Entire reviewer",
      getStudySetContext(studySet).slice(0, 8000),
    ),
  );
  toolbar.append(printButton, exportButton, assistantButton);

  const layout = createElement("div", "reviewer-layout");
  const sidebar = createElement("aside", "reviewer-sidebar");
  const progressCard = createElement("section", "reviewer-progress-card");
  progressCard.append(createElement("h3", "", "Study progress"));
  const progressLabel = createElement("p", "reviewer-progress-label");
  progressCard.append(progressLabel);
  const progressTrack = createElement("div", "reviewer-progress-track");
  progressTrack.setAttribute("role", "progressbar");
  progressTrack.setAttribute("aria-label", "Sections understood");
  progressTrack.setAttribute("aria-valuemin", "0");
  progressTrack.setAttribute("aria-valuemax", "100");
  const progressBar = createElement("span");
  progressTrack.append(progressBar);
  progressCard.append(progressTrack);
  const readingLabel = createElement("p", "reviewer-reading-label", "Reading progress");
  progressCard.append(readingLabel);
  const readingProgressTrack = createElement("div", "reviewer-progress-track");
  readingProgressTrack.setAttribute("role", "progressbar");
  readingProgressTrack.setAttribute("aria-label", "Reading progress");
  readingProgressTrack.setAttribute("aria-valuemin", "0");
  readingProgressTrack.setAttribute("aria-valuemax", "100");
  const readingProgressBar = createElement("span");
  readingProgressTrack.append(readingProgressBar);
  progressCard.append(readingProgressTrack);
  const toc = createElement("section", "reviewer-toc");
  toc.append(createElement("h3", "", "Contents"));
  const tocNav = createElement("nav");
  tocNav.setAttribute("aria-label", "Reviewer sections");
  toc.append(tocNav);
  sidebar.append(progressCard, toc);

  const content = createElement("div", "reviewer-content");
  const assistantPanel = buildAssistantPanel();
  content.append(assistantPanel);
  const sectionElements = [];
  const termNames = studySet.terms || [];
  sections.forEach((section, index) => {
    const sectionId = `section-${index}`;
    const article = createElement("article", "reviewer-section");
    article.id = `reviewer-${sectionId}`;
    article.dataset.sectionId = sectionId;
    const sectionHeading = createElement("div", "reviewer-section-heading");
    sectionHeading.append(createElement("span", "reviewer-section-number", String(index + 1).padStart(2, "0")));
    sectionHeading.append(createElement("h2", "", section.heading || `Section ${index + 1}`));
    article.append(sectionHeading);
    if (section.supplementary) {
      article.append(createElement("p", "reviewer-callout", "Supplementary explanation — not stated directly in the source material."));
    }
    renderSectionContent(article, section, studySet, termNames);
    if (section.sourceRefs?.length) {
      article.append(createElement("p", "reviewer-reference", `Source: ${section.sourceRefs.join(", ")}`));
    }
    const actions = createElement("div", "reviewer-section-actions");
    const understood = createElement(
      "button",
      progress.understood.includes(sectionId) ? "is-active" : "",
      progress.understood.includes(sectionId) ? "Understood" : "Mark understood",
    );
    understood.type = "button";
    understood.setAttribute("aria-pressed", String(progress.understood.includes(sectionId)));
    understood.addEventListener("click", async () => {
      const next = toggleValue(currentStudySet.progress.understood, sectionId);
      if (!(await saveProgress("understood", next, understood))) return;
      understood.classList.toggle("is-active", next.includes(sectionId));
      understood.textContent = next.includes(sectionId) ? "Understood" : "Mark understood";
      understood.setAttribute("aria-pressed", String(next.includes(sectionId)));
      updateProgress();
    });
    const bookmark = createElement(
      "button",
      progress.bookmarked.includes(sectionId) ? "is-active" : "",
      progress.bookmarked.includes(sectionId) ? "Bookmarked" : "Bookmark section",
    );
    bookmark.type = "button";
    bookmark.setAttribute("aria-pressed", String(progress.bookmarked.includes(sectionId)));
    bookmark.addEventListener("click", async () => {
      const next = toggleValue(currentStudySet.progress.bookmarked, sectionId);
      if (!(await saveProgress("bookmarked", next, bookmark))) return;
      bookmark.classList.toggle("is-active", next.includes(sectionId));
      bookmark.textContent = next.includes(sectionId) ? "Bookmarked" : "Bookmark section";
      bookmark.setAttribute("aria-pressed", String(next.includes(sectionId)));
    });
    const askButton = createElement("button", "", "Ask about this section");
    askButton.type = "button";
    askButton.addEventListener("click", () =>
      openAssistantPanel(
        section.heading,
        getSectionContext(section, studySet),
      ),
    );
    actions.append(understood, bookmark, askButton);
    article.append(actions);
    content.append(article);
    sectionElements.push(article);

    const link = createElement("a", "", section.heading || `Section ${index + 1}`);
    link.href = `#reviewer-${sectionId}`;
    link.addEventListener("click", () => {
      window.setTimeout(() => article.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
    });
    tocNav.append(link);
  });
  layout.append(sidebar, content);
  output.append(toolbar, layout);

  function updateProgress() {
    const total = sections.length;
    const completed = currentStudySet.progress.understood.length;
    const percent = total ? Math.min(100, Math.round((completed / total) * 100)) : 0;
    progressLabel.textContent = `${completed} of ${total} sections understood · ${percent}%`;
    progressBar.style.width = `${percent}%`;
    progressTrack.setAttribute("aria-valuenow", String(percent));
  }
  updateProgress();

  search.addEventListener("input", () => {
    const needle = search.value.trim().toLowerCase();
    sectionElements.forEach((article, index) => {
      const visible = !needle || article.textContent.toLowerCase().includes(needle);
      article.hidden = !visible;
      tocNav.children[index].hidden = !visible;
    });
  });

  if (readProgressHandler) window.removeEventListener("scroll", readProgressHandler);
  readProgressHandler = () => {
    const bounds = output.getBoundingClientRect();
    const total = bounds.height - window.innerHeight;
    const readPercent = total <= 0
      ? (bounds.top < window.innerHeight ? 100 : 0)
      : Math.max(0, Math.min(100, Math.round((-bounds.top / total) * 100)));
    readingBar.style.width = `${readPercent}%`;
    readingProgressBar.style.width = `${readPercent}%`;
    readingTrack.setAttribute("aria-valuenow", String(readPercent));
    readingProgressTrack.setAttribute("aria-valuenow", String(readPercent));
  };
  window.addEventListener("scroll", readProgressHandler, { passive: true });
  readProgressHandler();
}

function markReviewerStudied(studySet) {
  if (!currentUser || !studySet.id) return;
  updateDoc(
    doc(db, "users", currentUser.uid, "reviewers", studySet.id),
    { "progress.lastStudiedAt": serverTimestamp() },
  ).catch((error) => {
    console.error("Unable to save reviewer study timestamp:", error);
    setStatus(error.message || "Could not save your study date.", true);
  });
}

function renderSectionContent(article, section, studySet, terms) {
  if (section.content) addFormattedText(article, section.content, terms);
  if (section.bullets?.length) {
    const list = createElement("ul");
    section.bullets.forEach((item) => {
      const li = createElement("li");
      addFormattedText(li, item, terms);
      list.append(li);
    });
    article.append(list);
  }
  if (section.kind === "terms") {
    studySet.terms.forEach((item) => {
      const definition = createElement("div", "reviewer-definition");
      const term = createElement("strong", "", item.term || "Key term");
      definition.append(term);
      addFormattedText(definition, item.definition || "");
      if (item.sourceRefs?.length)
        definition.append(createElement("span", "reviewer-reference", item.sourceRefs.join(", ")));
      article.append(definition);
    });
  }
  if (section.kind === "examples") {
    studySet.examples.forEach((item) => {
      const example = createElement("div", "reviewer-example");
      if (item.title) example.append(createElement("h3", "", item.title));
      addFormattedText(example, item.content || "", terms);
      if (item.sourceRefs?.length)
        example.append(createElement("span", "reviewer-reference", item.sourceRefs.join(", ")));
      article.append(example);
    });
  }
  if (section.kind === "comparisons") {
    studySet.comparisons.forEach((comparison) => {
      const wrapper = createElement("div", "reviewer-table-wrap");
      const table = createElement("table", "reviewer-table");
      if (comparison.title) table.append(createElement("caption", "", comparison.title));
      const head = createElement("thead");
      const headerRow = createElement("tr");
      (comparison.columns || []).forEach((column) =>
        headerRow.append(createElement("th", "", column)),
      );
      head.append(headerRow);
      table.append(head);
      const body = createElement("tbody");
      (comparison.rows || []).forEach((row) => {
        const tr = createElement("tr");
        const cells = Array.isArray(row)
          ? row
          : (comparison.columns || []).map((_, index) => row[`cell${index}`] ?? "");
        cells.forEach((cell) => tr.append(createElement("td", "", String(cell))));
        body.append(tr);
      });
      table.append(body);
      wrapper.append(table);
      if (comparison.sourceRefs?.length)
        wrapper.append(
          createElement(
            "p",
            "reviewer-reference",
            `Source: ${comparison.sourceRefs.join(", ")}`,
          ),
        );
      article.append(wrapper);
    });
  }
  if (section.kind === "mistakes") {
    studySet.commonMistakes.forEach((item) => {
      const callout = createElement("div", "reviewer-callout");
      callout.append(createElement("strong", "", item.misconception || "Common misconception"));
      addFormattedText(callout, item.correction || "");
      if (item.sourceRefs?.length)
        callout.append(
          createElement(
            "span",
            "reviewer-reference",
            `Source: ${item.sourceRefs.join(", ")}`,
          ),
        );
      article.append(callout);
    });
  }
  if (section.kind === "questions") {
    const questions = createElement("ol");
    studySet.practiceQuestions.forEach((item) => {
      const li = createElement("li", "reviewer-question");
      if (item.type)
        li.append(
          createElement(
            "span",
            "reviewer-question-type",
            item.type.replace(/-/g, " "),
          ),
        );
      li.append(createElement("p", "", item.question || ""));
      if (item.options?.length) {
        const options = createElement("ul");
        item.options.forEach((option) => options.append(createElement("li", "", option)));
        li.append(options);
      }
      if (item.sourceRefs?.length)
        li.append(createElement("span", "reviewer-reference", `Source: ${item.sourceRefs.join(", ")}`));
      questions.append(li);
    });
    article.append(questions);
    const answers = createElement("details", "reviewer-answer-key");
    answers.append(createElement("summary", "", "Answer key and explanations"));
    const answerList = createElement("ol");
    studySet.practiceQuestions.forEach((item) => {
      const answer = createElement("li");
      answer.append(createElement("strong", "", item.answer || "Answer not provided"));
      if (item.explanation) addFormattedText(answer, item.explanation, terms);
      answerList.append(answer);
    });
    answers.append(answerList);
    article.append(answers);
  }
  if (section.kind === "flashcards") {
    studySet.flashcards.forEach((item, index) => {
      const flashcardId = `card-${index}`;
      const card = createElement("div", "reviewer-flashcard");
      const question = createElement("p", "", `Q: ${item.question || ""}`);
      const answer = createElement("p", "", `A: ${item.answer || ""}`);
      answer.hidden = true;
      const flip = createElement("button", "", "Show answer");
      flip.type = "button";
      flip.addEventListener("click", () => {
        answer.hidden = !answer.hidden;
        question.hidden = !answer.hidden;
        flip.textContent = answer.hidden ? "Show answer" : "Show question";
      });
      const reviewed = createElement(
        "button",
        currentStudySet.progress.flashcardsReviewed.includes(flashcardId) ? "is-active" : "",
        currentStudySet.progress.flashcardsReviewed.includes(flashcardId) ? "Reviewed" : "Mark reviewed",
      );
      reviewed.type = "button";
      if (item.sourceRefs?.length) {
        card.append(
          createElement("span", "reviewer-reference", `Source: ${item.sourceRefs.join(", ")}`),
        );
      }
      reviewed.addEventListener("click", async () => {
        const next = toggleValue(
          currentStudySet.progress.flashcardsReviewed,
          flashcardId,
        );
        if (!(await saveProgress("flashcardsReviewed", next, reviewed))) return;
        reviewed.classList.toggle("is-active", next.includes(flashcardId));
        reviewed.textContent = next.includes(flashcardId) ? "Reviewed" : "Mark reviewed";
        reviewed.setAttribute("aria-pressed", String(next.includes(flashcardId)));
        card.classList.toggle("is-reviewed", next.includes(flashcardId));
      });
      reviewed.setAttribute(
        "aria-pressed",
        String(currentStudySet.progress.flashcardsReviewed.includes(flashcardId)),
      );
      card.classList.toggle(
        "is-reviewed",
        currentStudySet.progress.flashcardsReviewed.includes(flashcardId),
      );
      card.append(question, answer, flip, reviewed);
      article.append(card);
    });
  }
}

function toggleValue(values, value) {
  return values.includes(value)
    ? values.filter((item) => item !== value)
    : [...values, value];
}

function getSectionContext(section, studySet) {
  const lines = [section.content || "", ...(section.bullets || [])];
  if (section.sourceRefs?.length)
    lines.push(`Source references: ${section.sourceRefs.join(", ")}`);
  if (section.kind === "terms") {
    lines.push(
      ...(studySet.terms || []).map(
        (item) =>
          `${item.term}: ${item.definition}${item.sourceRefs?.length ? ` (Source: ${item.sourceRefs.join(", ")})` : ""}`,
      ),
    );
  } else if (section.kind === "examples") {
    lines.push(
      ...(studySet.examples || []).map(
        (item) =>
          `${item.title || "Example"}: ${item.content}${item.sourceRefs?.length ? ` (Source: ${item.sourceRefs.join(", ")})` : ""}`,
      ),
    );
  } else if (section.kind === "comparisons") {
    lines.push(
      ...(studySet.comparisons || []).map((item) =>
        `${item.title || "Comparison"}\n${item.columns.join(" | ")}\n${item.rows.map((row) => row.join(" | ")).join("\n")}`,
      ),
    );
  } else if (section.kind === "mistakes") {
    lines.push(
      ...(studySet.commonMistakes || []).map(
        (item) => `${item.misconception}: ${item.correction}`,
      ),
    );
  } else if (section.kind === "questions") {
    lines.push(
      ...(studySet.practiceQuestions || []).map(
        (item) =>
          `Question: ${item.question}\nOptions: ${(item.options || []).join(" | ")}\nAnswer: ${item.answer}\nExplanation: ${item.explanation || ""}`,
      ),
    );
  } else if (section.kind === "flashcards") {
    lines.push(
      ...(studySet.flashcards || []).map(
        (item) => `Q: ${item.question}\nA: ${item.answer}`,
      ),
    );
  }
  if (section.heading === "Topic overview")
    lines.push(studySet.summary || "");
  return lines.filter(Boolean).join("\n").slice(0, 5000);
}

function getStudySetContext(studySet) {
  return [
    `Title: ${studySet.title || "Study reviewer"}`,
    `Summary: ${studySet.summary || ""}`,
    ...normalizeSections(studySet).map(
      (section) =>
        `## ${section.heading}\n${getSectionContext(section, studySet)}`,
    ),
  ].join("\n\n");
}

async function saveProgress(field, values, button) {
  if (!currentStudySet?.id) {
    setStatus("Save this reviewer before tracking study progress.", true);
    return false;
  }
  button.disabled = true;
  try {
    await updateDoc(
      doc(db, "users", currentUser.uid, "reviewers", currentStudySet.id),
      { [`progress.${field}`]: values },
    );
    currentStudySet.progress[field] = values;
    return true;
  } catch (error) {
    setStatus(error.message || "Could not save your study progress.", true);
    return false;
  } finally {
    button.disabled = false;
  }
}

function buildAssistantPanel() {
  const panel = createElement("section", "reviewer-assistant-panel");
  panel.hidden = true;
  panel.setAttribute("aria-label", "Ask Acassistant about this reviewer");
  panel.append(createElement("h3", "", "Ask Acassistant"));
  const context = createElement("p", "reviewer-assistant-context");
  const form = createElement("form");
  const input = createElement("input");
  input.type = "text";
  input.maxLength = 500;
  input.placeholder = "Ask a question about this section…";
  input.required = true;
  const submit = createElement("button", "feature-primary-button", "Ask");
  submit.type = "submit";
  const answer = createElement("p", "reviewer-answer");
  form.append(input, submit);
  panel.append(context, form, answer);
  panel._context = context;
  panel._form = form;
  panel._input = input;
  panel._answer = answer;
  panel._submit = submit;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const question = input.value.trim();
    if (!question || !currentStudySet) return;
    submit.disabled = true;
    answer.textContent = "Acassistant is preparing an explanation…";
    try {
      const sourceContext = panel.dataset.sourceContext || "";
      const isWholeReviewer = panel.dataset.contextType === "reviewer";
      const response = await requestReviewerGateway("/reviewer/ask", {
        question,
        context: sourceContext.slice(0, isWholeReviewer ? 8000 : 5000),
        sectionTitle: (panel.dataset.sectionTitle || "").slice(0, 200),
      });
      if (typeof response?.answer !== "string" || !response.answer.trim()) {
        throw new Error("Acassistant returned an empty answer. Try again.");
      }
      answer.textContent = response.answer;
    } catch (error) {
      answer.textContent = error.message || "Could not get an answer from Acassistant.";
    } finally {
      submit.disabled = false;
    }
  });
  return panel;
}

function openAssistantPanel(heading, content = "") {
  const panel = output.querySelector(".reviewer-assistant-panel");
  if (!panel) return;
  panel.hidden = false;
  panel._context.textContent = `Section context: ${heading}`;
  panel.dataset.sourceContext = content;
  panel.dataset.sectionTitle = heading;
  panel.dataset.contextType =
    heading === "Entire reviewer" ? "reviewer" : "section";
  panel._answer.textContent = "";
  panel._input.value = "";
  panel.scrollIntoView({ behavior: "smooth", block: "center" });
  panel._input.focus();
}

function formatCreatedDate(value) {
  const date = value?.toDate ? value.toDate() : value instanceof Date ? value : null;
  return date ? `Created ${date.toLocaleDateString()}` : "";
}

function exportStudySet(studySet) {
  const lines = [
    `# ${studySet.title || "Study reviewer"}`,
    "",
    studySet.subjectName ? `**Subject:** ${studySet.subjectName}` : "",
    studySet.topicTitle ? `**Topic:** ${studySet.topicTitle}` : "",
    studySet.description || "",
    "",
    ...normalizeSections(studySet).flatMap((section) => {
      const sectionLines = [
        `## ${section.heading || "Section"}`,
        section.content || "",
        ...(section.bullets || []).map((item) => `- ${item}`),
      ];
      if (section.kind === "terms")
        sectionLines.push(
          ...(studySet.terms || []).map(
            (item) =>
              `- **${item.term}:** ${item.definition}${item.sourceRefs?.length ? ` (Source: ${item.sourceRefs.join(", ")})` : ""}`,
          ),
        );
      if (section.kind === "examples")
        sectionLines.push(
          ...(studySet.examples || []).map(
            (item) =>
              `- **${item.title || "Example"}:** ${item.content}${item.sourceRefs?.length ? ` (Source: ${item.sourceRefs.join(", ")})` : ""}`,
          ),
        );
      if (section.kind === "comparisons") {
        (studySet.comparisons || []).forEach((item) => {
          sectionLines.push(
            `### ${item.title || "Comparison"}`,
            `| ${item.columns.join(" | ")} |`,
            `| ${item.columns.map(() => "---").join(" | ")} |`,
            ...item.rows.map((row) => `| ${row.join(" | ")} |`),
            ...(item.sourceRefs?.length
              ? [`Source: ${item.sourceRefs.join(", ")}`]
              : []),
          );
        });
      }
      if (section.kind === "mistakes")
        sectionLines.push(
          ...(studySet.commonMistakes || []).map(
            (item) =>
              `- **${item.misconception}:** ${item.correction}${item.sourceRefs?.length ? ` (Source: ${item.sourceRefs.join(", ")})` : ""}`,
          ),
        );
      if (section.kind === "questions") {
        (studySet.practiceQuestions || []).forEach((item, index) => {
          sectionLines.push(
            `${index + 1}. ${item.question}`,
            ...(item.options || []).map((option) => `   - ${option}`),
            ...(item.sourceRefs?.length
              ? [`   Source: ${item.sourceRefs.join(", ")}`]
              : []),
          );
        });
        sectionLines.push(
          "",
          "### Answer key",
          ...(studySet.practiceQuestions || []).map(
            (item, index) =>
              `${index + 1}. ${item.answer}${item.explanation ? ` — ${item.explanation}` : ""}`,
          ),
        );
      }
      if (section.kind === "flashcards")
        sectionLines.push(
          ...(studySet.flashcards || []).flatMap((item) => [
            `**Q:** ${item.question}`,
            `**A:** ${item.answer}`,
            ...(item.sourceRefs?.length
              ? [`Source: ${item.sourceRefs.join(", ")}`]
              : []),
          ]),
        );
      if (section.sourceRefs?.length)
        sectionLines.push(`Source: ${section.sourceRefs.join(", ")}`);
      sectionLines.push("");
      return sectionLines;
    }),
  ].filter((line) => line !== undefined);
  const blob = new Blob([lines.join("\n")], {
    type: "text/markdown;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${(studySet.title || "study-reviewer").replace(/[^a-z0-9-_]+/gi, "-")}.md`;
  link.click();
  URL.revokeObjectURL(url);
}
