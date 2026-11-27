"""Visual bounds; immutable planning and execution timestamps are never changed."""

from datetime import timedelta

TOLERANCE = timedelta(minutes=10)


def outside_tolerance(actual, planned):
    return (
        abs(
            actual.replace(second=0, microsecond=0)
            - planned.replace(second=0, microsecond=0)
        )
        > TOLERANCE
    )


def render_bounds(row):
    start, end = row["starts_at"], row["ends_at"]
    actual_start, actual_end = row.get("work_started_at"), row.get("completed_at")
    if (
        row.get("status") != "completed"
        or not actual_start
        or not actual_end
        or actual_end < actual_start
    ):
        return start, end
    shown_start = actual_start if outside_tolerance(actual_start, start) else start
    shown_end = actual_end if outside_tolerance(actual_end, end) else end
    if shown_end <= shown_start:
        shown_start, shown_end = (
            actual_start,
            max(actual_end, actual_start + timedelta(minutes=1)),
        )
    return shown_start, shown_end
