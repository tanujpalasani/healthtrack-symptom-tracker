# HealthTrack — Design

## Intent

HealthTrack lets a patient log symptoms over time and see them as a table and a
severity trend, so they can describe how they have been feeling to their doctor
with real data instead of memory.

The primary user is a patient. The project is also a take-home submission, so the
code must be easy to read, explain and verify.

## Goals

- **Must:** a data model for symptom logs: patient ID, description, severity (1–10), timestamp.
- **Must:** an API endpoint to submit a symptom entry that rejects empty
  descriptions and severities outside 1–10.
- **Must:** an API endpoint that returns all logs for one patient, sorted by timestamp.
- **Should:** a front end to log symptoms and view them in a table.
- **Should:** front-end error handling for failed submissions (network errors,
  validation errors) with clear feedback.
- **Could:** a line chart of severity over time.
- Automated tests for the API, validation and sorting.
- A clean, calm, readable UI.

## Non-goals

- User authentication / authorization (the patient ID is typed in, not verified).
- Deployment to a live server.
- Integration with external health systems.
- Editing or deleting entries.

## Anti-goals

- Accepting bad data silently (empty text, severity 0 or 11, `5.5`, future dates).
- Losing what the patient typed when a submission fails.
- One patient's logs appearing in another patient's view.
- Clever abstractions that make the code harder to walk through.

## Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| **Python: FastAPI + SQLite + Pydantic, static HTML/JS front end** | Validation and API docs come almost for free; one process serves API and UI; small dependency set | **Chosen** — the developer is most comfortable explaining Python |
| Node: Express + TypeScript + SQLite + React | Same capability, more tooling (bundler, build step) | Not chosen |
| Python + React/Vite front end | Richer UI tooling, but a second toolchain and build step for a one-page UI | Not chosen — plain HTML/CSS/JS is enough and easier to explain |

## Design

### Stack

- Python, managed with `uv` (`pyproject.toml` + lock file).
- FastAPI for the HTTP API; Pydantic v2 for request/response validation.
- SQLAlchemy 2.0 ORM with SQLite (a single file, no server to install).
- pytest + FastAPI `TestClient` for tests; ruff for lint and formatting.
- Front end: one HTML page, one CSS file, one JS file, served by FastAPI as
  static files (same origin, so no CORS setup). Chart.js for the trend chart.

### Data model — `symptom_logs`

| Column | Type | Rules |
|---|---|---|
| `id` | integer, primary key | auto-increment |
| `patient_id` | string(64), indexed | required; letters, digits, `-` and `_` only |
| `description` | string(500) | trimmed; 1–500 characters after trimming |
| `severity` | integer | whole number, 1–10 inclusive |
| `timestamp` | datetime (UTC) | when the symptom occurred; optional on input (defaults to now); not in the future |

A composite index on `(patient_id, timestamp)` serves the "logs for a patient,
sorted by time" query.

### API

| Method & path | Purpose | Responses |
|---|---|---|
| `POST /api/patients/{patient_id}/symptoms` | Create a log | `201` with the created log; `422` with per-field messages on invalid input |
| `GET /api/patients/{patient_id}/symptoms?order=desc` | List a patient's logs sorted by timestamp (`desc` default, or `asc`) | `200` with a list (empty if none); `422` for an invalid patient ID or `order` |
| `GET /api/health` | Liveness check | `200` |

Request body for POST: `{ "description": str, "severity": int, "timestamp"?: ISO-8601 }`.
Severity is validated strictly: the string `"5"` and the float `5.5` are rejected.
Timestamps without a timezone are treated as UTC; all responses return UTC.

Validation errors use FastAPI's standard `422` shape (`detail[].loc/msg`), which
the front end maps to messages next to the right field.

### Code layout

```
app/
  main.py        app factory: routes, static files, DB setup on startup
  database.py    engine, session, Base
  models.py      SymptomLog ORM model
  schemas.py     Pydantic request/response models + validation rules
  repository.py  DB queries: create_log, list_logs
  routes.py      HTTP endpoints (thin: validate -> repository -> response)
static/
  index.html, styles.css, app.js
tests/
  conftest.py    isolated temp database per test
  test_*.py      API, validation, sorting, patient isolation
```

### Front end

- Patient ID field at the top; the chosen ID is remembered in `localStorage`.
- "Log a symptom" card: description (with character counter), severity 1–10
  control with a colour cue, optional "when did it happen" date-time.
- Submit button disabled while sending. On success: form clears, toast
  confirms, table and chart refresh.
- On failure: network errors show a banner ("Couldn't reach the server —
  your entry was not saved"); `422` errors show beside the matching field.
  Typed input is never cleared on failure.
- "History" card: table of entries (newest first) with date, severity badge and
  description; empty and loading states.
- "Trend" card: Chart.js line chart of severity over time (oldest → newest).
- All user text is inserted with `textContent`, never `innerHTML`.

### Testing

API tests run against a fresh temporary SQLite database per test. They cover:
creating a valid log; rejecting empty / whitespace-only / too-long descriptions;
rejecting severity 0, 11, 5.5, `"5"`, missing; rejecting future timestamps and bad
patient IDs; sort order with out-of-order inserts (both directions); patient
isolation; empty results. The UI is checked by hand in a real browser.

### Git and docs

- Small commits with clear messages, one logical step each; `.gitignore` first.
- README: what it is, setup/run/test commands, API summary, key decisions,
  "AI usage" section (tools used, what they touched, what was verified/changed).

## Left to the builder

- Exact visual styling (palette, spacing) within "clean and calm".
- Exact pinned dependency versions (verified to work on the Python in use).

## Addition: doctor summary and printable report

**Why:** the brief's purpose is "insights to healthcare providers". A chart alone
leaves the doctor to work out what changed; a short summary says it directly, and a
printable report is something the patient can actually bring to an appointment.

**API:** `GET /api/patients/{patient_id}/summary` →

| Field | Meaning |
|---|---|
| `total_entries` | all logs for the patient |
| `last_7_days` / `previous_7_days` | `{entries, average_severity}` for (now−7d, now] and (now−14d, now−7d]; average rounded to 1 decimal, `null` if no entries |
| `trend` | `improving` (this week's average ≥ 1 point lower), `worsening` (≥ 1 point higher), `steady`, or `not_enough_data` (either week empty) |
| `most_severe` | the highest-severity log (most recent wins a tie), or `null` |
| `latest` | the most recent log, or `null` |
| `generated_at` | server time (UTC) |

The calculation is a pure function, `summarize(logs, now)`, in `app/summary.py`, so it
is tested without a database or a clock.

**UI:** a "Summary" card above the chart with four figures (entries this week, average
severity and trend in words and an arrow — never colour alone, most severe entry,
latest entry), and a "Print for my doctor" button. Print styles hide the input
forms and show a printable report: patient ID, date, summary, chart and full history
(the summary and chart stay on the first page; a long history continues onto more pages).
