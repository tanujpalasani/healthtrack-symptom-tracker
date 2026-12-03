"""Database queries for symptom logs. Routes call these; nothing else touches SQL."""

from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import SymptomLog
from app.schemas import SortOrder, SymptomCreate


def create_log(session: Session, patient_id: str, data: SymptomCreate) -> SymptomLog:
    """Save a new symptom log and return it with its generated id."""
    log = SymptomLog(
        patient_id=patient_id,
        description=data.description,
        severity=data.severity,
        timestamp=data.timestamp or datetime.now(UTC),
    )
    session.add(log)
    session.commit()
    session.refresh(log)
    return log


def list_logs(
    session: Session, patient_id: str, order: SortOrder = SortOrder.DESC
) -> list[SymptomLog]:
    """Return every log for one patient, sorted by timestamp.

    Logs with the same timestamp are ordered by id (i.e. the order they were saved),
    so the result is always stable.
    """
    if order is SortOrder.ASC:
        ordering = (SymptomLog.timestamp.asc(), SymptomLog.id.asc())
    else:
        ordering = (SymptomLog.timestamp.desc(), SymptomLog.id.desc())

    query = select(SymptomLog).where(SymptomLog.patient_id == patient_id).order_by(*ordering)
    return list(session.scalars(query))
