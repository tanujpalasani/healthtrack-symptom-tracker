# HealthTrack — Patient Symptom Tracker

[![CI](https://github.com/tanujpalasani/healthtrack-symptom-tracker/actions/workflows/ci.yml/badge.svg)](https://github.com/tanujpalasani/healthtrack-symptom-tracker/actions/workflows/ci.yml)

A small web app where patients log their symptoms over time, review them in a table
and see how severity changes on a chart, so they can talk to their doctor with real
data instead of memory. A **doctor summary** compares this week with last week, and a
**printable report** gives the patient something to bring to an appointment.

![HealthTrack screenshot](docs/screenshot.png)

## Features

| Requirement | Where |
|---|---|
| Data model: patient ID, description, severity (1–10), timestamp | [`app/models.py`](app/models.py) |
| API to submit a symptom, with validation (non-empty description, severity 1–10) | `POST /api/patients/{patient_id}/symptoms` — [`app/routes.py`](app/routes.py), rules in [`app/schemas.py`](app/schemas.py) |
| API to get all of a patient's logs, sorted by timestamp | `GET /api/patients/{patient_id}/symptoms` — [`app/repository.py`](app/repository.py) |
| Front end to log symptoms and view them in a table | [`static/`](static/) |
| Front-end error handling (network failures, invalid input) with clear feedback | [`static/app.js`](static/app.js) |
| Line chart of severity over time | [`static/app.js`](static/app.js) (Chart.js) |
| **Extra:** doctor summary (this week vs last week, trend, most severe, latest) and a printable report | `GET /api/patients/{patient_id}/summary` — [`app/summary.py`](app/summary.py); print styles in [`static/styles.css`](static/styles.css) |

## Quick start

**Requirements:** Python 3.12 or newer and [uv](https://docs.astral.sh/uv/)
(install with `brew install uv`, or see the
[uv installation guide](https://docs.astral.sh/uv/getting-started/installation/)).

```bash
git clone https://github.com/tanujpalasani/healthtrack-symptom-tracker.git
cd healthtrack-symptom-tracker
uv sync                                   # create .venv and install pinned dependencies
uv run uvicorn app.main:app --reload      # start the server
```

Open <http://127.0.0.1:8000>, enter a patient ID (for example `patient-001`) and start
logging symptoms. Interactive API docs are at <http://127.0.0.1:8000/docs>.
If port 8000 is already in use, add `--port 8001` and open that port instead.

Data is stored in `healthtrack.db` (SQLite) in the project folder. To use a different
file, set `HEALTHTRACK_DATABASE_URL`, for example
`HEALTHTRACK_DATABASE_URL=sqlite:///./other.db`.

> The trend chart loads Chart.js from a CDN. Without an internet connection the rest of
> the app still works and the chart shows a short notice instead.

### Tests and linting

```bash
uv run pytest                 # 65 tests
uv run ruff check .           # lint
uv run ruff format --check .  # formatting
```

GitHub Actions runs the same three commands on Python 3.12 and 3.14 for every push.

## API

| Method | Path | Description | Responses |
|---|---|---|---|
| `POST` | `/api/patients/{patient_id}/symptoms` | Log a symptom | `201` created log · `422` invalid input |
| `GET` | `/api/patients/{patient_id}/symptoms?order=desc` | All logs for a patient, sorted by timestamp (`desc` = newest first, default; `asc` = oldest first) | `200` list (empty if none) · `422` invalid patient ID or order |
| `GET` | `/api/patients/{patient_id}/summary` | Summary for the doctor: entries and average severity for the last 7 days and the 7 before, trend, this week's mild / moderate / severe counts, most severe and latest entry | `200` · `422` invalid patient ID |
| `GET` | `/api/health` | Health check | `200` |

### Validation rules

| Field | Rule |
|---|---|
| `patient_id` (in the URL) | 1–64 characters: letters, digits, `-` or `_`. Other IDs get `422`; an ID containing `/` changes the URL path, so it gets `404` |
| `description` | Required. Surrounding whitespace is trimmed; must then be 1–500 characters |
| `severity` | Required. A whole number from 1 to 10. `0`, `11`, `5.5`, `"5"` and `true` are rejected |
| `timestamp` | Optional, ISO 8601. Defaults to now. A time without a timezone is treated as UTC. Must not be in the future (5 minutes of clock drift is allowed) |

Any other field in the body is rejected, so a request can't quietly carry data the API ignores.

### Examples

```bash
# Log a symptom
curl -X POST http://127.0.0.1:8000/api/patients/patient-001/symptoms \
  -H "Content-Type: application/json" \
  -d '{"description": "Headache after lunch", "severity": 6, "timestamp": "2026-11-30T10:00:00+05:30"}'
# 201 → {"id":1,"patient_id":"patient-001","description":"Headache after lunch","severity":6,"timestamp":"2026-11-30T04:30:00Z"}

# Get the patient's logs, newest first
curl http://127.0.0.1:8000/api/patients/patient-001/symptoms

# Summary for the doctor
curl http://127.0.0.1:8000/api/patients/patient-001/summary
# 200 → {"total_entries", "last_7_days", "previous_7_days", "trend", "most_severe", "latest", "generated_at"}

# Invalid input
curl -X POST http://127.0.0.1:8000/api/patients/patient-001/symptoms \
  -H "Content-Type: application/json" -d '{"description": "   ", "severity": 11}'
# 422 → {"detail":[{"loc":["body","description"],"msg":"String should have at least 1 character",...},
#                  {"loc":["body","severity"],"msg":"Input should be less than or equal to 10",...}]}
```

## Project structure

```
app/
  main.py         Builds the FastAPI app: database setup, API routes, serves the UI
  routes.py       HTTP endpoints — thin: validated input → repository → response
  schemas.py      Pydantic models: request validation rules and response shape
  repository.py   All database queries (create a log, list a patient's logs)
  summary.py      The doctor summary: a pure function of (logs, now)
  models.py       SQLAlchemy table definition + UTC datetime handling
  database.py     Engine and declarative base
static/
  index.html      Page layout
  styles.css      Styling (responsive, no framework)
  app.js          UI logic: API calls, form validation, table, chart, error messages
tests/            pytest suite — each test gets its own temporary database
docs/design.md    Design notes: goals, non-goals, approaches considered
```

A request flows **routes → schemas (validation) → repository → models → SQLite**.
Each layer has one job, so validation rules, queries and HTTP handling can each be
changed and tested on their own.

## Key decisions and trade-offs

- **FastAPI + Pydantic.** Validation is declared once on the request model
  (`SymptomCreate`) and enforced before any endpoint code runs. Bad input gets a
  consistent `422` that names the field, which the front end uses to show the
  message next to the right input.
- **Strict severity.** Severity uses Pydantic's strict mode, so `"5"`, `5.5` and `true`
  are rejected rather than silently converted. For medical data, guessing what the
  client meant is worse than asking again.
- **Whitespace-only descriptions are empty.** The description is trimmed before the
  length check, so `"   "` is rejected rather than stored as a blank entry.
- **Timestamps stored in UTC.** Clients can send any timezone offset; it is converted
  to UTC on the way in. SQLite drops timezone information, so a small custom column
  type (`UTCDateTime`) re-attaches UTC when reading. The browser shows times in the
  user's local timezone.
- **Stable sorting.** Logs are ordered by `timestamp`, then `id`, so two entries with
  the same timestamp always come back in the same order. An index on
  `(patient_id, timestamp)` keeps that query fast as data grows.
- **Patient ID in the URL.** Logs belong to a patient, so the patient is part of the
  resource path (`/patients/{id}/symptoms`), and extra body fields are forbidden so
  the body can't name a different patient.
- **SQLite.** No database server to install, so a reviewer can run the project in
  under a minute. SQLAlchemy keeps the code portable to PostgreSQL by changing the URL.
- **Plain HTML/CSS/JS front end, served by the same app.** One page doesn't need a
  framework or a build step, and serving it from FastAPI means one command runs
  everything and no CORS setup is needed.
- **Front-end error handling.** Every request has a 10-second timeout. Network
  failures, timeouts, server errors and validation errors each get their own plain
  message. **What the user typed is never cleared on failure**, and the submit button
  is disabled while saving, so an entry can't be submitted twice by accident.
- **No entries under the wrong patient.** The Log card always names the patient that
  entries are saved for. If the ID box is edited without pressing "Open", a warning
  says new entries still go to the current patient.
- **Safe rendering.** User text is inserted with `textContent`, never `innerHTML`, so a
  description like `<img src=x onerror=alert(1)>` is shown as text and never runs.
- **Insights for the doctor, not just data.** The brief's goal is sharing insights with
  healthcare providers, so the app says what changed: this week's average severity
  against last week's, labelled *improving*, *worsening* or *steady*. It only counts
  as a change if the average moves by at least 1 point on the 1–10 scale, and it says
  "not enough data" rather than guess when a week is empty. The calculation is a pure
  function (`summarize(logs, now)`), so every rule is tested without a database or a
  real clock. "Print for my doctor" uses print styles to turn the page into a clean
  report (summary, chart and full history) that can also be saved as a PDF.
- **Honest chart.** The x-axis is real time, so a gap of days looks like a gap. The
  y-axis is fixed at 1–10 so small changes don't look dramatic, and the curve never
  overshoots the real values. Chart.js is pinned to a version with a
  [Subresource Integrity](https://developer.mozilla.org/docs/Web/Security/Subresource_Integrity)
  hash, so the browser refuses a tampered file.

## Testing

`uv run pytest` runs 65 tests against a fresh temporary SQLite database each:

- **Creating logs:** valid input, default timestamp, timezone conversion, boundaries
  (severity 1 and 10, 500-character description).
- **Rejecting bad input:** empty, whitespace-only, too long or non-string
  descriptions; severity `0`, `11`, `-1`, `5.5`, `5.0`, `"5"`, `true`, `null` or missing;
  future or out-of-range timestamps; unknown fields; malformed JSON; invalid patient
  IDs on both endpoints.
- **Listing logs:** newest first by default, oldest first with `order=asc`, ties broken
  by id, invalid `order`, unknown patient (empty list), and **one patient never sees
  another patient's logs**.
- **Doctor summary:** improving / worsening / steady / not-enough-data (including a
  change of exactly one point between decimal averages), the exact week boundaries,
  rounding, the mild / moderate / severe breakdown, ties for "most severe", patient
  isolation and an empty patient.
- **Serving the UI:** the page and its assets load.

The front end was checked by hand in a real browser: submitting with the server
unreachable, server errors, validation errors, slow responses, the chart library
blocked, the printed report, and a 375px-wide phone screen.

## Limitations and next steps

- **No authentication** (out of scope for this brief): anyone who knows a patient ID
  can read and add that patient's logs. A real deployment would add login and check
  that the signed-in user owns the patient ID.
- Entries can't be edited or deleted yet.
- No automated browser tests. Playwright end-to-end tests for the error states
  would be the next addition.
- For larger histories: pagination on the list endpoint and a date-range filter on
  the chart.
- Schema changes would need migrations (Alembic) instead of `create_all`.

## AI usage

AI tools were allowed for this brief. I used **Claude Code** (Anthropic's AI coding
assistant, running the Claude Opus model in VS Code) as a pair programmer.

**My part**

- Chose the brief, created the repository and chose the stack: Python with FastAPI
  and SQLite, so that I can explain every part of it.
- Set the standards for the work: small, meaningful commits, clean and readable code,
  a polished UI, and every feature checked end to end before it counts as done.
- Reviewed and approved the design ([`docs/design.md`](docs/design.md)) before any
  code was written, including the data model, the API shape and the validation rules.
- Checked the plan against every requirement and scoring criterion in the brief.
  That review added the GitHub Actions workflow, so every push is tested automatically.
- Asked for the project to stand out from other submissions. The doctor summary and
  printable report were added in response to that request.
- Wrote the severity breakdown myself: this week's mild / moderate / severe counts in
  the summary API. That covers the schema field, the `_severity_breakdown` calculation
  in [`app/summary.py`](app/summary.py) and its test. Claude Code gave me the steps and
  reviewed my change, then showed the counts on the summary card.
- Recorded the demo video and the code walkthrough.

**Claude Code's part**

- Turned the brief and my decisions into the design notes and a step-by-step plan.
- Wrote the code apart from the severity breakdown above: the backend (`app/`), the
  tests (`tests/`), the front end (`static/`), the CI workflow and the first draft of
  this README.
- Checked its own work: ran the tests and linter after every step, drove a real
  browser to test the UI (error states, phone layout, chart edge cases) and followed
  this README on a fresh clone to confirm the setup steps work.
- Ran an independent review of the whole project. It found two bugs, both fixed with
  a test first: extreme timestamps caused a server error (500) instead of a validation
  error (422), and an entry could be saved under the previous patient if the ID box
  had been edited without pressing "Open".
- Ran a second review of the doctor summary. It found that a change of exactly one
  point could show as "steady" because of floating-point rounding (1.3 − 2.3 =
  −0.9999…), which was also fixed with a test first.

**How the result was verified**

- 65 automated tests and lint checks pass locally and on GitHub Actions
  (Python 3.12 and 3.14).
- The setup steps in this README were followed on a fresh clone.
- The UI was checked in a real browser, including with the server unreachable and the
  chart library blocked.
