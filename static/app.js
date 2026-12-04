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
const PATIENT_ID_HINT = "Letters, numbers, hyphens and underscores.";

// ---------- Page elements ----------

const $ = (id) => document.getElementById(id);

const el = {
  patientForm: $("patient-form"),
  patientId: $("patient-id"),
  patientIdHint: $("patient-id-hint"),
  patientIdError: $("patient-id-error"),
  welcome: $("welcome"),
  workspace: $("workspace"),

  form: $("symptom-form"),
  formBanner: $("form-banner"),
  logPatient: $("log-patient"),
  description: $("description"),
  descriptionCount: $("description-count"),
  severity: $("severity"),
  severityBadge: $("severity-badge"),
  severityValue: $("severity-value"),
  severityLabel: $("severity-label"),
  occurredAt: $("occurred-at"),
  submitButton: $("submit-button"),

  trendChart: $("trend-chart"),
  trendChartWrap: $("trend-chart-wrap"),
  trendEmpty: $("trend-empty"),

  summaryStatus: $("summary-status"),
  summaryStats: $("summary-stats"),
  statWeek: $("stat-week"),
  statWeekNote: $("stat-week-note"),
  statWeekBreakdown: $("stat-week-breakdown"),
  statAverage: $("stat-average"),
  statTrend: $("stat-trend"),
  statWorst: $("stat-worst"),
  statWorstNote: $("stat-worst-note"),
  statLatest: $("stat-latest"),
  statLatestNote: $("stat-latest-note"),
  printButton: $("print-button"),
  printHeader: $("print-header"),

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
let trendChart = null; // the current Chart.js instance, replaced on every redraw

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
  if (value <= 3) return { label: "Mild", className: "badge-mild", color: "#15803d" };
  if (value <= 6) return { label: "Moderate", className: "badge-moderate", color: "#b45309" };
  return { label: "Severe", className: "badge-severe", color: "#b91c1c" };
}

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

function formatWhen(isoString) {
  return dateFormatter.format(new Date(isoString));
}

/** A compact date and time, e.g. "3 Dec, 08:45". */
function formatShort(isoString) {
  return shortDateTimeFormatter.format(new Date(isoString));
}

const DAY_MS = 24 * 60 * 60 * 1000;
const shortDateFormatter = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const shortDateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

/** A Date as the "YYYY-MM-DDTHH:MM" local-time string a datetime-local input uses. */
function toLocalInputValue(date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function patientPath(patientId) {
  return `/patients/${encodeURIComponent(patientId)}/symptoms`;
}

function summaryPath(patientId) {
  return `/patients/${encodeURIComponent(patientId)}/summary`;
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
  el.logPatient.textContent = `Saving entries for ${patientId}`;
  updatePatientHint();

  // Never leave the previous patient's entries on screen while loading.
  el.historyBody.replaceChildren();
  el.historyTable.hidden = true;
  el.historyCount.textContent = "";
  showTrendMessage("Loading…");
  showSummaryMessage("Loading…");
  clearFormErrors();

  loadLogs();
}

/**
 * If the ID box is edited but "Open" isn't pressed, new entries would still go to the
 * current patient, so say so instead of letting the two silently disagree.
 */
function updatePatientHint() {
  const typed = el.patientId.value.trim();
  const isSwitching = currentPatientId !== null && typed !== currentPatientId;
  el.patientIdHint.textContent = isSwitching
    ? `Press Open to switch patient. New entries still go to ${currentPatientId}.`
    : PATIENT_ID_HINT;
  el.patientIdHint.classList.toggle("hint-warning", isSwitching);
}

// ---------- History ----------

async function loadLogs() {
  const patientId = currentPatientId;
  el.retryButton.hidden = true;
  if (el.historyTable.hidden) {
    el.historyStatus.textContent = "Loading your history…";
  }

  try {
    // allSettled: if only the summary fails, the history and chart still show.
    const [logsResult, summaryResult] = await Promise.allSettled([
      apiRequest(`${patientPath(patientId)}?order=desc`),
      apiRequest(summaryPath(patientId)),
    ]);
    if (patientId !== currentPatientId) return; // the user switched patient meanwhile
    if (logsResult.status === "rejected") throw logsResult.reason;

    renderLogs(logsResult.value);
    if (summaryResult.status === "fulfilled") {
      renderSummary(summaryResult.value);
    } else {
      showSummaryMessage("Couldn't load the summary right now. Reload the page to try again.");
    }
  } catch (error) {
    if (patientId !== currentPatientId) return;
    el.historyTable.hidden = true;
    el.historyCount.textContent = "";
    el.historyStatus.textContent =
      error.kind === "network" || error.kind === "timeout"
        ? "Couldn't load your history. Check your connection and try again."
        : "Couldn't load your history. Please try again.";
    el.retryButton.hidden = false;
    showTrendMessage("The trend will appear once your history loads.");
    showSummaryMessage("The summary will appear once your history loads.");
  }
}

/** Show the logs (newest first) in the history table. */
function renderLogs(logs) {
  el.historyBody.replaceChildren(...logs.map(buildRow));
  el.historyTable.hidden = logs.length === 0;
  el.historyCount.textContent = logs.length === 1 ? "1 entry" : `${logs.length} entries`;
  el.historyStatus.textContent =
    logs.length === 0 ? "No symptoms logged yet. Your entries will appear here." : "";
  renderChart(logs);
}

function buildRow(log) {
  const row = document.createElement("tr");

  const when = document.createElement("td");
  when.className = "when";
  when.textContent = formatWhen(log.timestamp);
  when.title = log.timestamp;

  const severity = document.createElement("td");
  severity.className = "severity";
  severity.append(severityBadge(log.severity));

  // textContent (never innerHTML) so user text is always shown as plain text.
  const description = document.createElement("td");
  description.className = "description";
  description.textContent = log.description;

  row.append(when, severity, description);
  return row;
}

// ---------- Doctor summary ----------

const TREND_TEXT = {
  improving: { arrow: "↓", label: "Improving", className: "trend-improving" },
  worsening: { arrow: "↑", label: "Worsening", className: "trend-worsening" },
  steady: { arrow: "→", label: "Steady", className: "trend-steady" },
};

/** Fill the four summary figures from GET /summary. */
function renderSummary(summary) {
  if (summary.total_entries === 0) {
    showSummaryMessage("Your summary will appear here once you log symptoms.");
    return;
  }

  const thisWeek = summary.last_7_days;
  const previousWeek = summary.previous_7_days;

  el.statWeek.textContent = String(thisWeek.entries);
  el.statWeekNote.textContent = `Week before: ${previousWeek.entries}`;
  const { mild, moderate, severe } = summary.severity_breakdown;
  el.statWeekBreakdown.textContent =
    thisWeek.entries === 0 ? "" : `${mild} mild · ${moderate} moderate · ${severe} severe`;

  el.statAverage.textContent =
    thisWeek.average_severity === null ? "—" : `${thisWeek.average_severity.toFixed(1)} / 10`;
  const trend = TREND_TEXT[summary.trend];
  if (trend) {
    // Arrow and word together, so the meaning never depends on colour alone.
    el.statTrend.textContent =
      `${trend.arrow} ${trend.label} (week before: ` +
      `${previousWeek.average_severity.toFixed(1)})`;
    el.statTrend.className = `stat-note ${trend.className}`;
  } else {
    el.statTrend.textContent =
      thisWeek.entries === 0 ? "No entries this week" : "Needs entries in both weeks to compare";
    el.statTrend.className = "stat-note";
  }

  const worst = summary.most_severe;
  el.statWorst.replaceChildren(severityBadge(worst.severity));
  el.statWorstNote.textContent =
    `${formatShort(worst.timestamp)} · ${truncate(worst.description, 60)}`;

  const latest = summary.latest;
  el.statLatest.textContent = formatShort(latest.timestamp);
  el.statLatestNote.textContent = `${latest.severity}/10 · ${truncate(latest.description, 60)}`;

  el.summaryStatus.textContent = "";
  el.summaryStats.hidden = false;
  el.printButton.disabled = false;
}

function showSummaryMessage(message) {
  el.summaryStats.hidden = true;
  el.summaryStatus.textContent = message;
  el.printButton.disabled = true;
}

function severityBadge(severity) {
  const level = severityLevel(severity);
  const badge = document.createElement("span");
  badge.className = `badge ${level.className}`;
  badge.textContent = `${severity} · ${level.label}`;
  return badge;
}

function updatePrintHeader() {
  if (currentPatientId === null) {
    el.printHeader.textContent = "";
    return;
  }
  el.printHeader.textContent =
    `HealthTrack symptom report · Patient ID: ${currentPatientId} · ` +
    `Printed ${dateFormatter.format(new Date())}`;
}

// ---------- Severity trend chart ----------

/** Draw severity over time. `logs` arrive newest first, as the table shows them. */
function renderChart(logs) {
  if (typeof window.Chart === "undefined") {
    showTrendMessage("Chart unavailable — check your internet connection.");
    return;
  }
  if (logs.length < 2) {
    showTrendMessage(
      logs.length === 0
        ? "Your severity trend will appear here once you log symptoms."
        : "Log at least two entries to see a trend."
    );
    return;
  }

  // Oldest first, so time runs left to right.
  const points = [...logs].reverse();
  // x is the real time (in ms), so gaps between entries are drawn to scale.
  const times = points.map((log) => new Date(log.timestamp).getTime());
  const span = times.at(-1) - times[0];
  const spansSeveralDays = span > 2 * DAY_MS;
  // A little room either side, so edge points aren't clipped and entries logged at
  // the same moment don't stretch the axis over years.
  const padding = Math.max(span * 0.04, 30 * 60 * 1000);
  const tickFormatter = spansSeveralDays ? shortDateFormatter : shortDateTimeFormatter;

  el.trendEmpty.hidden = true;
  el.trendChartWrap.hidden = false;
  trendChart?.destroy();
  trendChart = new window.Chart(el.trendChart, {
    type: "line",
    data: {
      datasets: [
        {
          label: "Severity",
          data: points.map((log, i) => ({ x: times[i], y: log.severity })),
          borderColor: "#0f766e",
          backgroundColor: "rgba(15, 118, 110, 0.10)",
          borderWidth: 2,
          fill: true,
          // "monotone" curves never overshoot the real values (unlike a plain spline).
          cubicInterpolationMode: "monotone",
          pointRadius: 5,
          pointHoverRadius: 7,
          pointBackgroundColor: points.map((log) => severityLevel(log.severity).color),
          pointBorderColor: "#ffffff",
          pointBorderWidth: 2,
          clip: false, // don't cut dots at severity 1 or 10 in half at the chart edge
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      // Hovering anywhere above a date shows that entry, not only exactly on the dot.
      interaction: { mode: "nearest", axis: "x", intersect: false },
      scales: {
        y: {
          min: 1,
          max: 10,
          ticks: { stepSize: 1, color: "#5d6779" },
          grid: { color: "#eef1f5" },
          border: { display: false },
          title: { display: true, text: "Severity", color: "#5d6779" },
        },
        x: {
          type: "linear",
          min: times[0] - padding,
          max: times.at(-1) + padding,
          ticks: {
            maxRotation: 0,
            maxTicksLimit: 6,
            color: "#5d6779",
            callback: (value) => tickFormatter.format(new Date(value)),
          },
          grid: { display: false },
        },
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            title: (items) => formatWhen(points[items[0].dataIndex].timestamp),
            label: (context) => {
              const value = context.parsed.y;
              return `Severity ${value} · ${severityLevel(value).label}`;
            },
            afterLabel: (context) => truncate(points[context.dataIndex].description, 80),
          },
        },
      },
    },
  });
}

function showTrendMessage(message) {
  trendChart?.destroy();
  trendChart = null;
  el.trendChartWrap.hidden = true;
  el.trendEmpty.textContent = message;
  el.trendEmpty.hidden = false;
}

function truncate(text, maxLength) {
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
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
  el.patientId.addEventListener("input", updatePatientHint);
  el.form.addEventListener("submit", handleSymptomSubmit);
  el.retryButton.addEventListener("click", loadLogs);
  el.printButton.addEventListener("click", () => window.print());
  // Stamp the printed report with the patient ID and the date it was printed.
  window.addEventListener("beforeprint", updatePrintHeader);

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
