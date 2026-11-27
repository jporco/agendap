"""Read-only evidence that account/catalog/configuration rows survived maintenance."""
import hashlib
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
import django
django.setup()
from django.db import connection

result = {}
for table in ("core_user", "core_client", "core_service", "core_vehicle", "core_companysettings"):
    with connection.cursor() as cursor:
        cursor.execute(f"SELECT row_to_json(t) FROM {table} AS t ORDER BY id")
        rows = [row[0] for row in cursor.fetchall()]
    if table == "core_companysettings":
        for row in rows:
            for field in ("mobile_data_epoch", "mobile_purged_ids", "contract_source"):
                row.pop(field, None)
    result[table] = {
        "count": len(rows),
        "sha256": hashlib.sha256(json.dumps(rows, sort_keys=True, default=str).encode()).hexdigest(),
    }
print(json.dumps(result, sort_keys=True))
