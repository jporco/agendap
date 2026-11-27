"""Cached administration-only measurement; directory walks never run in a request."""
import os
import shutil
import threading
import time
from pathlib import Path

from django.conf import settings
from django.core.cache import cache
from django.db import close_old_connections, connection
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.response import Response
from .permissions import require

KEY = "system-storage-v1"
_lock = threading.Lock()


def file_size(roots, seconds=30):
    total, skipped, seen = 0, 0, set()
    pending = list(roots)
    deadline = time.monotonic() + seconds
    while pending:
        if time.monotonic() > deadline:
            return total, skipped, False
        path = pending.pop()
        try:
            info = path.lstat()
            identity = (info.st_dev, info.st_ino)
            if path.is_symlink() or identity in seen:
                continue
            seen.add(identity)
            if path.is_dir():
                with os.scandir(path) as entries:
                    pending.extend(Path(entry.path) for entry in entries if not entry.is_symlink())
            else:
                total += getattr(info, "st_blocks", 0) * 512 or info.st_size
        except OSError:
            skipped += 1
    return total, skipped, skipped == 0


def measure():
    result = {"measured_at": timezone.now().isoformat()}
    try:
        disk = shutil.disk_usage(settings.BASE_DIR)
        result["disk"] = dict(total=disk.total, used=disk.used, free=disk.free)
    except OSError:
        result["disk"] = None
    close_old_connections()
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_database_size(current_database())")
            result["database_bytes"] = cursor.fetchone()[0]
    except Exception:
        result["database_bytes"] = None
    finally:
        connection.close()
    roots = [Path(settings.BASE_DIR), Path(settings.MEDIA_ROOT)]
    size, skipped, complete = file_size(roots)
    result.update(project_bytes=size, skipped=skipped, complete=complete)
    return result


def _refresh():
    try:
        cache.set(KEY, measure(), 3600)
    finally:
        _lock.release()


@api_view(["GET"])
def status(request):
    require(request.user, "manage_settings")
    result = cache.get(KEY)
    stale = not result or (timezone.now() - timezone.datetime.fromisoformat(result["measured_at"])).total_seconds() > 300
    if stale and _lock.acquire(blocking=False):
        try:
            threading.Thread(target=_refresh, name="storage-measure", daemon=True).start()
        except Exception:
            _lock.release()
            raise
    return Response({"collecting": _lock.locked(), **(result or {})})
