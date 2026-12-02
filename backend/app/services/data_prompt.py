"""Prompt guidance and per-thread prefix caching for agent Data tools."""

from collections import OrderedDict

from app.services import data_paths

DATA_INSTRUCTIONS = (
    "The Data tools run DuckDB SQL on this agent's own database; results appear on the Data tab beside the chat. "
    'Dialect: double quotes name identifiers ("Order Date"), single quotes make strings (\'2024-01-01\'); identifiers are case-insensitive. '
    "GROUP BY ALL groups by every non-aggregated column; QUALIFY filters window results; SELECT * EXCLUDE (col) and COLUMNS('re.*') pick columns; PIVOT/UNPIVOT reshape. "
    "Dates: date_trunc('month', d), time_bucket(INTERVAL '1 week', ts), strftime(d, '%Y-%m'), d::DATE, try_cast(x AS DOUBLE), today(), now(). "
    "Strings and lists are 1-based (substr, list[1]); sum() of an empty group is NULL; -2^2 is 4; x IN (0, NULL) is NULL when no match. "
    "Read files directly: read_csv('a.csv'), read_parquet('dir/*.parquet'), read_json_auto('x.ndjson'), read_xlsx('b.xlsx', sheet='S'); "
    "SUMMARIZE tbl, DESCRIBE tbl and SHOW TABLES describe what is loaded. "
    "Run data_describe before writing SQL against a table; aggregate or filter in SQL before charting; one statement per call. "
    "To present your answer, call data_show: it publishes one result in Data; in this conversation a chart is drawn inline and a table gets a compact Open in Data link. Earlier results remain in History. "
    "To discuss or edit a saved query, call data_describe with its id, or with no arguments for the latest saved result and the result/table catalog. Latest does not identify the user's selected result; use the supplied id or clarify when ambiguous. "
    "Update that result with data_show id and sql; omitted kind and chart settings stay unchanged. The user's SQL is visible below the result. Use these tools, not UI automation, to read or change SQL. Never guess fields listed as omitted in a bounded result. "
    "You can clean data with Python using your existing tools, save CSV/Parquet/JSON, then data_load and data_show; write no dashboard or chart JavaScript unless asked for an interactive page."
)

DATA_SYSTEM_PROMPT = (
    " Data tools (your own DuckDB): data_load brings files, folders, URLs, databases and Google Sheets into tables; "
    "data_describe shows a table (target), a saved result's SQL and chart (id), or the latest result plus a catalog (no arguments); "
    "data_sql runs one statement and keeps its result; data_show presents one table or chart in Data with an Open in Data link here "
    "(older results stay in History); data_export writes csv, parquet, xlsx, png or svg. To change a result's SQL, read it with "
    "data_describe and pass its id and new sql to data_show, which updates it in place, keeping its chart settings. Latest is not "
    "necessarily the user's selected result: use a given id or clarify. Use Data tools, not UI automation; after cleaning data in "
    "Python, load the output and data_show it. Inspect unfamiliar tables before SQL; aggregate or filter before charting (at most 10,000 marks)."
)

DATA_TOOLS_POINTER = (
    " You have Data tools for tables, spreadsheets and charts "
    "(data_load, data_describe, data_sql, data_show, data_export); use them when working with tabular files, SQL, or charts."
)

DATA_WORK_TERMS = (
    "data",
    "csv",
    "tsv",
    "xlsx",
    "xls",
    "parquet",
    "ndjson",
    "json",
    "spreadsheet",
    "sheet",
    "excel",
    "sql",
    "duckdb",
    "sqlite",
    "database",
    "table",
    "query",
    "chart",
    "graph",
    "plot",
    "histogram",
    "heatmap",
    "scatter",
    "pivot",
    "analy",
    "dashboard",
)


def mentions_data_work(text: str | None) -> bool:
    if not text:
        return False
    lower = text.lower()
    return any(term in lower for term in DATA_WORK_TERMS)


class _ThreadPromptChoices:
    """Locks each thread's prompt size choice on its first turn to keep cached prefixes stable."""

    def __init__(self, max_threads: int = 5_000) -> None:
        self._chosen: OrderedDict[int, bool] = OrderedDict()
        self._max = max_threads

    def get(self, thread_id: int) -> bool | None:
        val = self._chosen.get(thread_id)
        if val is not None:
            self._chosen.move_to_end(thread_id)
        return val

    def set(self, thread_id: int, guide: bool) -> None:
        self._chosen[thread_id] = guide
        self._chosen.move_to_end(thread_id)
        if len(self._chosen) > self._max:
            self._chosen.popitem(last=False)


_thread_choices = _ThreadPromptChoices()


def data_prompt_note(agent_id: int, thread_id: int, user_text: str | None) -> str:
    """Return full guide if agent has data or prompt mentions data work; short pointer otherwise."""
    tid = int(thread_id)
    guide = _thread_choices.get(tid)
    if guide is None:
        guide = data_paths.has_agent_data(int(agent_id)) or mentions_data_work(user_text)
        _thread_choices.set(tid, guide)
    return DATA_SYSTEM_PROMPT.strip() if guide else DATA_TOOLS_POINTER.strip()
