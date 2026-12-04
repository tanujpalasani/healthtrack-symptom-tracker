"""Request/response shapes and the validation rules for incoming data."""

from datetime import UTC, datetime, timedelta
from enum import StrEnum
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

# Patient IDs: 1-64 letters, digits, hyphens or underscores (safe to put in a URL).
PATIENT_ID_PATTERN = r"^[A-Za-z0-9_-]{1,64}$"

# Small allowance so a device clock running slightly fast isn't treated as "the future".
CLOCK_SKEW_ALLOWANCE = timedelta(minutes=5)


class SortOrder(StrEnum):
    ASC = "asc"
    DESC = "desc"


class SymptomCreate(BaseModel):
    """Body of a request to log a new symptom."""

    model_config = ConfigDict(extra="forbid")

    # Surrounding whitespace is trimmed first, so "   " counts as empty.
    description: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)
    ]
    # strict=True: only real whole numbers are accepted (not "5", 5.5 or true).
    severity: Annotated[int, Field(strict=True, ge=1, le=10)]
    # When the symptom happened; defaults to "now" when left out.
    timestamp: datetime | None = None

    @field_validator("timestamp")
    @classmethod
    def normalise_timestamp(cls, value: datetime | None) -> datetime | None:
        if value is None:
            return None
        # A timestamp without a timezone is treated as UTC.
        try:
            value = value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)
        except OverflowError:
            # e.g. 0001-01-01T00:00+01:00 falls before year 1 once converted to UTC.
            raise ValueError("Timestamp is out of range") from None
        if value > datetime.now(UTC) + CLOCK_SKEW_ALLOWANCE:
            raise ValueError("Timestamp cannot be in the future")
        return value


class SymptomRead(BaseModel):
    """A stored symptom log, as returned by the API."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    patient_id: str
    description: str
    severity: int
    timestamp: datetime


class WindowStats(BaseModel):
    """Entries and average severity for one 7-day window."""

    entries: int
    average_severity: float | None  # None when the window has no entries


Trend = Literal["improving", "worsening", "steady", "not_enough_data"]


class PatientSummary(BaseModel):
    """A short overview of a patient's recent symptoms, written for their doctor."""

    total_entries: int
    last_7_days: WindowStats
    previous_7_days: WindowStats
    trend: Trend
    most_severe: SymptomRead | None
    latest: SymptomRead | None
    severity_breakdown: dict[str, int]
    generated_at: datetime
