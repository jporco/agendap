"""A device timestamp is accepted only inside the authenticated replay transaction."""

from contextvars import ContextVar

from django.utils import timezone

replay_time = ContextVar("replay_time", default=None)


def now():
    return replay_time.get() or timezone.now()


def event(**fields):
    from .models import Event

    row = Event.objects.create(**fields)
    at = replay_time.get()
    if at is not None:
        Event.objects.filter(pk=row.pk).update(at=at)
        row.at = at
    return row
