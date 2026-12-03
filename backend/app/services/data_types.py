"""Shared constants, limits, and structured error types for the Data workspace."""

from dataclasses import dataclass
from typing import Any, Literal

DATA_TOOL_NAMES = (
    "data_load",
    "data_describe",
    "data_sql",
    "data_show",
    "data_export",
)

DATA_LIMITS = {
    "sqlRowsDefault": 50,
    "sqlRowsMax": 500,
    "sqlBytesMax": 32 * 1024,
    "describeBytesMax": 16 * 1024,
    "describeColumnsMax": 50,
    "sampleValues": 3,
    "sampleChars": 40,
    "pageSize": 1024,
    "chartMaxMarks": 10_000,
    "showTableRowsMax": 1_000_000,
    "sqlTimeoutMs": 60_000,
    "sqlMaterialiseRowsMax": 1_000_000,
    "sqlResultsKept": 20,
    "sheetCardsMax": 200,
}

DATA_RESULTS_SCHEMA = "data_results"
DATA_DB_FILE = "data.duckdb"
DATA_TMP_DIR = "data-tmp"
SHEET_FILE = "sheet.json"

DataErrorCode = Literal[
    "invalid_input",
    "source_not_found",
    "source_unsupported",
    "sql_error",
    "write_refused",
    "table_not_found",
    "spec_invalid",
    "card_not_found",
    "output_too_large",
    "timeout",
    "cancelled",
    "engine_unavailable",
]


@dataclass
class DataFailure(Exception):
    """Structured failure raised across Data engine, tools, and HTTP routes."""

    code: DataErrorCode
    message: str
    sql: str | None = None
    line: int | None = None
    hint: str | None = None
    retryable: bool | None = None
    candidates: list[str] | None = None

    def __str__(self) -> str:
        return self.message

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {"code": self.code, "message": self.message}
        if self.sql is not None:
            out["sql"] = self.sql
        if self.line is not None:
            out["line"] = self.line
        if self.hint is not None:
            out["hint"] = self.hint
        if self.retryable is not None:
            out["retryable"] = self.retryable
        if self.candidates is not None:
            out["candidates"] = self.candidates
        return out


def error_status(code: str) -> int:
    if code == "invalid_input":
        return 400
    if code in ("card_not_found", "table_not_found", "source_not_found"):
        return 404
    if code in ("write_refused", "cancelled"):
        return 409
    if code in ("engine_unavailable", "timeout"):
        return 503
    return 422
