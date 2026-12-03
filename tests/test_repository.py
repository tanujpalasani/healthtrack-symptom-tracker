"""Tests for the database layer: storing logs and reading them back in order."""

from datetime import UTC, datetime, timedelta, timezone

from sqlalchemy.orm import Session

from app.repository import create_log, list_logs
from app.schemas import SortOrder, SymptomCreate

NOV_1 = datetime(2026, 11, 1, 9, 0, tzinfo=UTC)
NOV_2 = datetime(2026, 11, 2, 9, 0, tzinfo=UTC)
NOV_3 = datetime(2026, 11, 3, 9, 0, tzinfo=UTC)


def add(session: Session, patient_id: str, when: datetime | None, text: str = "Headache"):
    return create_log(
        session, patient_id, SymptomCreate(description=text, severity=5, timestamp=when)
    )


def add_out_of_order(session: Session) -> None:
    for when in (NOV_2, NOV_1, NOV_3):
        add(session, "p1", when)


def test_list_logs_sorted_by_timestamp_desc_by_default(session: Session) -> None:
    add_out_of_order(session)

    logs = list_logs(session, "p1")

    assert [log.timestamp for log in logs] == [NOV_3, NOV_2, NOV_1]


def test_list_logs_ascending(session: Session) -> None:
    add_out_of_order(session)

    logs = list_logs(session, "p1", SortOrder.ASC)

    assert [log.timestamp for log in logs] == [NOV_1, NOV_2, NOV_3]


def test_equal_timestamps_tie_break_by_id(session: Session) -> None:
    first = add(session, "p1", NOV_1, "first")
    second = add(session, "p1", NOV_1, "second")

    assert [log.id for log in list_logs(session, "p1", SortOrder.ASC)] == [first.id, second.id]
    assert [log.id for log in list_logs(session, "p1", SortOrder.DESC)] == [second.id, first.id]


def test_list_logs_only_returns_that_patient(session: Session) -> None:
    add(session, "p1", NOV_1)
    add(session, "p2", NOV_2)
    add(session, "p1", NOV_3)

    logs = list_logs(session, "p1")

    assert len(logs) == 2
    assert all(log.patient_id == "p1" for log in logs)


def test_unknown_patient_returns_empty_list(session: Session) -> None:
    add(session, "p1", NOV_1)

    assert list_logs(session, "nobody") == []


def test_timestamp_round_trips_as_aware_utc(session: Session) -> None:
    india_time = datetime(2026, 11, 30, 10, 0, tzinfo=timezone(timedelta(hours=5, minutes=30)))
    created = add(session, "p1", india_time)
    session.expire_all()  # force a real read from the database

    stored = list_logs(session, "p1")[0]

    assert stored.id == created.id
    assert stored.timestamp.tzinfo == UTC
    assert stored.timestamp == datetime(2026, 11, 30, 4, 30, tzinfo=UTC)


def test_default_timestamp_is_now_utc(session: Session) -> None:
    created = add(session, "p1", None)

    assert created.timestamp.tzinfo == UTC
    assert abs(datetime.now(UTC) - created.timestamp) < timedelta(seconds=5)
