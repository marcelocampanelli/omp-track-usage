#!/usr/bin/env python3
"""Checks the analytics snapshot SQL against a synthetic in-memory database.

Development-only dependency: python3's bundled sqlite3. The SQL text itself is
obtained from the extension's gjs module, so the tested query is the real one.
"""

import json
import os
import sqlite3
import subprocess
import tempfile
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MODULE = ROOT / "omp-usage@campanelli" / "lib" / "analyticsQuery.js"
HOUR = 3600000


def gjs_sql(now_ms):
    uri = MODULE.as_uri()
    source = (
        f"import {{ snapshotSql }} from '{uri}';\n"
        f"print(snapshotSql({int(now_ms)}));\n"
    )
    with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False) as handle:
        handle.write(source)
        temp = handle.name
    try:
        result = subprocess.run(
            ["gjs", "-m", temp], check=True, capture_output=True, text=True
        )
    finally:
        os.unlink(temp)
    return result.stdout.rstrip("\n")


def new_db():
    db = sqlite3.connect(":memory:")
    db.executescript(
        """
        CREATE TABLE message_rollup (
            bucket INTEGER NOT NULL,
            provider TEXT NOT NULL,
            model TEXT NOT NULL,
            requests INTEGER NOT NULL,
            input_tokens INTEGER NOT NULL,
            output_tokens INTEGER NOT NULL,
            cache_read_tokens INTEGER NOT NULL,
            cache_write_tokens INTEGER NOT NULL,
            cost_total REAL NOT NULL,
            unpriced INTEGER NOT NULL,
            cached_prompt_cost REAL NOT NULL,
            no_cache_input_cost REAL NOT NULL,
            first_ts INTEGER NOT NULL
        );
        CREATE TABLE rollup_dirty (bucket INTEGER PRIMARY KEY);
        CREATE TABLE messages (
            timestamp INTEGER NOT NULL,
            provider TEXT NOT NULL,
            model TEXT NOT NULL,
            input_tokens INTEGER NOT NULL,
            output_tokens INTEGER NOT NULL,
            cache_read_tokens INTEGER NOT NULL,
            cache_write_tokens INTEGER NOT NULL,
            total_tokens INTEGER NOT NULL,
            cost_total REAL NOT NULL,
            cost_unpriced INTEGER NOT NULL DEFAULT 0,
            cost_input REAL NOT NULL DEFAULT 0,
            cost_cache_read REAL NOT NULL DEFAULT 0,
            cost_cache_write REAL NOT NULL DEFAULT 0,
            cost_no_cache_input REAL NOT NULL DEFAULT 0,
            agent_type TEXT NOT NULL DEFAULT 'main'
        );
        """
    )
    return db


def add_rollup(db, bucket, provider, model, *, requests=1, i=0, o=0, cr=0, cw=0,
               cost=0.0, unpriced=0, pc=0.0, nc=0.0, first_ts=None):
    db.execute(
        "INSERT INTO message_rollup VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (bucket, provider, model, requests, i, o, cr, cw, cost, unpriced,
         pc, nc, bucket if first_ts is None else first_ts),
    )


def add_message(db, timestamp, provider, model, *, i=0, o=0, cr=0, cw=0,
                total=None, cost=0.0, unpriced=0, cost_input=0.0,
                cost_cache_read=0.0, cost_cache_write=0.0, cost_no_cache=0.0,
                agent_type="main"):
    if total is None:
        total = i + o + cr + cw
    db.execute(
        "INSERT INTO messages VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (timestamp, provider, model, i, o, cr, cw, total, cost, unpriced,
         cost_input, cost_cache_read, cost_cache_write, cost_no_cache,
         agent_type),
    )


def run_query(db, now_ms):
    sql = gjs_sql(now_ms)
    rows = db.execute(sql).fetchall()
    hex_text = "".join((cell or "") for row in rows for cell in row)
    snapshot = json.loads(bytes.fromhex(hex_text).decode("utf-8"))
    assert snapshot["v"] == 1
    assert snapshot["now"] == now_ms
    return snapshot


def period_rows(snapshot, period):
    return {
        (row[1], row[2]): {
            "requests": row[3], "input": row[4], "output": row[5],
            "cache_read": row[6], "cache_write": row[7], "cost": row[8],
            "unpriced": row[9], "pc": row[10], "nc": row[11],
            "tokens": row[4] + row[5] + row[6] + row[7],
        }
        for row in snapshot["rows"] if row[0] == period
    }


def test_sql_text():
    sql = gjs_sql(1234567890)
    assert "SELECT 1234567890" in sql
    assert "SELECT NOW" not in sql
    assert "unixepoch('subsec')" not in sql
    assert sql.count("1234567890") == 1


def test_boundaries_dirty_subagent_unpriced():
    db = new_db()
    base = 1_700_000_000_000 // HOUR * HOUR
    now = base + 1_800_000  # 30 minutes into the hour: every cut is a partial hour

    spans = {
        "24h": 86400000,
        "7d": 604800000,
        "30d": 2592000000,
    }
    first_ts = []
    for label, span in spans.items():
        cut = now - span
        bucket = cut // HOUR * HOUR
        provider = f"boundary-{label}"
        model = f"model-{label}"
        add_rollup(db, bucket, provider, model, requests=50, i=1000, o=1000,
                   cr=1000, cw=1000, cost=5.0, pc=2.0, nc=8.0,
                   first_ts=bucket - (100 if label == "24h" else 10))
        add_message(db, cut + 60000, provider, model, i=10, o=20, cr=30, cw=40,
                    cost=1.0, cost_input=0.1, cost_cache_read=0.2,
                    cost_cache_write=0.3, cost_no_cache=2.0,
                    agent_type="subagent")
        first_ts.append(bucket - (100 if label == "24h" else 10))

    # Ordinary hourly rollup inside every window.
    add_rollup(db, base - 2 * HOUR, "inside", "mB", requests=3, i=100, o=100,
               cr=100, cw=100, cost=2.0, pc=1.0, nc=3.0)
    # Dirty bucket: rollup must be ignored; messages are counted instead.
    dirty_bucket = base - 5 * HOUR
    add_rollup(db, dirty_bucket, "dirty", "mC", requests=99, i=9999, o=0,
               cr=0, cw=0, cost=999.0, first_ts=dirty_bucket)
    db.execute("INSERT INTO rollup_dirty VALUES (?)", (dirty_bucket,))
    add_message(db, dirty_bucket + 1000, "dirty", "mC", i=10, o=20, cr=30,
                cw=40, cost=0.5, agent_type="subagent")
    add_message(db, dirty_bucket + 2000, "xai-oauth", "mX", i=50, o=0, cr=0,
                cw=0, total=50, cost=0.0, unpriced=0, agent_type="main")

    snap = run_query(db, now)

    assert snap["first"] == min(first_ts)

    r24 = period_rows(snap, "24h")
    r7 = period_rows(snap, "7d")
    r30 = period_rows(snap, "30d")
    rall = period_rows(snap, "all")

    # Partial hour on the 24h boundary: rollup ignored, message after cut counted.
    assert r24[("boundary-24h", "model-24h")] == {
        "requests": 1, "input": 10, "output": 20, "cache_read": 30,
        "cache_write": 40, "cost": 1.0, "unpriced": 0,
        "pc": 0.6, "nc": 2.0, "tokens": 100,
    }
    # The same bucket is fully inside 7d: rollup counted, message not double-counted.
    assert r7[("boundary-24h", "model-24h")]["requests"] == 50
    assert r7[("boundary-24h", "model-24h")]["tokens"] == 4000
    assert r7[("boundary-24h", "model-24h")]["cost"] == 5.0

    # Partial hour on the 7d boundary.
    assert r7[("boundary-7d", "model-7d")]["requests"] == 1
    assert r7[("boundary-7d", "model-7d")]["tokens"] == 100
    assert r30[("boundary-7d", "model-7d")]["requests"] == 50

    # Partial hour on the 30d boundary; for 'all' the full rollup is used.
    assert r30[("boundary-30d", "model-30d")]["requests"] == 1
    assert r30[("boundary-30d", "model-30d")]["tokens"] == 100
    assert rall[("boundary-30d", "model-30d")]["requests"] == 50
    assert rall[("boundary-30d", "model-30d")]["tokens"] == 4000
    assert r7.get(("boundary-30d", "model-30d")) is None

    # Dirty bucket: the rollup row (9999 tokens, 99 requests) is ignored.
    assert ("dirty", "mC") in r24
    dirty24 = r24[("dirty", "mC")]
    assert dirty24["requests"] == 1
    assert dirty24["tokens"] == 100
    assert dirty24["cost"] == 0.5
    assert r24[("inside", "mB")]["tokens"] == 400
    assert r24[("inside", "mB")]["requests"] == 3

    # Unpriced row from messages with provider xai-oauth and cost_total 0.
    unpriced24 = r24[("xai-oauth", "mX")]
    assert unpriced24["requests"] == 1
    assert unpriced24["tokens"] == 50
    assert unpriced24["cost"] == 0.0
    assert unpriced24["unpriced"] == 1

    # The rollup for the dirty bucket never contributes to any period.
    for rows in (r24, r7, r30, rall):
        assert rows[("dirty", "mC")]["tokens"] == 100

    # Hours series excludes the partial 24h boundary rollup but includes dirty
    # messages and ordinary rollups in the last 24 hours.
    hours = {bucket: tokens for bucket, tokens in snap["hours"]}
    assert hours.get(base - 5 * HOUR) == 150
    assert hours.get(base - 2 * HOUR) == 400
    assert (base - 24 * HOUR) not in hours


def test_all_includes_full_30d_boundary_rollup():
    db = new_db()
    base = 1_700_000_000_000 // HOUR * HOUR
    now = base + 1_800_000
    cut30 = now - 2592000000
    bucket = cut30 // HOUR * HOUR
    add_rollup(db, bucket, "b30", "m", requests=50, i=1000, o=1000, cr=1000,
               cw=1000, cost=5.0, first_ts=bucket)
    add_message(db, cut30 + 60000, "b30", "m", i=10, o=20, cr=30, cw=40, cost=1.0)

    snap = run_query(db, now)
    r30 = period_rows(snap, "30d")
    rall = period_rows(snap, "all")
    assert r30[("b30", "m")]["requests"] == 1
    assert r30[("b30", "m")]["tokens"] == 100
    assert rall[("b30", "m")]["requests"] == 50
    assert rall[("b30", "m")]["tokens"] == 4000


def test_more_than_80_models():
    db = new_db()
    base = 1_700_000_000_000 // HOUR * HOUR
    now = base + 1_800_000
    bucket = base - 10 * HOUR
    total_expected = 0
    for index in range(85):
        tokens = (index + 1) * 100
        total_expected += tokens
        add_rollup(db, bucket, "many", f"model-{index:02d}", requests=1,
                   i=tokens, o=0, cr=0, cw=0, cost=1.0, first_ts=bucket)
    snap = run_query(db, now)
    rows = period_rows(snap, "all")
    models = [key for key in rows if key[0] == "many"]
    named = [key for key in models if key[1] != ""]
    others = [key for key in models if key[1] == ""]
    assert len(named) == 80, len(named)
    assert len(others) == 1
    other = rows[("many", "")]
    assert other["tokens"] == 1500
    assert other["requests"] == 5
    assert other["cost"] == 5.0
    assert ("many", "model-84") in rows
    assert ("many", "model-04") not in rows
    assert ("many", "model-05") in rows
    assert sum(row["tokens"] for row in rows.values()) == total_expected


def test_empty_database():
    db = new_db()
    base = 1_700_000_000_000 // HOUR * HOUR
    now = base + 1_800_000
    snap = run_query(db, now)
    assert snap["first"] is None
    assert snap["rows"] == []
    assert snap["hours"] == []
    assert snap["days"] == []
    assert snap["months"] == []


def main():
    tests = [
        test_sql_text,
        test_boundaries_dirty_subagent_unpriced,
        test_all_includes_full_30d_boundary_rollup,
        test_more_than_80_models,
        test_empty_database,
    ]
    failed = 0
    for test in tests:
        try:
            test()
            print(f"ok - {test.__name__}")
        except Exception as error:  # noqa: BLE001 - test harness
            failed += 1
            print(f"not ok - {test.__name__}: {error}", file=sys.stderr)
    if failed:
        print(f"{failed} test(s) failed", file=sys.stderr)
        return 1
    print(f"{len(tests)} tests passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
