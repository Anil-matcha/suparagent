"""An unattended turn (the headless ticket sort) never parks on an approval card: the tools of a sort are decided by the
policy, and any other tool is denied at once and remembered (through a real runtime and a child process playing the CLI)."""
from app.services import decision_log
from tests.services.thread_harness import (  # noqa: F401
    ReadyClaude, cleanup, cli, events_of, finished, new_thread, owner, pending_approval, reload, rt, sessions, tools_on, types_of)

BASH = {"type": "tool", "tool_name": "Bash", "tool_input": {"command": "git status -s"}}
CLASSIFY = {"type": "tool", "tool_name": "mcp__memory__support_ticket_classify", "tool_input": {"items": []}}


def events():
    items, _ = decision_log.read_page(limit=200)
    return list(reversed(items))


async def test_a_tool_that_would_need_a_card_is_denied_at_once_and_recorded_when_the_turn_is_unattended(rt, sessions, cli, tools_on, owner):
    thread = await new_thread(sessions, owner)
    cli.script(BASH)
    await rt.send_turn(thread.id, "sort", no_approval_cards=True)
    await finished(sessions, thread.id)           # it ends by itself: nothing waits for a person
    log = events()
    assert [e["event"] for e in log] == ["denied"] and log[0]["source"] == "needs_approval_unattended"
    assert rt.approval_refusals[thread.id] == ["Bash"]


async def test_the_same_tool_in_an_ordinary_turn_still_shows_a_card(rt, sessions, cli, tools_on, owner):
    thread = await new_thread(sessions, owner)
    cli.script(BASH)
    await rt.send_turn(thread.id, "status")
    approval = await pending_approval(sessions, thread.id)
    assert approval.tool == "Bash" and thread.id not in rt.approval_refusals
    assert await rt.answer_approval(approval.id, "deny")
    await finished(sessions, thread.id)


async def test_a_sort_tool_is_allowed_without_a_card_in_an_unattended_turn(rt, sessions, cli, tools_on, owner):
    thread = await new_thread(sessions, owner)
    cli.script(CLASSIFY)
    await rt.send_turn(thread.id, "sort", no_approval_cards=True)
    await finished(sessions, thread.id)
    log = events()
    assert log and all(e["event"] == "auto_allowed" for e in log) and log[0]["source"] == "support_ticket"
    assert thread.id not in rt.approval_refusals
