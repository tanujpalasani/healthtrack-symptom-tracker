"""Tests for POST /api/patients/{patient_id}/symptoms."""

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

URL = "/api/patients/patient-1/symptoms"
VALID = {"description": "Headache", "severity": 5}


def post(client: TestClient, body: dict[str, Any], url: str = URL):
    return client.post(url, json=body)


def error_field(response) -> str:
    """The name of the field the first validation error is about."""
    return response.json()["detail"][0]["loc"][-1]


def parse(timestamp: str) -> datetime:
    return datetime.fromisoformat(timestamp)


def test_create_valid_log_returns_201(client: TestClient) -> None:
    response = post(
        client,
        {
            "description": "  Headache after lunch ",
            "severity": 6,
            "timestamp": "2026-11-30T10:00:00+05:30",
        },
    )

    assert response.status_code == 201
    body = response.json()
    assert isinstance(body["id"], int)
    assert body["patient_id"] == "patient-1"
    assert body["description"] == "Headache after lunch"
    assert body["severity"] == 6
    assert parse(body["timestamp"]) == datetime(2026, 11, 30, 4, 30, tzinfo=UTC)


def test_create_without_timestamp_uses_now(client: TestClient) -> None:
    response = post(client, VALID)

    assert response.status_code == 201
    created_at = parse(response.json()["timestamp"])
    assert abs(datetime.now(UTC) - created_at) < timedelta(seconds=5)


def test_naive_timestamp_treated_as_utc(client: TestClient) -> None:
    response = post(client, {**VALID, "timestamp": "2026-11-30T10:00:00"})

    assert response.status_code == 201
    assert parse(response.json()["timestamp"]) == datetime(2026, 11, 30, 10, 0, tzinfo=UTC)


@pytest.mark.parametrize(
    "body",
    [
        {"description": "", "severity": 5},
        {"description": "   \n\t", "severity": 5},
        {"description": "x" * 501, "severity": 5},
        {"severity": 5},
        {"description": 123, "severity": 5},
    ],
    ids=["empty", "whitespace-only", "too-long", "missing", "not-a-string"],
)
def test_rejects_bad_description(client: TestClient, body: dict[str, Any]) -> None:
    response = post(client, body)

    assert response.status_code == 422
    assert error_field(response) == "description"


def test_accepts_500_char_description(client: TestClient) -> None:
    response = post(client, {"description": "x" * 500, "severity": 5})

    assert response.status_code == 201


@pytest.mark.parametrize(
    "severity",
    [0, 11, -1, 5.5, 5.0, "5", True, None],
    ids=["zero", "eleven", "negative", "decimal", "float-whole", "string", "bool", "null"],
)
def test_rejects_bad_severity(client: TestClient, severity: Any) -> None:
    response = post(client, {"description": "Headache", "severity": severity})

    assert response.status_code == 422
    assert error_field(response) == "severity"


def test_rejects_missing_severity(client: TestClient) -> None:
    response = post(client, {"description": "Headache"})

    assert response.status_code == 422
    assert error_field(response) == "severity"


@pytest.mark.parametrize("severity", [1, 10])
def test_accepts_boundary_severity(client: TestClient, severity: int) -> None:
    response = post(client, {"description": "Headache", "severity": severity})

    assert response.status_code == 201
    assert response.json()["severity"] == severity


def test_rejects_future_timestamp(client: TestClient) -> None:
    tomorrow = (datetime.now(UTC) + timedelta(days=1)).isoformat()

    response = post(client, {**VALID, "timestamp": tomorrow})

    assert response.status_code == 422
    assert error_field(response) == "timestamp"
    assert "future" in response.json()["detail"][0]["msg"]


@pytest.mark.parametrize(
    "timestamp",
    ["0001-01-01T00:00:00+01:00", "9999-12-31T23:59:59-01:00"],
    ids=["before-year-1-in-utc", "after-year-9999-in-utc"],
)
def test_rejects_out_of_range_timestamp(client: TestClient, timestamp: str) -> None:
    response = post(client, {**VALID, "timestamp": timestamp})

    assert response.status_code == 422
    assert error_field(response) == "timestamp"


def test_accepts_timestamp_within_clock_skew_allowance(client: TestClient) -> None:
    one_minute_ahead = (datetime.now(UTC) + timedelta(minutes=1)).isoformat()

    response = post(client, {**VALID, "timestamp": one_minute_ahead})

    assert response.status_code == 201


def test_rejects_unknown_fields(client: TestClient) -> None:
    response = post(client, {**VALID, "patient_id": "someone-else"})

    assert response.status_code == 422


@pytest.mark.parametrize(
    "patient_id",
    ["bad id", "a" * 65, "%2E%2E", "name@example"],
    ids=["space", "too-long", "dot-dot", "at-sign"],
)
def test_rejects_invalid_patient_id(client: TestClient, patient_id: str) -> None:
    response = post(client, VALID, url=f"/api/patients/{patient_id}/symptoms")

    assert response.status_code == 422


def test_rejects_malformed_json(client: TestClient) -> None:
    response = client.post(URL, content="{not json", headers={"Content-Type": "application/json"})

    assert response.status_code == 422


def test_html_in_description_stored_verbatim(client: TestClient) -> None:
    payload = "<img src=x onerror=alert(1)>"

    response = post(client, {"description": payload, "severity": 3})

    assert response.status_code == 201
    assert response.json()["description"] == payload
