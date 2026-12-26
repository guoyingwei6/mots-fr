"""Export .build/mots.db into Cloudflare D1 compatible SQL (no BEGIN/COMMIT/PRAGMA)."""

from __future__ import annotations

import argparse
import sqlite3
from pathlib import Path

TABLES = ("Book", "Word", "BookWord", "StarBook")


def sql_literal(val: object) -> str:
    if val is None:
        return "NULL"
    if isinstance(val, bool):
        return "1" if val else "0"
    if isinstance(val, int):
        return str(val)
    if isinstance(val, float):
        return repr(val)
    if isinstance(val, bytes):
        return "X'" + val.hex().upper() + "'"
    text = str(val).replace("'", "''")
    if "\r" in text or "\n" in text:
        parts: list[str] = []
        buf: list[str] = []
        for ch in text:
            if ch == "\n":
                if buf:
                    parts.append("'" + "".join(buf) + "'")
                    buf.clear()
                parts.append("char(10)")
            elif ch == "\r":
                if buf:
                    parts.append("'" + "".join(buf) + "'")
                    buf.clear()
                parts.append("char(13)")
            else:
                buf.append(ch)
        if buf:
            parts.append("'" + "".join(buf) + "'")
        return " || ".join(parts)
    return "'" + text + "'"


def export_d1_sql(db_path: Path, out_path: Path) -> dict[str, int]:
    if not db_path.is_file():
        raise FileNotFoundError(f"SQLite database not found: {db_path}")

    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
        counts: dict[str, int] = {}
        out_path.parent.mkdir(parents=True, exist_ok=True)
        with out_path.open("w", encoding="utf-8", newline="\n") as fh:
            for table in TABLES:
                cur = conn.execute(f'PRAGMA table_info("{table}")')
                cols = [row[1] for row in cur.fetchall()]
                if not cols:
                    raise RuntimeError(f"Missing table {table} in {db_path}")
                col_list = ", ".join(f'"{c}"' for c in cols)
                rows = conn.execute(f'SELECT {col_list} FROM "{table}"').fetchall()
                counts[table] = len(rows)

                for row in rows:
                    vals = ", ".join(sql_literal(v) for v in row)
                    if table == "Word":
                        # Exclude autoincrement id so existing rows keep stable id/slug anchors.
                        non_id_cols = [c for c in cols if c != "id"]
                        non_id_vals = [v for c, v in zip(cols, row) if c != "id"]
                        c_sql = ", ".join(f'"{c}"' for c in non_id_cols)
                        v_sql = ", ".join(sql_literal(v) for v in non_id_vals)
                        updates = ", ".join(
                            f'"{c}" = excluded."{c}"' for c in non_id_cols if c != "slug"
                        )
                        fh.write(
                            f'INSERT INTO "Word" ({c_sql}) VALUES ({v_sql}) '
                            f'ON CONFLICT("slug") DO UPDATE SET {updates};\n'
                        )
                    elif table == "Book":
                        updates = ", ".join(
                            f'"{c}" = excluded."{c}"' for c in cols if c != "slug"
                        )
                        fh.write(
                            f'INSERT INTO "Book" ({col_list}) VALUES ({vals}) '
                            f'ON CONFLICT("slug") DO UPDATE SET {updates};\n'
                        )
                    elif table == "BookWord":
                        fh.write(
                            f'INSERT INTO "BookWord" ({col_list}) VALUES ({vals}) '
                            f'ON CONFLICT("bookSlug", "wordSlug") DO UPDATE SET "sortOrder" = excluded."sortOrder";\n'
                        )
                    elif table == "StarBook":
                        fh.write(
                            f'INSERT INTO "StarBook" ({col_list}) VALUES ({vals}) '
                            f'ON CONFLICT("bookSlug") DO NOTHING;\n'
                        )
        return counts
    finally:
        conn.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Export mots.db to D1-compatible SQL")
    parser.add_argument("--db", type=Path, default=Path(".build/mots.db"))
    parser.add_argument("--out", type=Path, default=Path(".build/mots-d1.sql"))
    args = parser.parse_args()

    counts = export_d1_sql(args.db, args.out)
    size_mb = args.out.stat().st_size / (1024 * 1024)
    print(f"Exported D1 SQL to {args.out} ({size_mb:.2f} MB): {counts}")


if __name__ == "__main__":
    main()
