"""Retenção de backups de deploy: mantém só os N mais recentes."""

import datetime
import importlib.util
import tempfile
import unittest
from pathlib import Path


def load_backup():
    path = Path(__file__).resolve().parents[1] / "backup.py"
    spec = importlib.util.spec_from_file_location("backup_mod", path)
    mod = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(mod)
    return mod


class BackupPruneTests(unittest.TestCase):
    def test_keeps_newest_per_pattern(self):
        backup = load_backup()
        with tempfile.TemporaryDirectory() as raw:
            directory = Path(raw)
            for stamp in (
                "20261120T010000Z",
                "20261121T010000Z",
                "20261122T010000Z",
                "20261123T010000Z",
            ):
                (directory / f"agenda-{stamp}.dump").write_bytes(b"d")
                (directory / f"evidencias-{stamp}.tar.gz").write_bytes(b"e")
            (directory / "notes.txt").write_text("keep")
            (directory / "code-before-x.tar.gz").write_bytes(b"x")
            removed = backup.prune_backups(directory, keep=2)
            self.assertEqual(len(removed), 4)
            names = {p.name for p in directory.iterdir()}
            self.assertEqual(
                names,
                {
                    "agenda-20261123T010000Z.dump",
                    "agenda-20261122T010000Z.dump",
                    "evidencias-20261123T010000Z.tar.gz",
                    "evidencias-20261122T010000Z.tar.gz",
                    "notes.txt",
                    "code-before-x.tar.gz",
                },
            )

    def test_dry_run_lists_without_deleting(self):
        backup = load_backup()
        with tempfile.TemporaryDirectory() as raw:
            directory = Path(raw)
            for stamp in ("20261120T010000Z", "20261121T010000Z", "20261122T010000Z"):
                (directory / f"agenda-{stamp}.dump").write_bytes(b"d")
                (directory / f"evidencias-{stamp}.tar.gz").write_bytes(b"e")
            would = backup.prune_backups(directory, keep=2, dry_run=True)
            self.assertEqual(len(would), 2)
            self.assertEqual(len(list(directory.iterdir())), 6)

    def test_protects_todays_latest_until_newer_exists(self):
        backup = load_backup()
        now = datetime.datetime(2026, 11, 26, 15, 0, tzinfo=datetime.timezone.utc)
        with tempfile.TemporaryDirectory() as raw:
            directory = Path(raw)
            only = directory / "evidencias-20261126T120000Z.tar.gz"
            only.write_bytes(b"e")
            older = directory / "evidencias-20261125T120000Z.tar.gz"
            older.write_bytes(b"e")
            # keep=1 would normally drop the 25th; today's sole/latest must stay
            # when it is index 0 — newest is today, so only older is deleted.
            removed = backup.prune_backups(directory, keep=1, now=now)
            self.assertEqual([p.name for p in removed], ["evidencias-20261125T120000Z.tar.gz"])
            self.assertTrue(only.exists())

    def test_missing_dir_is_noop(self):
        backup = load_backup()
        self.assertEqual(backup.prune_backups(Path("/tmp/no-such-backup-dir-xyz"), keep=2), [])

    def test_default_keep_is_two(self):
        backup = load_backup()
        self.assertEqual(backup.KEEP, 2)


if __name__ == "__main__":
    unittest.main()
