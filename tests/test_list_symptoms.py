"""Tests for GET /api/patients/{patient_id}/symptoms."""

from datetime import datetime

import pytest
from fastapi.testclient import TestClient

NOV_1 = "2026-11-01T09:00:00Z"
NOV_2 = "2026-11-02T09:00:00Z"
NOV_3 = "2026-11-03T09:00:00Z"


def url(patient_id: str = "patient-1") -> str:
    return f"/api/patients/{patient_id}/symptoms"


def log_symptom(client: TestClient, timestamp: str, patient_id: str = "patient-1") -> None:
    body = {"description": "Headache", "severity": 4, "timestamp": timestamp}
    assert client.post(url(patient_id), json=body).status_code == 201


def timestamps(response) -> list[datetime]:
    return [datetime.fromisoformat(log["timestamp"]) for log in response.json()]


def log_out_of_order(client: TestClient) -> None:
    for timestamp in (NOV_2, NOV_1, NOV_3):
        log_symptom(client, timestamp)


def test_lists_logs_newest_first_by_default(client: TestClient) -> None:
    log_out_of_order(client)

    response = client.get(url())

    assert response.status_code == 200
    assert timestamps(response) == [datetime.fromisoformat(t) for t in (NOV_3, NOV_2, NOV_1)]


def test_lists_logs_oldest_first_with_order_asc(client: TestClient) -> None:
    log_out_of_order(client)

    response = client.get(url(), params={"order": "asc"})

    assert response.status_code == 200
    assert timestamps(response) == [datetime.fromisoformat(t) for t in (NOV_1, NOV_2, NOV_3)]


def test_rejects_invalid_order(client: TestClient) -> None:
    response = client.get(url(), params={"order": "sideways"})

    assert response.status_code == 422


def test_other_patients_logs_not_returned(client: TestClient) -> None:
    log_symptom(client, NOV_1, patient_id="patient-1")
    log_symptom(client, NOV_2, patient_id="patient-2")

    response = client.get(url("patient-1"))

    assert [log["patient_id"] for log in response.json()] == ["patient-1"]


def test_unknown_patient_returns_empty_list(client: TestClient) -> None:
    response = client.get(url("nobody-yet"))

    assert response.status_code == 200
    assert response.json() == []


@pytest.mark.parametrize(
    "patient_id",
    ["bad id", "a" * 65, "name@example"],
    ids=["space", "too-long", "at-sign"],
)
def test_list_rejects_invalid_patient_id(client: TestClient, patient_id: str) -> None:
    response = client.get(url(patient_id))

    assert response.status_code == 422


def test_patient_id_containing_slash_is_not_found(client: TestClient) -> None:
    # A "/" splits the URL into different path segments, so no route matches:
    # the standard answer is 404, and nothing is stored or returned.
    assert client.get(url("a%2Fb")).status_code == 404
    assert client.post(url("a%2Fb"), json={"description": "x", "severity": 1}).status_code == 404
