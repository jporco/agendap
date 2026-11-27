"""Run the compiled local application, without touching desktop sessions."""

import subprocess
import sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent
subprocess.run(["docker", "compose", "up", "-d", "--wait", "db"], cwd=root, check=True)
subprocess.run([sys.executable, "manage.py", "migrate"], cwd=root, check=True)
subprocess.run(
    [
        sys.executable,
        "-m",
        "gunicorn",
        "config.wsgi:application",
        "--bind",
        "127.0.0.1:8018",
        "--workers",
        "2",
        "--timeout",
        "45",
        "--access-logfile",
        "-",
    ],
    cwd=root,
    check=True,
)
