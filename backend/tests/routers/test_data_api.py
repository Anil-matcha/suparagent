"""Tests for the agent workspace data router."""

from fastapi import FastAPI
import httpx
import pytest

from app.routers.data import router
from app.services.local_access_policy import require_local_access


def app_for():
    app = FastAPI()
    app.include_router(router, prefix="/api/v1")
    app.dependency_overrides[require_local_access] = lambda: None
    return app


@pytest.mark.asyncio
async def test_agent_data_starts_empty_and_imports_real_csv(tmp_path, monkeypatch):
    from app.desktop.profile import DesktopProfile
    import app.desktop.profile as prof

    test_profile = DesktopProfile(data_dir=tmp_path, origin="http://127.0.0.1", encryption_key="k" * 32)
    monkeypatch.setattr(prof, "current", lambda: test_profile)

    transport = httpx.ASGITransport(app=app_for())
    async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
        res = await client.get("/api/v1/agents/1/data")
        assert res.status_code == 200
        data = res.json()
        assert data["agent_id"] == 1
        assert data["tables"] == []

        imp = await client.post(
            "/api/v1/agents/1/data/import",
            json={"table_name": "sales", "csv_content": "item,qty,price\napple,3,1.5\npear,5,2.0\n"},
        )
        assert imp.status_code == 200
        imported = imp.json()
        assert imported["name"] == "sales"
        assert imported["row_count"] == 2
        assert imported["columns"] == [
            {"name": "item", "type": "TEXT"},
            {"name": "qty", "type": "INTEGER"},
            {"name": "price", "type": "REAL"},
        ]


@pytest.mark.asyncio
async def test_run_agent_data_sql_and_export(tmp_path, monkeypatch):
    from app.desktop.profile import DesktopProfile
    import app.desktop.profile as prof

    test_profile = DesktopProfile(data_dir=tmp_path, origin="http://127.0.0.1", encryption_key="k" * 32)
    monkeypatch.setattr(prof, "current", lambda: test_profile)

    transport = httpx.ASGITransport(app=app_for())
    async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
        await client.post(
            "/api/v1/agents/1/data/import",
            json={"table_name": "items", "csv_content": "name,value\nalpha,10\nbeta,20\n"},
        )

        res = await client.post("/api/v1/agents/1/data/run", json={"sql": "SELECT name, value FROM items ORDER BY value;"})
        assert res.status_code == 200
        body = res.json()
        assert body["status"] == "ready"
        assert body["rows"] == [{"name": "alpha", "value": 10}, {"name": "beta", "value": 20}]

        summary = await client.get("/api/v1/agents/1/data")
        assert summary.status_code == 200
        assert "SELECT name, value FROM items ORDER BY value;" in summary.json()["recent_queries"]

        exp = await client.post("/api/v1/agents/1/data/export", json={"sql": "SELECT name, value FROM items ORDER BY value;"})
        assert exp.status_code == 200
        assert "text/csv" in exp.headers["content-type"]
        assert "name,value" in exp.text
        assert "alpha,10" in exp.text

        bad_res = await client.post("/api/v1/agents/1/data/run", json={"sql": "SELECT * FROM non_existent_table_xyz;"})
        assert bad_res.status_code == 400
        assert bad_res.json()["detail"]["error_code"] == "sql_error"
