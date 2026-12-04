"""Tests for the doctor summary: the pure calculation and the API endpoint."""

from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from app.models import SymptomLog
from app.summary import summarize

NOW = datetime(2026, 12, 4, 12, 0, tzinfo=UTC)


def log(log_id: int, days_ago: float, severity: int) -> SymptomLog:
    return SymptomLog(
        id=log_id,
        patient_id="p1",
        description=f"entry {log_id}",
        severity=severity,
        timestamp=NOW - timedelta(days=days_ago),
    )


def test_no_logs() -> None:
    summary = summarize([], NOW)

    assert summary.total_entries == 0
    assert summary.last_7_days.entries == 0
    assert summary.last_7_days.average_severity is None
    assert summary.trend == "not_enough_data"
    assert summary.most_severe is None
    assert summary.latest is None
    assert summary.generated_at == NOW


def test_improving_when_this_week_is_at_least_one_point_lower() -> None:
    logs = [log(1, 10, 7), log(2, 9, 6), log(3, 3, 5), log(4, 1, 5)]

    summary = summarize(logs, NOW)

    assert summary.previous_7_days.entries == 2
    assert summary.previous_7_days.average_severity == 6.5
    assert summary.last_7_days.entries == 2
    assert summary.last_7_days.average_severity == 5.0
    assert summary.trend == "improving"


def test_worsening_when_this_week_is_at_least_one_point_higher() -> None:
    summary = summarize([log(1, 10, 3), log(2, 2, 4)], NOW)

    assert summary.trend == "worsening"


def test_steady_when_change_is_under_one_point() -> None:
    summary = summarize([log(1, 10, 4), log(2, 9, 5), log(3, 2, 5)], NOW)

    assert summary.previous_7_days.average_severity == 4.5
    assert summary.trend == "steady"


def test_change_of_exactly_one_point_counts_even_with_decimal_averages() -> None:
    # 2.3 -> 1.3 is exactly one point lower, but in floating point
    # 1.3 - 2.3 == -0.9999999999999998, which must not be read as "steady".
    logs = [log(1, 10, 2), log(2, 9, 2), log(3, 8, 3), log(4, 3, 1), log(5, 2, 1), log(6, 1, 2)]

    summary = summarize(logs, NOW)

    assert summary.previous_7_days.average_severity == 2.3
    assert summary.last_7_days.average_severity == 1.3
    assert summary.trend == "improving"


def test_not_enough_data_when_this_week_is_empty() -> None:
    summary = summarize([log(1, 10, 6)], NOW)

    assert summary.last_7_days.entries == 0
    assert summary.trend == "not_enough_data"


def test_entry_logged_right_now_counts_as_this_week() -> None:
    summary = summarize([log(1, 0, 4)], NOW)

    assert summary.last_7_days.entries == 1


def test_not_enough_data_when_previous_week_is_empty() -> None:
    summary = summarize([log(1, 2, 8), log(2, 1, 2)], NOW)

    assert summary.last_7_days.entries == 2
    assert summary.trend == "not_enough_data"


def test_week_boundaries() -> None:
    exactly_7_days = log(1, 7, 5)  # belongs to the previous week
    exactly_14_days = log(2, 14, 5)  # older than both weeks
    just_inside = log(3, 6.99, 5)

    summary = summarize([exactly_14_days, exactly_7_days, just_inside], NOW)

    assert summary.last_7_days.entries == 1
    assert summary.previous_7_days.entries == 1
    assert summary.total_entries == 3


def test_average_rounded_to_one_decimal() -> None:
    summary = summarize([log(1, 1, 1), log(2, 2, 2), log(3, 3, 2)], NOW)

    assert summary.last_7_days.average_severity == 1.7


def test_most_severe_prefers_most_recent_on_tie() -> None:
    logs = [log(1, 20, 8), log(2, 5, 3), log(3, 4, 8), log(4, 1, 2)]

    summary = summarize(logs, NOW)

    assert summary.most_severe is not None
    assert summary.most_severe.id == 3
    assert summary.latest is not None
    assert summary.latest.id == 4


def test_summary_endpoint(client: TestClient) -> None:
    url = "/api/patients/patient-1/symptoms"
    two_days_ago = (datetime.now(UTC) - timedelta(days=2)).isoformat()
    client.post(url, json={"description": "Headache", "severity": 6, "timestamp": two_days_ago})
    client.post(url, json={"description": "Better", "severity": 2})
    client.post("/api/patients/someone-else/symptoms", json={"description": "x", "severity": 9})

    response = client.get("/api/patients/patient-1/summary")

    assert response.status_code == 200
    body = response.json()
    assert body["total_entries"] == 2
    assert body["last_7_days"] == {"entries": 2, "average_severity": 4.0}
    assert body["trend"] == "not_enough_data"
    assert body["most_severe"]["description"] == "Headache"
    assert body["latest"]["description"] == "Better"


def test_summary_for_unknown_patient_is_empty(client: TestClient) -> None:
    response = client.get("/api/patients/nobody-yet/summary")

    assert response.status_code == 200
    assert response.json()["total_entries"] == 0


def test_summary_rejects_invalid_patient_id(client: TestClient) -> None:
    assert client.get("/api/patients/bad id/summary").status_code == 422


def test_severity_breakdown_counts_this_week_only() -> None:
    logs = [log(1, 10, 9), log(2, 3, 2), log(3, 2, 5), log(4, 1, 8), log(5, 1, 6)]

    summary = summarize(logs, NOW)

    assert summary.severity_breakdown == {"mild": 1, "moderate": 2, "severe": 1}
