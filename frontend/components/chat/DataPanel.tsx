"use client";

import { AlertCircle, Database, Download, History, Loader2, Maximize2, Minimize2, Play, Table, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { api, ApiError, type AgentDataSummary, type SqlRunResult, type TableSummary } from "@/lib/api";
import { cn } from "@/lib/cn";

function quoteTable(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function sanitizeTableName(fileName: string): string {
  const stem = fileName.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9_]/g, "_").replace(/^_+/, "");
  const named = /^[A-Za-z_]/.test(stem) ? stem : `t_${stem || "data"}`;
  return named.slice(0, 64);
}

export function DataPanel({
  agentId,
  agentName,
}: {
  agentId: number;
  agentName: string;
}) {
  const [summary, setSummary] = useState<AgentDataSummary | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sql, setSql] = useState("");
  const [result, setResult] = useState<SqlRunResult | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [importing, setImporting] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadSummary = useCallback(async () => {
    try {
      const data = await api.getAgentData(agentId);
      setSummary(data);
      setLoadError(null);
      if (data.tables.length > 0) {
        setSql((prev) => (prev.trim() ? prev : `SELECT * FROM ${quoteTable(data.tables[0].name)} LIMIT 50;`));
      }
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : "Could not load agent data schema.");
    }
  }, [agentId]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const data = await api.getAgentData(agentId);
        if (!active) return;
        setSummary(data);
        setLoadError(null);
        if (data.tables.length > 0) {
          setSql((prev) => (prev.trim() ? prev : `SELECT * FROM ${quoteTable(data.tables[0].name)} LIMIT 50;`));
        }
      } catch (err) {
        if (active) {
          setLoadError(err instanceof ApiError ? err.message : "Could not load agent data schema.");
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [agentId]);

  const runQuery = async (queryToRun?: string) => {
    const q = (queryToRun ?? sql).trim();
    if (!q || running) return;
    setRunning(true);
    setRunError(null);
    try {
      const res = await api.runAgentDataSql(agentId, q);
      setResult(res);
      void loadSummary();
    } catch (err) {
      setRunError(err instanceof ApiError ? err.message : "Query execution failed.");
    } finally {
      setRunning(false);
    }
  };

  const handleImportCsv = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setImporting(true);
    setRunError(null);
    try {
      const text = await file.text();
      const tableName = sanitizeTableName(file.name);
      const imported = await api.importAgentCsv(agentId, tableName, text);
      const nextSql = `SELECT * FROM ${quoteTable(imported.name)} LIMIT 50;`;
      setSql(nextSql);
      await loadSummary();
      await runQuery(nextSql);
    } catch (err) {
      setRunError(err instanceof ApiError ? err.message : "Could not import CSV.");
    } finally {
      setImporting(false);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      void runQuery();
    }
  };

  const exportCsv = async () => {
    const q = sql.trim();
    if (!q || !result || result.rows.length === 0) return;
    try {
      const blob = await api.exportAgentData(agentId, q, "csv");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `agent_${agentId}_export.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setRunError(err instanceof ApiError ? err.message : "Could not export CSV.");
    }
  };

  return (
    <div
      ref={containerRef}
      className={cn(
        "flex min-h-0 flex-1 flex-col overflow-hidden bg-surface text-ink",
        fullscreen && "fixed inset-0 z-50 bg-surface p-4 shadow-2xl",
      )}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={(event) => void handleImportCsv(event)}
      />

      {/* Top results bar */}
      <div className="flex shrink-0 items-center justify-between border-b border-line px-3 py-2 text-xs">
        <div className="flex items-center gap-2 text-muted">
          <Database size={14} className="text-accent" />
          <span className="font-medium text-ink">Data workspace</span>
          {result && (
            <span className="rounded-full bg-inset px-2 py-0.5 text-[11px]">
              {result.row_count} row{result.row_count === 1 ? "" : "s"} ({result.execution_ms} ms)
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={importing}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] font-medium hover:bg-hover disabled:opacity-50"
            title="Import a CSV file as a SQLite table"
          >
            {importing ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />}
            <span>Import CSV</span>
          </button>
          {result && result.rows.length > 0 && (
            <button
              type="button"
              onClick={() => void exportCsv()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] font-medium hover:bg-hover"
              title="Download results as CSV"
            >
              <Download size={12} />
              <span>Export CSV</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setFullscreen((v) => !v)}
            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-hover hover:text-ink"
            title={fullscreen ? "Exit fullscreen" : "Fullscreen"}
          >
            {fullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
        </div>
      </div>

      {loadError && (
        <div className="mx-3 mt-2 rounded-md border border-danger/30 bg-danger/10 px-3 py-1.5 text-xs text-danger">
          {loadError}
        </div>
      )}

      {/* Results grid / states */}
      <div className="relative min-h-0 flex-1 overflow-auto p-3">
        {running ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-muted">
            <Loader2 size={18} className="animate-spin text-accent" />
            <p className="text-xs">Running query against {agentName} database…</p>
          </div>
        ) : runError ? (
          <div className="rounded-card border border-danger/40 bg-danger/10 p-3 text-xs text-danger">
            <div className="flex items-center gap-2 font-medium">
              <AlertCircle size={14} />
              <span>Query Error</span>
            </div>
            <p className="mt-1 font-mono text-[11px]">{runError}</p>
          </div>
        ) : result && result.columns.length > 0 ? (
          <div className="min-w-full overflow-x-auto rounded-md border border-line">
            <table className="w-full border-collapse text-left font-mono text-xs">
              <thead>
                <tr className="border-b border-line bg-inset text-[11px] font-medium text-muted">
                  {result.columns.map((col) => (
                    <th key={col.name} className="px-3 py-2 font-semibold">
                      <span>{col.name}</span>
                      <span className="ml-1 text-[9px] font-normal opacity-70">({col.type})</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {result.rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-hover/50">
                    {result.columns.map((col) => (
                      <td key={col.name} className="whitespace-nowrap px-3 py-1.5 text-ink">
                        {row[col.name] !== null && row[col.name] !== undefined
                          ? String(row[col.name])
                          : <span className="text-muted/60">NULL</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : result ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 text-center text-muted">
            <Database size={22} className="opacity-50" />
            <p className="text-xs font-medium text-ink">Statement executed ({result.execution_ms} ms)</p>
            <p className="text-[11px]">Rows affected: {result.row_count}</p>
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-muted">
            <Database size={24} className="opacity-40" />
            <p className="text-xs font-medium text-ink">
              {summary && summary.tables.length > 0 ? "Select a table or run a query" : "No tables yet"}
            </p>
            <p className="max-w-xs text-[11px]">
              {summary && summary.tables.length > 0
                ? `Run a SQL query below or click a table badge to inspect ${agentName}'s data.`
                : `Import a CSV file or execute CREATE TABLE SQL below to store structured data for ${agentName}.`}
            </p>
          </div>
        )}
      </div>

      {/* Available tables bar */}
      {summary && summary.tables.length > 0 && (
        <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-t border-line bg-inset/50 px-3 py-1.5 text-xs">
          <span className="text-[11px] font-medium text-muted">Tables:</span>
          {summary.tables.map((t: TableSummary) => (
            <button
              key={t.name}
              type="button"
              onClick={() => {
                const newSql = `SELECT * FROM ${quoteTable(t.name)} LIMIT 50;`;
                setSql(newSql);
                void runQuery(newSql);
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-line bg-surface px-2 py-0.5 text-[11px] text-ink hover:border-accent hover:text-accent"
              title={`${t.columns.length} columns, ${t.row_count} rows. Click to query.`}
            >
              <Table size={11} />
              <span>{t.name}</span>
              <span className="text-[9px] text-muted">({t.row_count})</span>
            </button>
          ))}
        </div>
      )}

      {/* SQL query input area */}
      <div className="border-t border-line bg-surface p-3">
        <div className="relative">
          <textarea
            value={sql}
            onChange={(e) => setSql(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={3}
            placeholder="Write SQL query (Ctrl+Enter to run)…"
            className="w-full resize-none rounded-md border border-line bg-raised p-2 font-mono text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
          />
          <button
            type="button"
            disabled={running || !sql.trim()}
            onClick={() => void runQuery()}
            className="absolute right-3 bottom-3 inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-white shadow-xs hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {running ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} fill="currentColor" />}
            <span>Run</span>
          </button>
        </div>
        <div className="mt-1 flex items-center justify-between text-[11px] text-muted">
          <span>Press Ctrl+Enter to run query</span>
          {summary && summary.recent_queries.length > 0 && (
            <details className="relative">
              <summary className="flex cursor-pointer items-center gap-1 hover:text-ink">
                <History size={11} />
                <span>History ({summary.recent_queries.length})</span>
              </summary>
              <div className="absolute right-0 bottom-full z-20 mb-1 max-h-48 w-64 overflow-y-auto rounded-md border border-line bg-surface p-1 shadow-lg">
                {summary.recent_queries.map((q, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={(e) => {
                      setSql(q);
                      e.currentTarget.closest("details")?.removeAttribute("open");
                    }}
                    className="block w-full truncate rounded px-2 py-1 text-left font-mono text-[11px] hover:bg-hover"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </details>
          )}
        </div>
      </div>
    </div>
  );
}
