"use strict";

/*
 * HealthTrack front end.
 *
 * Flow: choose a patient ID -> load that patient's logs -> show them in a table.
 * Logging a symptom POSTs to the API; on success the history is reloaded, on
 * failure the user sees what went wrong and keeps everything they typed.
 */

// ---------- Settings ----------

const API_BASE = "/api";
const REQUEST_TIMEOUT_MS = 10_000;
const STORAGE_KEY = "healthtrack.patientId";
const PATIENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_DESCRIPTION_LENGTH = 500;
const DEFAULT_SEVERITY = 5;

// ---------- Page elements ----------

const $ = (id) => document.getElementById(id);

const el = {
  patientForm: $("patient-form"),
  patientId: $("patient-id"),
  patientIdError: $("patient-id-error"),
  welcome: $("welcome"),
  workspace: $("workspace"),

  form: $("symptom-form"),
  formBanner: $("form-banner"),
  description: $("description"),
  descriptionCount: $("description-count"),
  severity: $("severity"),
  severityBadge: $("severity-badge"),
  severityValue: $("severity-value"),
  severityLabel: $("severity-label"),
  occurredAt: $("occurred-at"),
  submitButton: $("submit-button"),

  historyCount: $("history-count"),
  historyPatient: $("history-patient"),
  historyStatus: $("history-status"),
  historyTable: $("history-table"),
  historyBody: $("history-body"),
  retryButton: $("retry-button"),

  toast: $("toast"),
};

// Which input and error message belong to each field the API can complain about.
const FIELDS = {
  description: { input: el.description, error: $("description-error") },
  severity: { input: el.severity, error: $("severity-error") },
  timestamp: { input: el.occurredAt, error: $("occurred-at-error") },
};

let currentPatientId = null;
let toastTimer = null;

// ---------- Talking to the API ----------

/** An API failure, classified so the UI can explain it in plain words. */
class ApiError extends Error {
  /**
   * @param {"network" | "timeout" | "validation" | "server"} kind
   * @param {string} message
   * @param {Record<string, string>} fieldErrors  field name -> message (validation only)
   */
  constructor(kind, message, fieldErrors = {}) {
    super(message);
    this.kind = kind;
    this.fieldErrors = fieldErrors;
  }
}

/** fetch() wrapper: adds a timeout and turns every failure into an ApiError. */
async function apiRequest(path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let response;
  try {
    response = await fetch(API_BASE + path, { ...options, signal: controller.signal });
  } catch (error) {
    if (error.name === "AbortError") {
      throw new ApiError("timeout", "The server took too long to respond.");
    }
    throw new ApiError("network", "Couldn't reach the server.");
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 422) {
    const body = await response.json().catch(() => ({}));
    throw new ApiError("validation", "Some details need fixing.", toFieldErrors(body.detail));
  }
  if (!response.ok) {
    throw new ApiError("server", `The server returned an error (${response.status}).`);
  }
  return response.json();
}

/** Turn FastAPI's 422 "detail" list into { fieldName: friendlyMessage }. */
function toFieldErrors(detail) {
  const errors = {};
  if (!Array.isArray(detail)) return errors;

  for (const item of detail) {
    const field = Array.isArray(item.loc) ? item.loc.at(-1) : null;
    const key = field in FIELDS ? field : "_form";
    errors[key] ??= friendlyMessage(field, item);
  }
  return errors;
}

function friendlyMessage(field, item) {
  switch (field) {
    case "description":
      return item.type === "string_too_long"
        ? `Please keep it under ${MAX_DESCRIPTION_LENGTH} characters.`
        : "Please describe your symptom.";
    case "severity":
      return "Severity must be a whole number from 1 to 10.";
    case "timestamp":
      return item.type === "value_error"
        ? item.msg.replace(/^Value error, /, "") + "."
        : "Please enter a valid date and time.";
    case "patient_id":
      return "That patient ID isn't valid.";
    default:
      return item.msg || "Something in your entry isn't valid.";
  }
}

// ---------- Small helpers ----------

function severityLevel(value) {
  if (value <= 3) return { label: "Mild", className: "badge-mild" };
  if (value <= 6) return { label: "Moderate", className: "badge-moderate" };
  return { label: "Severe", className: "badge-severe" };
}

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

function formatWhen(isoString) {
  return dateFormatter.format(new Date(isoString));
}

/** A Date as the "YYYY-MM-DDTHH:MM" local-time string a datetime-local input uses. */
function toLocalInputValue(date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function patientPath(patientId) {
  return `/patients/${encodeURIComponent(patientId)}/symptoms`;
}

function savePatientId(patientId) {
  try {
    localStorage.setItem(STORAGE_KEY, patientId);
  } catch {
    // Storage can be unavailable (e.g. private browsing); remembering is optional.
  }
}

function loadSavedPatientId() {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function showToast(message) {
  el.toast.textContent = message;
  el.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.toast.hidden = true;
  }, 3000);
}

// ---------- Choosing a patient ----------

function handlePatientSubmit(event) {
  event.preventDefault();
  const patientId = el.patientId.value.trim();

  if (!PATIENT_ID_PATTERN.test(patientId)) {
    el.patientIdError.textContent = "Use 1–64 letters, numbers, hyphens or underscores.";
    el.patientId.setAttribute("aria-invalid", "true");
    el.patientId.focus();
    return;
  }

  el.patientIdError.textContent = "";
  el.patientId.removeAttribute("aria-invalid");
  el.patientId.value = patientId;
  openPatient(patientId);
}

function openPatient(patientId) {
  currentPatientId = patientId;
  savePatientId(patientId);

  el.welcome.hidden = true;
  el.workspace.hidden = false;
  el.historyPatient.textContent = `Entries for ${patientId}`;

  // Never leave the previous patient's entries on screen while loading.
  el.historyBody.replaceChildren();
  el.historyTable.hidden = true;
  el.historyCount.textContent = "";
  clearFormErrors();

  loadLogs();
}

// ---------- History ----------

async function loadLogs() {
  const patientId = currentPatientId;
  el.retryButton.hidden = true;
  if (el.historyTable.hidden) {
    el.historyStatus.textContent = "Loading your history…";
  }

  try {
    const logs = await apiRequest(`${patientPath(patientId)}?order=desc`);
    if (patientId !== currentPatientId) return; // the user switched patient meanwhile
    renderLogs(logs);
  } catch (error) {
    if (patientId !== currentPatientId) return;
    el.historyTable.hidden = true;
    el.historyCount.textContent = "";
    el.historyStatus.textContent =
      error.kind === "network" || error.kind === "timeout"
        ? "Couldn't load your history. Check your connection and try again."
        : "Couldn't load your history. Please try again.";
    el.retryButton.hidden = false;
  }
}

/** Show the logs (newest first) in the history table. */
function renderLogs(logs) {
  el.historyBody.replaceChildren(...logs.map(buildRow));
  el.historyTable.hidden = logs.length === 0;
  el.historyCount.textContent = logs.length === 1 ? "1 entry" : `${logs.length} entries`;
  el.historyStatus.textContent =
    logs.length === 0 ? "No symptoms logged yet. Your entries will appear here." : "";
}

function buildRow(log) {
  const row = document.createElement("tr");

  const when = document.createElement("td");
  when.className = "when";
  when.textContent = formatWhen(log.timestamp);
  when.title = log.timestamp;

  const severity = document.createElement("td");
  severity.className = "severity";
  const badge = document.createElement("span");
  const level = severityLevel(log.severity);
  badge.className = `badge ${level.className}`;
  badge.textContent = `${log.severity} · ${level.label}`;
  severity.append(badge);

  // textContent (never innerHTML) so user text is always shown as plain text.
  const description = document.createElement("td");
  description.className = "description";
  description.textContent = log.description;

  row.append(when, severity, description);
  return row;
}

// ---------- Logging a symptom ----------

function readForm() {
  return {
    description: el.description.value.trim(),
    severity: Number(el.severity.value),
    occurredAt: el.occurredAt.value, // "" when left empty
  };
}

/** Client-side checks that mirror the API's rules, for instant feedback. */
function validateForm({ description, severity, occurredAt }) {
  const errors = {};
  if (description.length === 0) {
    errors.description = "Please describe your symptom.";
  } else if (description.length > MAX_DESCRIPTION_LENGTH) {
    errors.description = `Please keep it under ${MAX_DESCRIPTION_LENGTH} characters.`;
  }
  if (!Number.isInteger(severity) || severity < 1 || severity > 10) {
    errors.severity = "Severity must be a whole number from 1 to 10.";
  }
  if (occurredAt) {
    const when = new Date(occurredAt);
    if (Number.isNaN(when.getTime())) {
      errors.timestamp = "Please enter a valid date and time.";
    } else if (when.getTime() > Date.now() + 60_000) {
      errors.timestamp = "That time is in the future.";
    }
  }
  return errors;
}

async function handleSymptomSubmit(event) {
  event.preventDefault();
  clearFormErrors();

  const input = readForm();
  const errors = validateForm(input);
  if (Object.keys(errors).length > 0) {
    showFieldErrors(errors);
    return;
  }

  const payload = { description: input.description, severity: input.severity };
  if (input.occurredAt) {
    payload.timestamp = new Date(input.occurredAt).toISOString();
  }

  setSubmitting(true);
  try {
    await apiRequest(patientPath(currentPatientId), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    resetForm();
    showToast("Symptom logged");
    await loadLogs();
  } catch (error) {
    showSubmitError(error);
  } finally {
    setSubmitting(false);
  }
}

/** Explain a failed submission. The form is left exactly as the user typed it. */
function showSubmitError(error) {
  if (error.kind === "validation") {
    const { _form: formMessage, ...fieldErrors } = error.fieldErrors;
    showFieldErrors(fieldErrors);
    if (formMessage || Object.keys(fieldErrors).length === 0) {
      showBanner(formMessage || "Please check your entry and try again.");
    }
  } else if (error.kind === "timeout") {
    showBanner(
      "The server took too long to respond, so your entry may not have been saved. " +
        "Check your history before trying again."
    );
  } else if (error.kind === "network") {
    showBanner("Couldn't reach the server. Your entry was not saved — please try again.");
  } else {
    showBanner("Something went wrong on the server. Your entry was not saved — please try again.");
  }
}

function showFieldErrors(errors) {
  let firstInvalid = null;
  for (const [field, message] of Object.entries(errors)) {
    const target = FIELDS[field];
    if (!target) continue;
    target.error.textContent = message;
    target.input.setAttribute("aria-invalid", "true");
    firstInvalid ??= target.input;
  }
  firstInvalid?.focus();
}

function clearFieldError(field) {
  FIELDS[field].error.textContent = "";
  FIELDS[field].input.removeAttribute("aria-invalid");
}

function clearFormErrors() {
  Object.keys(FIELDS).forEach(clearFieldError);
  el.formBanner.hidden = true;
  el.formBanner.textContent = "";
}

function showBanner(message) {
  el.formBanner.textContent = message;
  el.formBanner.hidden = false;
}

function setSubmitting(isSubmitting) {
  el.submitButton.disabled = isSubmitting;
  el.submitButton.textContent = isSubmitting ? "Saving…" : "Log symptom";
  el.form.setAttribute("aria-busy", String(isSubmitting));
}

function resetForm() {
  el.form.reset();
  el.severity.value = String(DEFAULT_SEVERITY);
  updateSeverityBadge();
  updateCounter();
}

function updateSeverityBadge() {
  const value = Number(el.severity.value);
  const level = severityLevel(value);
  el.severityValue.textContent = String(value);
  el.severityLabel.textContent = level.label;
  el.severityBadge.className = `badge ${level.className}`;
  el.severity.setAttribute("aria-valuetext", `${value}, ${level.label}`);
}

function updateCounter() {
  el.descriptionCount.textContent = `${el.description.value.length} / ${MAX_DESCRIPTION_LENGTH}`;
}

// ---------- Start-up ----------

function init() {
  el.patientForm.addEventListener("submit", handlePatientSubmit);
  el.form.addEventListener("submit", handleSymptomSubmit);
  el.retryButton.addEventListener("click", loadLogs);

  el.description.addEventListener("input", () => {
    updateCounter();
    clearFieldError("description");
  });
  el.severity.addEventListener("input", () => {
    updateSeverityBadge();
    clearFieldError("severity");
  });
  el.occurredAt.addEventListener("input", () => clearFieldError("timestamp"));
  // Stop the date picker from offering times in the future.
  el.occurredAt.addEventListener("focus", () => {
    el.occurredAt.max = toLocalInputValue(new Date());
  });

  updateSeverityBadge();
  updateCounter();

  const savedPatientId = loadSavedPatientId();
  if (savedPatientId && PATIENT_ID_PATTERN.test(savedPatientId)) {
    el.patientId.value = savedPatientId;
    openPatient(savedPatientId);
  } else {
    el.patientId.focus();
  }
}

init();
