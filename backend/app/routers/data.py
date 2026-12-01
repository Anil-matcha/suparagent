"""Agent workspace data router: queries, tables, CSV imports, and exports over an agent's SQLite database."""

import csv
import io
import json
import re
import sqlite3
import time
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field

from app.desktop import profile
from app.services.local_access_policy import require_local_access

router = APIRouter(prefix="/agents", tags=["Agent data"], dependencies=[Depends(require_local_access)])

_VALID_TABLE_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
_MAX_RECENT_QUERIES = 15


class SqlRunPayload(BaseModel):
    sql: str = Field(min_length=1, max_length=100_000)


class CsvImportPayload(BaseModel):
    table_name: str = Field(min_length=1, max_length=64)
    csv_content: str = Field(min_length=1, max_length=10_000_000)


class SqlColumn(BaseModel):
    name: str
    type: str


class TableSummary(BaseModel):
    name: str
    columns: list[SqlColumn]
    row_count: int


class AgentDataSummary(BaseModel):
    agent_id: int
    tables: list[TableSummary]
    recent_queries: list[str]


def _agent_folder(agent_id: int) -> Path:
    prof = profile.current()
    base_dir = prof.data_dir if prof and prof.data_dir else Path("data")
    folder = base_dir / "agents" / str(agent_id)
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def _agent_data_db_path(agent_id: int) -> Path:
    return _agent_folder(agent_id) / "data.db"


def _recent_queries_path(agent_id: int) -> Path:
    return _agent_folder(agent_id) / "recent_queries.json"


def _load_recent_queries(agent_id: int) -> list[str]:
    path = _recent_queries_path(agent_id)
    if not path.is_file():
        return []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, list):
            return [item for item in data if isinstance(item, str) and item.strip()][:_MAX_RECENT_QUERIES]
    except (OSError, ValueError):
        pass
    return []


def _record_recent_query(agent_id: int, sql: str) -> None:
    cleaned = sql.strip()
    if not cleaned:
        return
    existing = _load_recent_queries(agent_id)
    updated = [cleaned, *[q for q in existing if q != cleaned]][:_MAX_RECENT_QUERIES]
    try:
        _recent_queries_path(agent_id).write_text(json.dumps(updated), encoding="utf-8")
    except OSError:
        pass


def _quote_ident(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _infer_column_types(rows: list[list[str]], col_count: int) -> list[str]:
    types: list[str] = []
    for idx in range(col_count):
        vals = [row[idx].strip() for row in rows if idx < len(row) and row[idx].strip() != ""]
        if not vals:
            types.append("TEXT")
            continue
        is_int = True
        is_float = True
        for val in vals:
            try:
                int(val)
            except ValueError:
                is_int = False
            try:
                float(val)
            except ValueError:
                is_float = False
        if is_int:
            types.append("INTEGER")
        elif is_float:
            types.append("REAL")
        else:
            types.append("TEXT")
    return types


def _coerce_value(raw: str, col_type: str):
    trimmed = raw.strip()
    if trimmed == "":
        return None
    if col_type == "INTEGER":
        return int(trimmed)
    if col_type == "REAL":
        return float(trimmed)
    return raw


def _infer_result_col_type(rows: list[dict], col_name: str) -> str:
    for row in rows:
        val = row.get(col_name)
        if val is None:
            continue
        if isinstance(val, int) and not isinstance(val, bool):
            return "INTEGER"
        if isinstance(val, float):
            return "REAL"
        if isinstance(val, bytes):
            return "BLOB"
        return "TEXT"
    return "TEXT"


@router.get("/{agent_id}/data", response_model=AgentDataSummary)
async def get_agent_data_summary(agent_id: int):
    """List available data tables, schemas, and query history for an agent."""
    db_file = _agent_data_db_path(agent_id)
    conn = sqlite3.connect(db_file)
    conn.row_factory = sqlite3.Row
    try:
        cur = conn.cursor()
        cur.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
        table_rows = cur.fetchall()
        tables: list[TableSummary] = []
        for row in table_rows:
            table_name = row["name"]
            quoted = _quote_ident(table_name)
            cur.execute(f"PRAGMA table_info({quoted})")
            cols = [SqlColumn(name=col["name"], type=col["type"] or "TEXT") for col in cur.fetchall()]
            cur.execute(f"SELECT COUNT(*) FROM {quoted}")
            count = cur.fetchone()[0]
            tables.append(TableSummary(name=table_name, columns=cols, row_count=count))
        recent = _load_recent_queries(agent_id)
        return AgentDataSummary(agent_id=agent_id, tables=tables, recent_queries=recent)
    finally:
        conn.close()


@router.post("/{agent_id}/data/import", response_model=TableSummary)
async def import_agent_csv(agent_id: int, payload: CsvImportPayload):
    """Import a CSV payload into a SQLite table inside the agent's data database."""
    raw_name = payload.table_name.strip()
    if not _VALID_TABLE_NAME.fullmatch(raw_name):
        raise HTTPException(
            status_code=400,
            detail={"error_code": "invalid_table_name", "message": "Table name must start with a letter or underscore and use only letters, numbers, and underscores."},
        )

    reader = csv.reader(io.StringIO(payload.csv_content))
    all_rows = [row for row in reader if any(cell.strip() for cell in row)]
    if not all_rows:
        raise HTTPException(status_code=400, detail={"error_code": "empty_csv", "message": "CSV file has no header row."})

    header = [col.strip() or f"col_{i + 1}" for i, col in enumerate(all_rows[0])]
    data_rows = all_rows[1:]
    col_types = _infer_column_types(data_rows, len(header))

    db_file = _agent_data_db_path(agent_id)
    conn = sqlite3.connect(db_file)
    try:
        cur = conn.cursor()
        quoted_table = _quote_ident(raw_name)
        col_defs = ", ".join(f"{_quote_ident(name)} {ctype}" for name, ctype in zip(header, col_types))
        cur.execute(f"DROP TABLE IF EXISTS {quoted_table}")
        cur.execute(f"CREATE TABLE {quoted_table} ({col_defs})")

        if data_rows:
            placeholders = ", ".join("?" for _ in header)
            converted = [
                [_coerce_value(row[i] if i < len(row) else "", col_types[i]) for i in range(len(header))]
                for row in data_rows
            ]
            cur.executemany(f"INSERT INTO {quoted_table} VALUES ({placeholders})", converted)
        conn.commit()
        return TableSummary(
            name=raw_name,
            columns=[SqlColumn(name=n, type=t) for n, t in zip(header, col_types)],
            row_count=len(data_rows),
        )
    except sqlite3.Error as exc:
        raise HTTPException(status_code=400, detail={"error_code": "sql_error", "message": str(exc)}) from None
    finally:
        conn.close()


@router.post("/{agent_id}/data/run")
async def run_agent_data_sql(agent_id: int, payload: SqlRunPayload):
    """Execute a SQL statement against the agent's SQLite data database."""
    db_file = _agent_data_db_path(agent_id)
    conn = sqlite3.connect(db_file)
    start = time.perf_counter()
    try:
        cur = conn.cursor()
        cur.execute(payload.sql)
        elapsed = time.perf_counter() - start
        _record_recent_query(agent_id, payload.sql)

        if cur.description is not None:
            col_names = [d[0] for d in cur.description]
            rows = [dict(zip(col_names, r)) for r in cur.fetchmany(500)]
            cols = [SqlColumn(name=name, type=_infer_result_col_type(rows, name)) for name in col_names]
            return {
                "status": "ready",
                "columns": cols,
                "rows": rows,
                "row_count": len(rows),
                "execution_ms": round(elapsed * 1000, 2),
            }
        conn.commit()
        return {
            "status": "ready",
            "columns": [],
            "rows": [],
            "row_count": cur.rowcount,
            "execution_ms": round(elapsed * 1000, 2),
        }
    except sqlite3.Error as exc:
        raise HTTPException(status_code=400, detail={"error_code": "sql_error", "message": str(exc)}) from None
    finally:
        conn.close()


@router.post("/{agent_id}/data/export")
async def export_agent_data(agent_id: int, payload: SqlRunPayload, format: str = Query("csv")):
    """Export query results to CSV."""
    db_file = _agent_data_db_path(agent_id)
    conn = sqlite3.connect(db_file)
    try:
        cur = conn.cursor()
        cur.execute(payload.sql)
        if cur.description is None:
            raise HTTPException(status_code=400, detail={"error_code": "no_rows", "message": "Query produced no tabular rows."})
        col_names = [d[0] for d in cur.description]
        rows = cur.fetchall()

        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow(col_names)
        writer.writerows(rows)
        csv_bytes = output.getvalue().encode("utf-8")

        return Response(
            content=csv_bytes,
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="agent_{agent_id}_export.csv"'},
        )
    except sqlite3.Error as exc:
        raise HTTPException(status_code=400, detail={"error_code": "sql_error", "message": str(exc)}) from None
    finally:
        conn.close()
