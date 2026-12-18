"""Saving a reviewed draft as a workflow, over real routes, runtime and database. Nothing runs a workflow."""

import json

import httpx  # noqa: F401
import pytest
from fastapi import FastAPI
from sqlalchemy import delete

from app.core.config import settings
from app.db.models import Agent
from app.routers.agent_workflows import router as workflows_router
from app.routers.agents import get_runtime as agents_runtime
from app.routers.agents import router as agents_router
from app.routers.threads import get_runtime as threads_runtime
from app.routers.threads import router as threads_router
from app.services import thread_store as store
from tests.routers.test_agents_api import client_for, code_of, make, thread_from  # noqa: F401
from tests.services.thread_harness import cleanup, cli, finished, owner, rt, sessions  # noqa: F401

SECRET = "sk-" + "d" * 40


@pytest.fixture(autouse=True)
def local_enabled(monkeypatch):
    monkeypatch.setattr(settings, "LOCAL_EXECUTION_ENABLED", True)
    monkeypatch.setattr(settings, "FRONTEND_ORIGINS", "http://localhost:3000")
    monkeypatch.setattr(settings, "LOCAL_ALLOWED_HOSTS", "localhost,127.0.0.1,[::1]")


@pytest.fixture(autouse=True)
async def agent_cleanup(sessions, owner):
    yield
    async with sessions() as db:
        await db.execute(delete(Agent).where(Agent.owner_id == owner))
        await db.commit()


def app_for(rt) -> FastAPI:
    app = FastAPI()
    for router in (agents_router, workflows_router, threads_router):
        app.include_router(router, prefix="/api/v1")
    app.dependency_overrides[agents_runtime] = lambda: rt
    app.dependency_overrides[threads_runtime] = lambda: rt
    return app


@pytest.fixture
async def api(rt, cli):
    async with client_for(app_for(rt)) as client:
        yield client


def url(agent, name=""):
    return f"/api/v1/agents/{agent['id']}/workflows" + (f"/{name}" if name else "")


CALLS = (
    ("a", "Bash", {"command": "make build"}, "ok", True),
    ("b", "Write", {"file_path": "r.md", "content": "hi"}, "created", True),
    ("c", "apply_patch", {"path": "q.py", "kind": "add"}, "ok", True),
)


async def record(sessions, thread_id, *calls, finish="succeeded", prompt="build the report"):
    async with sessions() as db:
        turn = await store.start_turn(db, thread_id, prompt)
    async with sessions() as db:
        for call_id, name, value, output, ok in calls:
            await store.append_event(db, thread_id, "tool.started", {"call_id": call_id, "name": name, "summary": name, "input": value}, turn_id=turn.id)
            await store.append_event(db, thread_id, "tool.completed", {"call_id": call_id, "ok": ok, "output": output, "truncated": False}, turn_id=turn.id)
    async with sessions() as db:
        await store.finish_turn(db, turn.id, turn.owner_token, status=finish, result="Report saved.",
                                event_type=f"turn.{finish}", event_data={})
    return turn


async def setup(api, sessions, *calls, finish="succeeded", prompt="build the report"):
    agent = await make(api)
    thread = (await thread_from(api, agent)).json()
    turn = await record(sessions, thread["id"], *(calls or CALLS), finish=finish, prompt=prompt)
    return agent, thread, turn


def body(thread, turn, **kw):
    return {"thread_id": thread["id"], "turn_id": turn.id, "description": "Build the report",
            "included": [0, 1], "reviewed": True, **kw}


ROUTES = [
    ("GET", "/api/v1/agents/1/workflows", None),
    ("GET", "/api/v1/agents/1/workflows/x", None),
    ("POST", "/api/v1/agents/1/workflows/x", {"thread_id": 1, "turn_id": 1, "description": "d", "included": [0], "reviewed": True}),
    ("POST", "/api/v1/agents/1/workflows/x/undo", {"revision": "r"}),
    ("DELETE", "/api/v1/agents/1/workflows/x", None),
]


@pytest.mark.parametrize("method,path,payload", ROUTES)
async def test_every_route_refuses_anyone_but_this_machine(rt, method, path, payload):
    app = app_for(rt)
    for kwargs in (dict(client=("203.0.113.9", 50000)), dict(base_url="http://evil.example")):
        async with client_for(app, **kwargs) as remote:
            assert (await remote.request(method, path, json=payload)).status_code == 403


async def test_a_reviewed_draft_is_saved_switched_off_with_the_chosen_steps_only(api, sessions):
    agent, thread, turn = await setup(api, sessions)
    saved = await api.post(url(agent, "build-report"), json=body(thread, turn))
    assert saved.status_code == 201
    w = saved.json()
    assert w["enabled"] is False and w["source"] == f"recorded:{thread['id']}:{turn.id}" and w["revision"]
    assert [(s["name"], s["replay"]) for s in w["steps"]] == [("Bash", "exact"), ("Write", "exact")]
    assert w["quality"] == "exact"
    listing = (await api.get(url(agent))).json()
    assert [(i["name"], i["steps"], i["enabled"]) for i in listing] == [("build-report", 2, False)]
    assert (await api.get(url(agent, "build-report"))).json()["steps"] == w["steps"]


async def test_dropping_the_exact_steps_leaves_the_agent_redoing_the_rest(api, sessions):
    agent, thread, turn = await setup(api, sessions)
    # Draft indexes: 0 Bash, 1 Write, 2 apply_patch (an AI step: Codex wrote it without content).
    w = (await api.post(url(agent, "patch-only"), json=body(thread, turn, included=[2]))).json()
    assert (w["quality"], w["quality_label"]) == ("partial", "1 of 1 step handed to the agent")


async def test_the_page_cannot_add_a_step_that_was_not_recorded_or_save_nothing(api, sessions):
    agent, thread, turn = await setup(api, sessions)
    assert code_of(await api.post(url(agent, "x"), json=body(thread, turn, included=[0, 7]))) == "invalid_steps"
    assert code_of(await api.post(url(agent, "x"), json=body(thread, turn, included=[]))) == "no_steps"
    assert code_of(await api.post(url(agent, "x"), json=body(thread, turn, reviewed=False))) == "workflow_review_required"
    assert (await api.get(url(agent))).json() == []


async def test_a_name_is_not_overwritten_and_must_be_valid(api, sessions):
    agent, thread, turn = await setup(api, sessions)
    assert (await api.post(url(agent, "once"), json=body(thread, turn))).status_code == 201
    assert code_of(await api.post(url(agent, "once"), json=body(thread, turn))) == "workflow_exists"
    assert code_of(await api.post(url(agent, "Bad Name"), json=body(thread, turn))) == "invalid_workflow_name"


async def test_only_a_successful_turn_of_this_agents_own_conversation_can_be_saved(api, sessions):
    agent, thread, turn = await setup(api, sessions, finish="failed")
    assert code_of(await api.post(url(agent, "x"), json=body(thread, turn))) == "turn_not_finished"
    other = await make(api)
    assert code_of(await api.post(url(other, "x"), json=body(thread, turn))) == "workflow_source_not_found"
    assert code_of(await api.post(url(agent, "x"), json=body(thread, turn) | {"turn_id": 999999})) == "turn_not_found"


async def test_undo_removes_the_unchanged_creation_and_refuses_after_an_edit(api, sessions, tmp_path):
    agent, thread, turn = await setup(api, sessions)
    w = (await api.post(url(agent, "undo-me"), json=body(thread, turn))).json()
    assert (await api.post(url(agent, "undo-me/undo"), json={"revision": "wrong"})).status_code == 409
    assert (await api.post(url(agent, "undo-me/undo"), json={"revision": w["revision"]})).status_code == 204
    assert (await api.get(url(agent, "undo-me"))).status_code == 404
    again = (await api.post(url(agent, "edited"), json=body(thread, turn))).json()
    path = tmp_path / "agents" / str(agent["id"]) / "workflows" / "edited" / "workflow.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    data["description"] = "edited by hand"
    path.write_text(json.dumps(data), encoding="utf-8")
    assert code_of(await api.post(url(agent, "edited/undo"), json={"revision": again["revision"]})) == "workflow_undo_stale"
    assert (await api.get(url(agent, "edited"))).status_code == 200


async def test_secrets_never_reach_the_saved_file(api, sessions, tmp_path):
    agent, thread, turn = await setup(api, sessions, ("s", "Bash", {"command": f"deploy --token {SECRET}"}, f"key {SECRET}", True))
    saved = await api.post(url(agent, "secretive"), json=body(thread, turn, included=[0], description=f"uses {SECRET}"))
    assert saved.status_code == 201 and SECRET not in saved.text
    path = tmp_path / "agents" / str(agent["id"]) / "workflows" / "secretive" / "workflow.json"
    assert SECRET not in path.read_text(encoding="utf-8")


async def test_delete_and_a_missing_workflow(api, sessions):
    agent, thread, turn = await setup(api, sessions)
    await api.post(url(agent, "gone"), json=body(thread, turn))
    assert (await api.delete(url(agent, "gone"))).status_code == 204
    assert code_of(await api.get(url(agent, "gone"))) == "workflow_not_found"
    assert (await api.get("/api/v1/agents/999999/workflows")).status_code == 404


async def test_a_linked_workflows_folder_is_refused(api, sessions, tmp_path):
    agent, thread, turn = await setup(api, sessions)
    home = tmp_path / "agents" / str(agent["id"])
    target = tmp_path / "elsewhere"
    target.mkdir()
    try:
        (home / "workflows").symlink_to(target, target_is_directory=True)
    except OSError:
        pytest.skip("symlinks are not allowed here")
    assert code_of(await api.post(url(agent, "x"), json=body(thread, turn))) == "workflow_path_unsafe"
    assert list(target.iterdir()) == []


async def test_deleting_the_agent_removes_its_workflows(api, sessions, tmp_path):
    agent, thread, turn = await setup(api, sessions)
    await api.post(url(agent, "kept"), json=body(thread, turn))
    folder = tmp_path / "agents" / str(agent["id"]) / "workflows"
    assert (folder / "kept" / "workflow.json").is_file()
    assert (await api.delete(f"/api/v1/agents/{agent['id']}")).status_code in (200, 204)
    assert not folder.exists()


NOTES = (("a", "Write", {"file_path": "notes.md", "content": "weather"}, "created", True),
         ("b", "Bash", {"command": "cp notes.md backup/notes.md"}, "ok", True))


async def test_a_value_from_the_request_used_by_a_step_is_offered_and_only_applied_when_ticked(api, sessions, tmp_path):
    agent, thread, turn = await setup(api, sessions, *NOTES, prompt="Write the weather to notes.md and copy it to backup")
    offered = (await api.get(f"/api/v1/threads/{thread['id']}/workflow-draft")).json()["inputs"]
    assert [(o["id"], o["kind"], o["example"], o["steps"]) for o in offered] == [("in1", "file", "notes.md", [0, 1])]

    plain = (await api.post(url(agent, "as-recorded"), json=body(thread, turn))).json()
    assert plain["inputs"] == [] and plain["steps"][0]["input"]["file_path"] == "notes.md"

    ticked = (await api.post(url(agent, "with-input"), json=body(thread, turn, inputs=[{"id": "in1", "name": "doc"}]))).json()
    assert ticked["inputs"] == [{"name": "doc", "kind": "file", "example": "notes.md"}]
    assert ticked["steps"][0]["input"]["file_path"] == "{{doc}}"
    assert ticked["steps"][1]["input"]["command"] == "cp {{doc}} backup/{{doc}}"
    path = tmp_path / "agents" / str(agent["id"]) / "workflows" / "with-input" / "workflow.json"
    assert "notes.md" not in json.dumps(json.loads(path.read_text(encoding="utf-8"))["steps"])


async def test_an_input_that_was_not_offered_or_has_a_bad_name_is_refused_and_nothing_is_saved(api, sessions):
    agent, thread, turn = await setup(api, sessions, *NOTES, prompt="Write the weather to notes.md")
    assert code_of(await api.post(url(agent, "x"), json=body(thread, turn, inputs=[{"id": "in7", "name": "doc"}]))) == "invalid_inputs"
    for bad in ("Doc", "workspace", "a-b"):
        assert code_of(await api.post(url(agent, "x"), json=body(thread, turn, inputs=[{"id": "in1", "name": bad}]))) == "invalid_inputs"
    two = [{"id": "in1", "name": "doc"}, {"id": "in1", "name": "doc"}]
    assert code_of(await api.post(url(agent, "x"), json=body(thread, turn, inputs=two))) == "invalid_inputs"
    assert (await api.get(url(agent))).json() == []


async def test_an_input_whose_only_steps_were_unticked_is_no_longer_offered(api, sessions):
    agent, thread, turn = await setup(api, sessions, *NOTES, ("c", "Bash", {"command": "make build"}, "ok", True),
                                      prompt="Write the weather to notes.md and then build")
    # Draft steps: 0 Write notes.md, 1 cp notes.md, 2 make build. Keep only the build step.
    assert code_of(await api.post(url(agent, "x"), json=body(thread, turn, included=[2], inputs=[{"id": "in1", "name": "doc"}]))) == "invalid_inputs"
