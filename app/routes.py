"""HTTP endpoints. Kept thin: validate input, call the repository, return the result."""

from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Request, status
from sqlalchemy.orm import Session

from app import repository
from app.schemas import PATIENT_ID_PATTERN, PatientSummary, SortOrder, SymptomCreate, SymptomRead
from app.summary import summarize

router = APIRouter(prefix="/api")

PatientId = Annotated[str, Path(pattern=PATIENT_ID_PATTERN, description="The patient's ID")]


def get_session(request: Request) -> Iterator[Session]:
    """Open a database session for one request and always close it afterwards."""
    with request.app.state.session_factory() as session:
        yield session


DbSession = Annotated[Session, Depends(get_session)]


@router.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@router.post(
    "/patients/{patient_id}/symptoms",
    status_code=status.HTTP_201_CREATED,
    response_model=SymptomRead,
)
def create_symptom(patient_id: PatientId, body: SymptomCreate, session: DbSession) -> SymptomRead:
    """Log a new symptom for a patient."""
    log = repository.create_log(session, patient_id, body)
    return SymptomRead.model_validate(log)


@router.get("/patients/{patient_id}/symptoms", response_model=list[SymptomRead])
def list_symptoms(
    patient_id: PatientId, session: DbSession, order: SortOrder = SortOrder.DESC
) -> list[SymptomRead]:
    """Return all of a patient's logs sorted by timestamp (newest first by default)."""
    logs = repository.list_logs(session, patient_id, order)
    return [SymptomRead.model_validate(log) for log in logs]


@router.get("/patients/{patient_id}/summary", response_model=PatientSummary)
def get_summary(patient_id: PatientId, session: DbSession) -> PatientSummary:
    """A short overview for the patient's doctor: this week vs last week, and more."""
    logs = repository.list_logs(session, patient_id, SortOrder.ASC)
    return summarize(logs, datetime.now(UTC))
