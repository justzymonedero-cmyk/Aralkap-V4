import { db } from "../../firebase-config.js";
import {
  doc,
  getDoc,
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";

const validYearLevels = new Set([
  "1st Year",
  "2nd Year",
  "3rd Year",
  "4th Year",
  "5th Year",
]);

export function normalizeYearLevel(value) {
  const text = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[-_]/g, " ")
    .replace(/\b(college|level)\b/g, " ")
    .replace(/[(),]/g, " ")
    .replace(/\[/g, " ")
    .replace(/\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const aliases = new Map([
    ["1", "1st Year"],
    ["1st", "1st Year"],
    ["1st year", "1st Year"],
    ["year 1", "1st Year"],
    ["first", "1st Year"],
    ["first year", "1st Year"],
    ["freshman", "1st Year"],
    ["freshmen", "1st Year"],
    ["freshman year", "1st Year"],
    ["2", "2nd Year"],
    ["2nd", "2nd Year"],
    ["2nd year", "2nd Year"],
    ["year 2", "2nd Year"],
    ["second", "2nd Year"],
    ["second year", "2nd Year"],
    ["sophomore", "2nd Year"],
    ["sophomores", "2nd Year"],
    ["sophomore year", "2nd Year"],
    ["3", "3rd Year"],
    ["3rd", "3rd Year"],
    ["3rd year", "3rd Year"],
    ["year 3", "3rd Year"],
    ["third", "3rd Year"],
    ["third year", "3rd Year"],
    ["junior", "3rd Year"],
    ["juniors", "3rd Year"],
    ["junior year", "3rd Year"],
    ["4", "4th Year"],
    ["4th", "4th Year"],
    ["4th year", "4th Year"],
    ["year 4", "4th Year"],
    ["fourth", "4th Year"],
    ["fourth year", "4th Year"],
    ["senior", "4th Year"],
    ["seniors", "4th Year"],
    ["senior year", "4th Year"],
    ["5", "5th Year"],
    ["5th", "5th Year"],
    ["5th year", "5th Year"],
    ["year 5", "5th Year"],
    ["fifth year", "5th Year"],
  ]);

  if (aliases.has(text)) return aliases.get(text);
  if (/\b(1st|first|freshman|freshmen)\b/.test(text)) return "1st Year";
  if (/\b(2nd|second|sophomore|sophomores)\b/.test(text)) return "2nd Year";
  if (/\b(3rd|third|junior|juniors)\b/.test(text)) return "3rd Year";
  if (/\b(4th|fourth|senior|seniors)\b/.test(text)) return "4th Year";
  if (/\b(5th|fifth)\b/.test(text)) return "5th Year";
  return "";
}

export async function getStudentInformationStatus(user) {
  const userSnapshot = await getDoc(doc(db, "users", user.uid));
  const savedProfile = userSnapshot.exists() ? userSnapshot.data() : {};
  // Normalize fields written by earlier signup/profile versions so existing
  // accounts don't get sent through onboarding again unnecessarily.
  const profile = {
    ...savedProfile,
    fullName:
      savedProfile.fullName || savedProfile.name || user.displayName || "",
    age: savedProfile.age ?? savedProfile.studentAge,
    gender: savedProfile.gender || savedProfile.sex || "",
    college: String(
      savedProfile.college ||
        savedProfile.school ||
        savedProfile.university ||
        savedProfile.collegeName ||
        "",
    ).trim(),
    course: String(
      savedProfile.course ||
        savedProfile.program ||
        savedProfile.courseName ||
        savedProfile.courseStrand ||
        "",
    ).trim(),
    yearLevel: normalizeYearLevel(
      savedProfile.yearLevel || savedProfile.collegeLevel || savedProfile.year,
    ),
  };
  const hasText = (value) =>
    typeof value === "string" && value.trim().length > 0;
  const age = Number(profile.age);
  const missingUserInformation = [];
  const missingStudentAccount = [];

  if (!hasText(profile.fullName)) missingUserInformation.push("full name");
  if (!hasText(profile.gender)) missingUserInformation.push("gender");
  if (!Number.isFinite(age) || age < 1 || age > 120) {
    missingUserInformation.push("age");
  }

  if (!hasText(profile.college)) missingStudentAccount.push("college");
  if (!hasText(profile.course)) missingStudentAccount.push("course");
  if (!validYearLevels.has(profile.yearLevel)) {
    missingStudentAccount.push("year level");
  }

  if (savedProfile.studentInformationComplete === true) {
    return {
      profile,
      missingUserInformation: [],
      missingStudentAccount: [],
      complete: true,
    };
  }

  return {
    profile,
    missingUserInformation,
    missingStudentAccount,
    complete:
      missingUserInformation.length === 0 && missingStudentAccount.length === 0,
  };
}

export async function hasCompleteStudentInformation(user) {
  const status = await getStudentInformationStatus(user);
  return status.complete;
}
