#!/usr/bin/env bash
set -euo pipefail

umask 077

MOTS_DB="${MOTS_DB:-/var/lib/mots-fr/mots.db}"
MOTS_BACKUP_DIR="${MOTS_BACKUP_DIR:-/var/backups/mots-fr}"
TODAY="$(date +%Y%m%d)"
OUT_FILE="${MOTS_BACKUP_DIR}/mots-progress-${TODAY}.json.gz"

mkdir -p "$MOTS_BACKUP_DIR"
TMP_FILE="$(mktemp "${MOTS_BACKUP_DIR}/.mots-progress-XXXXXX.tmp")"

cleanup() {
  rm -f "$TMP_FILE"
}
trap cleanup EXIT

python3 - "$MOTS_DB" "$TMP_FILE" <<'PY'
import gzip
import json
import sqlite3
import sys
from datetime import datetime, timezone
from urllib.parse import quote

db_path, tmp_path = sys.argv[1], sys.argv[2]
tables = ("WordMemory", "ReviewLog", "StarBook", "StudyDaily")

src_uri = f"file:{quote(db_path)}?mode=ro"
src = sqlite3.connect(src_uri, uri=True, timeout=10.0)
mem = sqlite3.connect(":memory:")
try:
    src.backup(mem)
    mem.row_factory = sqlite3.Row
    existing_tables = {
        row[0]
        for row in mem.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table'"
        ).fetchall()
    }
    data = {}
    for table in tables:
        if table in existing_tables:
            rows = mem.execute(f'SELECT * FROM "{table}"').fetchall()
            data[table] = [dict(row) for row in rows]
        else:
            data[table] = []
finally:
    mem.close()
    src.close()

payload = {
    "format": "mots-progress-v2",
    "exportedAt": datetime.now(timezone.utc).isoformat(),
    "tables": data,
}

with gzip.open(tmp_path, "wt", encoding="utf-8", compresslevel=6) as fh:
    json.dump(payload, fh, ensure_ascii=False, separators=(",", ":"))
PY

mv -f "$TMP_FILE" "$OUT_FILE"
find "$MOTS_BACKUP_DIR" -maxdepth 1 -type f -name 'mots-progress-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9].json.gz' -mtime +29 -delete
echo "backup written: ${OUT_FILE}"
