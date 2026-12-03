"""Tests for the agent workspace data router (DuckDB-backed)."""

from types import SimpleNamespace

from fastapi import FastAPI
import httpx
import pytest

from app.services import agent_store
from app.routers.data import get_runtime, router
from app.services.data_engine import data_engine
from app.services.local_access_policy import require_local_access

OWNER = "owner-data-api-test"


class _Session:
    def __init__(self, db):
        self.db = db

    async def __aenter__(self):
        return self.db

    async def __aexit__(self, *args):
        return False


@pytest.fixture
async def data_client(db_session, tmp_path, monkeypatch):
    """A client for the data router with a real agent and an isolated workspace folder."""
    ws_root = tmp_path / "workspace"
    ws_root.mkdir()
    legacy_root = tmp_path / "legacy"
    legacy_root.mkdir()
    monkeypatch.setattr("app.services.local_claude_runner.workspace_dir", lambda: ws_root)
    monkeypatch.setattr("app.services.data_paths.legacy_agent_dir", lambda agent_id: legacy_root / "agents" / str(int(agent_id)))
    agent = await agent_store.create_agent(db_session, owner_id=OWNER, name="Analyst")
    app = FastAPI()
    app.include_router(router, prefix="/api/v1")
    app.dependency_overrides[require_local_access] = lambda: None
    app.dependency_overrides[get_runtime] = lambda: SimpleNamespace(owner_id=OWNER, session=lambda: _Session(db_session))
    transport = httpx.ASGITransport(app=app)
    try:
        async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
            yield client, agent
    finally:
        await data_engine.delete_agent(agent.id)


@pytest.mark.asyncio
async def test_agent_data_starts_empty_and_imports_real_csv(data_client):
    client, agent = data_client
    res = await client.get(f"/api/v1/agents/{agent.id}/data")
    assert res.status_code == 200
    data = res.json()
    assert data["agent_id"] == agent.id
    assert data["tables"] == []

    imp = await client.post(
        f"/api/v1/agents/{agent.id}/data/import",
        json={"table_name": "sales", "csv_content": "item,qty,price\napple,3,1.5\npear,5,2.0\n"},
    )
    assert imp.status_code == 200, imp.text
    imported = imp.json()
    assert imported["agent_id"] == agent.id
    assert [t["name"] for t in imported["tables"]] == ["sales"]
    assert imported["tables"][0]["rowCount"] == 2
    assert [c["name"] for c in imported["tables"][0]["columns"]] == ["item", "qty", "price"]

    listed = (await client.get(f"/api/v1/agents/{agent.id}/data")).json()
    assert [t["name"] for t in listed["tables"]] == ["sales"]

    # Another owner's agent id is not reachable.
    missing = await client.get(f"/api/v1/agents/{agent.id + 9999}/data")
    assert missing.status_code == 404


@pytest.mark.asyncio
async def test_run_agent_data_sql_and_export(data_client):
    client, agent = data_client
    base = f"/api/v1/agents/{agent.id}/data"
    await client.post(f"{base}/import", json={"table_name": "items", "csv_content": "name,value\nalpha,10\nbeta,20\n"})

    sql = "SELECT name, value FROM items ORDER BY value"
    res = await client.post(f"{base}/run", json={"sql": sql, "title": "Items"})
    assert res.status_code == 200, res.text
    body = res.json()
    card = body["card"]
    assert card["status"] == "ready" and card["title"] == "Items"
    assert card["sql"] == sql
    assert body["result"]["rowCount"] == 2
    assert [c["id"] for c in body["sheet"]["cards"]] == [card["id"]]

    # A saved card exports as a real CSV file.
    exp = await client.post(f"{base}/export?download=true", json={"cardId": card["id"], "format": "csv"})
    assert exp.status_code == 200, exp.text
    assert "text/csv" in exp.headers["content-type"]
    assert "name,value" in exp.text and "alpha,10" in exp.text and "beta,20" in exp.text

    # Bad SQL is a 422 (data_types.error_status) with the structured error code, and leaves no stuck card.
    bad = await client.post(f"{base}/run", json={"sql": "SELECT FROM WHERE"})
    assert bad.status_code == 422
    assert bad.json()["detail"]["error_code"] == "sql_error"

    # A table the agent does not have is refused with its name in the message (the same check that stops file reads).
    unknown = await client.post(f"{base}/run", json={"sql": "SELECT * FROM non_existent_table_xyz"})
    assert unknown.status_code == 409
    assert "non_existent_table_xyz" in unknown.json()["detail"]["message"]
    statuses = {c["status"] for c in (await client.get(base)).json()["sheet"]["cards"]}
    assert "running" not in statuses

    # A statement that reads a file is refused, not run.
    refused = await client.post(f"{base}/run", json={"sql": "SELECT * FROM read_csv('/etc/hosts')"})
    assert refused.status_code == 409
    assert refused.json()["detail"]["error_code"] == "write_refused"


@pytest.mark.asyncio
@pytest.mark.parametrize("flag", ["HOST_EXECUTION_DISABLED", "HOSTED_SANDBOX"])
async def test_data_workspace_is_refused_on_a_hosted_server(monkeypatch, flag):
    from app.core.config import settings

    monkeypatch.setattr(settings, flag, True)
    app = FastAPI()
    app.include_router(router, prefix="/api/v1")
    app.dependency_overrides[require_local_access] = lambda: None
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
        res = await client.get("/api/v1/agents/1/data")
    assert res.status_code == 403
    assert res.json()["detail"]["error_code"] == "hosted_no_data"
