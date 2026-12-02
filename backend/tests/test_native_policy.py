"""Tests for native desktop tool policy, durable input sanitization, and app-launch summaries."""

import pytest

from app.computers import native, policy


@pytest.mark.parametrize(
    "tool",
    [
        "mcp__computer__native_get_desktop_state",
        "mcp__computer__native_get_window_state",
        "mcp__computer__native_get_accessibility_tree",
        "mcp__computer__native_list_apps",
        "mcp__computer__native_list_windows",
    ],
)
def test_native_reads_are_allowed_without_card(tool: str) -> None:
    assert policy.automatic(tool, "ask") == ("allowed", "native_screen_read")
    assert policy.automatic(tool, "plan") == ("allowed", "native_screen_read")


@pytest.mark.parametrize(
    "tool",
    [
        "mcp__computer__native_launch_app",
        "mcp__computer__native_bring_to_front",
        "mcp__computer__native_click",
        "mcp__computer__native_double_click",
        "mcp__computer__native_right_click",
        "mcp__computer__native_drag",
        "mcp__computer__native_type_text",
        "mcp__computer__native_press_key",
        "mcp__computer__native_hotkey",
        "mcp__computer__native_scroll",
    ],
)
def test_native_inputs_and_launch_app_always_gate_on_approval(tool: str) -> None:
    assert policy.automatic(tool, "plan") == ("denied", "plan_mode")
    for mode in ("ask", "accept_edits", "approve_for_me", "full_access", None):
        assert policy.automatic(tool, mode, screen_granted=True) is None


def test_durable_input_redacts_secrets_and_preserves_launch_app_target() -> None:
    sanitized = native.durable_input(
        "mcp__computer__native_launch_app",
        {"name": "Notepad", "urls": ["https://example.com"], "extra": "secret"},
    )
    assert sanitized == {
        "name": "Notepad",
        "urls": ["https://example.com"],
        "extra": "[redacted]",
    }

    typed = native.durable_input(
        "mcp__computer__native_type_text",
        {"pid": 42, "window_id": 9, "text": "hunter2", "element_token": "tok-1"},
    )
    assert typed == {
        "pid": 42,
        "window_id": 9,
        "text": "[redacted]",
        "element_token": "[redacted]",
    }


def test_summarize_native_action_uses_platform_neutral_wording() -> None:
    assert (
        native.summarize_native_action("mcp__computer__native_launch_app", {"name": "Calculator"})
        == "launch app Calculator on this computer"
    )
    assert (
        native.summarize_native_action("mcp__computer__native_click", {"x": 10, "y": 20})
        == "click on this computer"
    )
