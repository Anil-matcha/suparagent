"""Phone access: the desktop app's optional network listener. It runs for real here (on loopback), so
these tests try the doors the way another machine would."""

import socket

import httpx
import pytest
import pytest_asyncio
from fastapi.testclient import TestClient

from app.auth import store
from app.core.config import settings
from app.db.session import AsyncSessionLocal
from app.desktop import account, launch_auth, phone_access, profile
from app.main import app
from tests.desktop.test_launch_auth import HEADERS, KEY, ROUTES, TOKEN


class SignedIn:
    async def require_account(self):
        return {"email": "owner@example.com", "tenantId": "t"}


@pytest.fixture
def desktop(monkeypatch, tmp_path):
    monkeypatch.setattr(
        profile, "_current",
        profile.DesktopProfile(data_dir=tmp_path, origin="http://127.0.0.1:1", encryption_key=KEY),
    )
    monkeypatch.setattr(launch_auth, "_token", TOKEN.encode())
    monkeypatch.setattr(account, "get_manager", SignedIn)
    monkeypatch.setattr(settings, "LOCAL_EXECUTION_ENABLED", True)  # as the desktop profile does


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


@pytest_asyncio.fixture
async def listener(desktop, tmp_path):
    access = phone_access.PhoneAccess(app, tmp_path, port=free_port(), address=lambda: "127.0.0.1")
    await access.start()
    await access.set_enabled(True)
    yield access
    await access.stop()


async def paired(url: str, scope: str) -> dict[str, str]:
    async with AsyncSessionLocal() as db:
        code, _ = await store.create_pairing_code(db, label="Phone", scope=scope)
    async with httpx.AsyncClient(base_url=url) as client:
        response = await client.post("/api/v1/auth/pair", json={"code": code, "label": "Phone"})
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['token']}"}


@pytest.mark.asyncio
async def test_off_until_turned_on_and_remembered(desktop, tmp_path):
    port = free_port()
    access = phone_access.PhoneAccess(app, tmp_path, port=port, address=lambda: "127.0.0.1")
    await access.start()
    assert access.state() == {"enabled": False, "url": None, "error": None}
    await access.set_enabled(True)
    await access.stop()

    again = phone_access.PhoneAccess(app, tmp_path, port=port, address=lambda: "127.0.0.1")
    await again.start()
    assert again.state()["url"] == f"http://127.0.0.1:{port}"
    await again.set_enabled(False)
    assert again.state()["url"] is None
    async with httpx.AsyncClient() as client:
        with pytest.raises(httpx.ConnectError):
            await client.get(f"http://127.0.0.1:{port}/api/v1/auth/status")
    await again.stop()


@pytest.mark.asyncio
async def test_no_private_network_is_reported_not_served(desktop, tmp_path):
    access = phone_access.PhoneAccess(app, tmp_path, port=free_port(), address=lambda: None)
    await access.start()
    await access.set_enabled(True)
    assert access.state() == {"enabled": True, "url": None, "error": "no_network"}
    await access.stop()


@pytest.mark.asyncio
async def test_a_paired_phone_reaches_chat_and_only_what_its_scope_covers(listener):
    headers = await paired(listener.url, "chat")
    async with httpx.AsyncClient(base_url=listener.url, headers=headers) as client:
        assert (await client.get("/api/v1/auth/status")).json()["desktop"] is True
        session = (await client.get("/api/v1/auth/session")).json()
        assert session["kind"] == "device" and "admin" not in session["scopes"]
        assert (await client.get("/api/v1/threads")).status_code == 200
        assert (await client.post("/api/v1/agents", json={})).status_code == 403  # needs manage
        assert (await client.get("/api/v1/auth/devices")).status_code == 404  # admin: not served at all
        assert (await client.post("/api/v1/auth/pairing-codes", json={})).status_code == 404
        assert (await client.get("/api/v1/phone-access")).status_code == 404
        assert (await client.post("/api/v1/auth/logout")).status_code == 204
        assert (await client.get("/api/v1/threads")).status_code == 401


@pytest.mark.asyncio
async def test_without_a_device_token_only_pairing_answers(listener):
    async with httpx.AsyncClient(base_url=listener.url) as client:
        for headers in ({}, HEADERS, {"Authorization": "Bearer nonsense"}, {"Cookie": "od_session=x"}):
            for method, path in ROUTES:
                if phone_access.is_public(method, path):
                    continue
                response = await client.request(method, path, headers=headers)
                assert response.status_code in (401, 404), (method, path, headers, response.status_code)


@pytest.mark.asyncio
async def test_a_full_access_session_is_useless_over_the_network(listener):
    headers = await paired(listener.url, "admin")
    async with httpx.AsyncClient(base_url=listener.url, headers=headers) as client:
        assert (await client.get("/api/v1/threads")).status_code == 403


@pytest.mark.asyncio
async def test_another_name_or_another_page_is_refused(listener):
    headers = await paired(listener.url, "chat")
    async with httpx.AsyncClient(base_url=listener.url, headers=headers) as client:
        rebound = await client.get("/api/v1/threads", headers={"Host": "attacker.example"})
        assert rebound.status_code == 421
        foreign = await client.get("/api/v1/threads", headers={"Origin": "https://attacker.example"})
        assert foreign.status_code == 403


def test_only_the_app_window_can_switch_it(desktop, monkeypatch, tmp_path):
    access = phone_access.PhoneAccess(app, tmp_path, port=free_port(), address=lambda: None)
    monkeypatch.setattr(app.state, "phone_access", access, raising=False)
    client = TestClient(app)
    assert client.get("/api/v1/phone-access").status_code == 401
    on = client.put("/api/v1/phone-access", json={"enabled": True}, headers=HEADERS)
    assert on.json() == {"enabled": True, "url": None, "error": "no_network"}
