"""The doctor summary: turns a patient's logs into a few plain figures.

This is a pure function of (logs, now) with no database or clock access, so every
rule below is easy to test.
"""

from collections.abc import Sequence
from datetime import datetime, timedelta

from app.models import SymptomLog
from app.schemas import PatientSummary, SymptomRead, Trend, WindowStats

WEEK = timedelta(days=7)
# How much the weekly average must move (on the 1-10 scale) to count as a change.
TREND_THRESHOLD = 1.0


def summarize(logs: Sequence[SymptomLog], now: datetime) -> PatientSummary:
    """Summarise one patient's logs as of `now`."""
    last_week = [log for log in logs if now - WEEK < log.timestamp <= now]
    previous_week = [log for log in logs if now - 2 * WEEK < log.timestamp <= now - WEEK]

    this_week_stats = _window_stats(last_week)
    previous_week_stats = _window_stats(previous_week)

    # Ties go to the most recent entry: compare by (severity, timestamp, id).
    most_severe = max(logs, key=lambda log: (log.severity, log.timestamp, log.id), default=None)
    latest = max(logs, key=lambda log: (log.timestamp, log.id), default=None)

    return PatientSummary(
        total_entries=len(logs),
        last_7_days=this_week_stats,
        previous_7_days=previous_week_stats,
        trend=_trend(this_week_stats, previous_week_stats),
        most_severe=SymptomRead.model_validate(most_severe) if most_severe is not None else None,
        latest=SymptomRead.model_validate(latest) if latest is not None else None,
        severity_breakdown=_severity_breakdown(last_week),
        generated_at=now,
    )


def _window_stats(logs: list[SymptomLog]) -> WindowStats:
    if not logs:
        return WindowStats(entries=0, average_severity=None)
    average = sum(log.severity for log in logs) / len(logs)
    return WindowStats(entries=len(logs), average_severity=round(average, 1))


def _severity_breakdown(logs: list[SymptomLog]) -> dict[str, int]:
    breakdown = {"mild": 0, "moderate": 0, "severe": 0}

    for log in logs:
        if log.severity <= 3:
            breakdown["mild"] += 1
        elif log.severity <= 6:
            breakdown["moderate"] += 1
        else:
            breakdown["severe"] += 1

    return breakdown


def _trend(this_week: WindowStats, previous_week: WindowStats) -> Trend:
    if this_week.average_severity is None or previous_week.average_severity is None:
        return "not_enough_data"
    # Round the difference too: 1.3 - 2.3 is -0.9999999999999998 in floating point,
    # and a change of exactly one point must count.
    change = round(this_week.average_severity - previous_week.average_severity, 1)
    if change <= -TREND_THRESHOLD:
        return "improving"  # lower severity is better
    if change >= TREND_THRESHOLD:
        return "worsening"
    return "steady"
