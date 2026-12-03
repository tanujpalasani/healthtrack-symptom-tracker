"""Request/response shapes and the validation rules for incoming data."""

from datetime import UTC, datetime, timedelta
from enum import StrEnum
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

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
        value = value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)
        if value > datetime.now(UTC) + CLOCK_SKEW_ALLOWANCE:
            raise ValueError("Timestamp cannot be in the future")
        return value
