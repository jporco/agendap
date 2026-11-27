"""Consistent database dump and evidence archive; never removes source data.

Retention: keep only the newest BACKUP_KEEP agenda-*.dump and evidencias-*.tar.gz
pairs under .runtime/backups. Other files in that directory are left alone.
Never touches media/, .env, or the Postgres volume.
"""

from __future__ import annotations

import argparse
import datetime
import os
import subprocess
import tarfile
from pathlib import Path

root = Path(__file__).resolve().parent.parent
destination = root / ".runtime" / "backups"
# Conservative: each evidencias archive is ~1–2G; 2 is enough for rollback.
KEEP = max(1, int(os.environ.get("BACKUP_KEEP", "2")))

_PATTERNS = ("agenda-*.dump", "evidencias-*.tar.gz")


def _stamp_date(name: str) -> str | None:
    """Extract YYYYMMDD from agenda-/evidencias- UTC stamp names."""
    for prefix, suffix in (("agenda-", ".dump"), ("evidencias-", ".tar.gz")):
        if name.startswith(prefix) and name.endswith(suffix):
            stamp = name[len(prefix) : -len(suffix)]
            if len(stamp) >= 8 and stamp[:8].isdigit():
                return stamp[:8]
    return None


def list_prune_candidates(
    directory: Path,
    keep: int = KEEP,
    *,
    now: datetime.datetime | None = None,
) -> tuple[list[Path], list[Path]]:
    """Return (keep_paths, delete_paths) for managed backup patterns only.

    Never marks today's newest file for deletion until a newer sibling exists.
    """
    keep = max(1, keep)
    now = now or datetime.datetime.now(datetime.timezone.utc)
    today = now.astimezone(datetime.timezone.utc).strftime("%Y%m%d")
    kept: list[Path] = []
    delete: list[Path] = []
    if not directory.is_dir():
        return kept, delete

    for pattern in _PATTERNS:
        files = sorted(directory.glob(pattern), key=lambda p: p.name, reverse=True)
        for index, path in enumerate(files):
            if index < keep:
                kept.append(path)
                continue
            # Safety: never delete today's latest until a newer backup exists.
            stamp_day = _stamp_date(path.name)
            newer_exists = any(other.name > path.name for other in files)
            if stamp_day == today and not newer_exists:
                kept.append(path)
                continue
            delete.append(path)
    return kept, delete


def prune_backups(
    directory: Path,
    keep: int = KEEP,
    *,
    dry_run: bool = False,
    now: datetime.datetime | None = None,
) -> list[Path]:
    """Remove older managed backups; return paths removed (or that would be)."""
    _kept, delete = list_prune_candidates(directory, keep, now=now)
    if dry_run:
        return delete
    removed: list[Path] = []
    for path in delete:
        path.unlink(missing_ok=True)
        removed.append(path)
    return removed


def _create_backup() -> tuple[Path, Path]:
    destination.mkdir(parents=True, exist_ok=True, mode=0o700)
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    dump = destination / f"agenda-{stamp}.dump"
    with dump.open("xb") as file:
        os.chmod(dump, 0o600)
        subprocess.run(
            [
                "docker",
                "compose",
                "exec",
                "-T",
                "db",
                "pg_dump",
                "-U",
                "agenda",
                "-d",
                "agenda",
                "-Fc",
            ],
            cwd=root,
            stdout=file,
            check=True,
        )
    archive = destination / f"evidencias-{stamp}.tar.gz"
    with tarfile.open(archive, "x:gz") as file:
        for name in ["media", "logos"]:
            if (root / name).exists():
                file.add(root / name, arcname=name)
    os.chmod(archive, 0o600)
    return dump, archive


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Backup agenda DB + evidencias com retenção.")
    parser.add_argument(
        "--prune-only",
        action="store_true",
        help="Só aplica retenção; não cria backup novo.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Lista o que a retenção apagaria; não remove nada.",
    )
    parser.add_argument(
        "--keep",
        type=int,
        default=KEEP,
        help=f"Quantos arquivos recentes manter por padrão (default {KEEP} / BACKUP_KEEP).",
    )
    args = parser.parse_args(argv)
    keep = max(1, args.keep)

    if not args.prune_only:
        if args.dry_run:
            print("dry-run: retenção apenas (use --prune-only --dry-run); backup não criado")
        else:
            dump, archive = _create_backup()
            print(f"Backup concluído: {dump.name} e {archive.name}")

    kept, delete = list_prune_candidates(destination, keep)
    if args.dry_run:
        print(f"retenção dry-run: KEEP={keep} dir={destination}")
        for path in kept:
            print(f"  keep  {path.name}")
        for path in delete:
            print(f"  delete {path.name}")
        print(f"retenção dry-run: manteria {len(kept)}, removeria {len(delete)}")
        return 0

    removed = prune_backups(destination, keep)
    if removed:
        print(f"Retenção: removidos {len(removed)} arquivo(s); mantidos {keep} mais recentes por padrão")
    else:
        print(f"Retenção: nada a remover (KEEP={keep})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
