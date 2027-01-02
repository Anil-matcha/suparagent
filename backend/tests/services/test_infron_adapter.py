"""Infron with an in-process transport. No real credentials or external calls."""

import json
from types import SimpleNamespace

import httpx
import pytest

from app.core.config import settings
from app.services import engine_config, local_claude_runner
from app.services.engine_registry import UnavailableAdapter, default_adapters
from app.services.infron_adapter import InfronAdapter
from app.services.openai_chat_adapter import InvalidConfig, OpenAIChatAdapter
from app.services.thread_hub import ThreadHub
from app.services.thread_runtime import ThreadRuntime
from tests.services.test_openai_chat_adapter import Endpoint, data_of
from tests.services.thread_harness import cleanup, events_of, finished, owner, sessions  # noqa: F401

KEY = "test-inference-key"
MODEL = "vendor/chat-v1"
BASE = "https://llm.onerouter.pro/v1"
BALANCE = "https://api.onerouter.pro/v1/balance"
CHAT = {
    "id": MODEL, "category_type": "LLM", "deprecated": False, "is_display_only": False,
    "supported_endpoint_types": ["openai"], "input_modalities": ["text"], "output_modalities": ["text"],
}


@pytest.fixture
def endpoint():
    return Endpoint()


@pytest.fixture
def adapter(endpoint):
    return InfronAdapter(transport=httpx.MockTransport(endpoint))


def test_opt_in_only_on_self_hosted_servers(monkeypatch):
    monkeypatch.delenv("SUPARAGENT_PRESET_ENGINES", raising=False)
    monkeypatch.setattr(settings, "HOST_EXECUTION_DISABLED", False)
    assert "infron" not in default_adapters()
    monkeypatch.setenv("SUPARAGENT_PRESET_ENGINES", "infron")
    engines = default_adapters()
    assert isinstance(engines["infron"], InfronAdapter) and "openai_compat" in engines
    monkeypatch.setattr(settings, "HOST_EXECUTION_DISABLED", True)
    assert isinstance(default_adapters()["infron"], UnavailableAdapter)


def test_key_only_survives_edits_for_the_same_address(adapter):
    saved = adapter.validate_config({"api_key": KEY}, None)
    edited = adapter.validate_config({"model": MODEL}, saved)
    assert edited == {"base_url": BASE, "api_key": KEY, "model": MODEL}
    assert adapter.public_config(edited) == {"base_url": BASE, "has_api_key": True, "model": MODEL}
    for payload, previous in [({}, None), ({"base_url": "https://other.test"}, saved),
                              ({}, {**saved, "base_url": "https://other.test"}), ({"clear_api_key": True}, saved)]:
        with pytest.raises(InvalidConfig):
            adapter.validate_config(payload, previous)


async def test_no_requests_with_a_missing_key_or_unexpected_host(adapter, endpoint):
    for config in ({"base_url": BASE}, {"base_url": "https://other.test", "api_key": KEY}):
        adapter.config = config
        assert not (await adapter.probe()).ready
        assert (await adapter.run_turn(SimpleNamespace(engine_config=config), None, None)).error_code == "engine_not_configured"
        with pytest.raises(RuntimeError):
            await adapter.generate_text("hi", model=MODEL)
    assert not endpoint.requests


@pytest.mark.parametrize("code,body", [
    (401, {"error": KEY}), (403, {}), (302, {}), (503, {}), (200, []),
    (200, {"credit_balance": False}), (200, {"account_name": "private"}),
])
async def test_a_public_catalog_cannot_validate_a_key(adapter, endpoint, code, body):
    adapter.config = adapter.validate_config({"api_key": KEY}, None)
    endpoint.handler = lambda request: httpx.Response(code, json=body, headers={"location": "https://other.test"})
    probe = await adapter.probe()
    assert not probe.ready and probe.signed_in is (False if code in (401, 403) else None)
    assert KEY not in probe.reason and "private" not in probe.reason
    assert [str(r.url) for r in endpoint.requests] == [BALANCE]


async def test_only_text_chat_models_and_no_credentials_in_the_catalog(adapter, endpoint):
    adapter.config = adapter.validate_config({"api_key": KEY}, None)
    mixed = {**CHAT, "id": "vendor/mixed", "input_modalities": ["Image", "Text"], "output_modalities": ["Text"]}
    data = [
        CHAT, CHAT, mixed, None,
        {**mixed, "id": "google/gemini-2.5-flash-image"},
        {**mixed, "id": "google/gemini-2.5-flash-image-preview"},
        {**CHAT, "id": "bad", "input_modalities": "text"},
        {**CHAT, "id": "invalid id"}, {**CHAT, "id": "old", "deprecated": True},
        {**CHAT, "id": "image", "output_modalities": ["image"]}, {**CHAT, "id": "video", "input_modalities": []},
        {**CHAT, "id": "hidden", "is_display_only": True}, {**CHAT, "id": "embed", "category_type": "Embedding"},
        {**CHAT, "id": "other", "supported_endpoint_types": None},
    ]
    endpoint.handler = lambda r: httpx.Response(200, json={"credit_balance": 0, "account_name": "private"}
                                                if str(r.url) == BALANCE else {"data": data})
    probe = await adapter.probe()
    assert probe.ready and probe.signed_in and "private" not in repr(probe)
    assert [(m.id, m.default) for m in probe.models] == [(MODEL, False), ("vendor/mixed", False)]
    balance, catalog = endpoint.requests
    assert balance.headers["authorization"] == f"Bearer {KEY}"
    assert str(catalog.url) == BASE + "/models" and "authorization" not in catalog.headers


async def test_saved_model_survives_catalog_outage(adapter, endpoint):
    adapter.config = adapter.validate_config({"api_key": KEY, "model": MODEL}, None)
    endpoint.handler = lambda r: (httpx.Response(200, json={"credit_balance": 1.5}) if str(r.url) == BALANCE
                                  else httpx.Response(503))
    assert (await adapter.status()).ready
    assert len(endpoint.requests) == 1
    probe = await adapter.probe()
    assert probe.ready and [(m.id, m.default) for m in probe.models] == [(MODEL, True)]


async def test_an_infron_turn_keeps_the_generic_engine_separate(adapter, endpoint, sessions, owner, monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "LOCAL_TOOLS_ENABLED", False)
    monkeypatch.setattr(settings, "THREAD_HEARTBEAT_SECONDS", 0.2)
    monkeypatch.setattr(local_claude_runner, "workspace_dir", lambda: tmp_path)
    runtime = ThreadRuntime(
        hub=ThreadHub(), adapters={"infron": adapter, "openai_compat": OpenAIChatAdapter(httpx.MockTransport(endpoint))},
        status_ttl=0, _session_factory=sessions, owner_id=owner,
    )
    async with sessions() as db:
        await engine_config.save(db, owner, "infron", adapter.validate_config({"api_key": KEY, "model": MODEL}, None))
        await engine_config.save(db, owner, "openai_compat", {"base_url": "http://llm.test/v1", "model": "local"})
    stream = endpoint.handler

    def respond(request):
        if str(request.url) == BALANCE:
            return httpx.Response(200, json={"credit_balance": 5})
        if request.method == "GET":
            return httpx.Response(200, json={"data": [CHAT]})
        return stream(request)

    endpoint.handler = respond
    try:
        for provider in ("infron", "openai_compat"):
            thread = await runtime.create_thread(provider=provider)
            await runtime.send_turn(thread.id, "hi")
            await finished(sessions, thread.id)
            events = await events_of(sessions, thread.id)
            assert data_of(events, "assistant.message") == [{"text": "Hello"}]
            assert KEY not in repr(events)
        chat, local = [r for r in endpoint.requests if r.method == "POST"]
        assert str(chat.url) == BASE + "/chat/completions" and json.loads(chat.content)["model"] == MODEL
        assert chat.headers["authorization"] == f"Bearer {KEY}" and "x-title" not in chat.headers
        assert str(local.url) == "http://llm.test/v1/chat/completions" and "authorization" not in local.headers
    finally:
        await runtime.shutdown()
        async with sessions() as db:
            await engine_config.remove(db, owner, "infron")
            await engine_config.remove(db, owner, "openai_compat")


async def test_background_requests_use_the_selected_model_and_fixed_url(adapter, endpoint):
    config = adapter.validate_config({"api_key": KEY}, None)
    endpoint.handler = lambda r: httpx.Response(200, json={"choices": [{"message": {"content": "summary"}}]})
    assert await adapter.generate_text("hi", config=config, model=MODEL) == "summary"
    request, = endpoint.requests
    assert str(request.url) == BASE + "/chat/completions"
    assert request.headers["authorization"] == f"Bearer {KEY}"
    assert json.loads(request.content)["stream"] is False
