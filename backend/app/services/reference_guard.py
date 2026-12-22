"""Reference sources in ticket turns: when the owner chose reference sources for a support agent (support_settings.py), a Tickets
chat turn may read GitHub only from those repositories. `github_list_my_repositories` stays allowed so the agent can offer
choices. This only narrows what a turn may do: it is checked before the approval card (thread_runtime.py) and again before the
call runs (composio_bridge.py), and a read of a listed repository still follows the normal approval rules."""
import re

from app import composio_generic, composio_tools
from app.services import support_settings

PREFIX = "mcp__composio__"
ALWAYS_OK = ("github_list_my_repositories", "github_get_authenticated_user")
_REPO_TERM = re.compile(r"(?<![\w-])repo:([A-Za-z0-9._-]+/[A-Za-z0-9._-]+)", re.IGNORECASE)
_WIDE_TERM = re.compile(r"(?<![\w-])(?:org|user|owner|team|enterprise):", re.IGNORECASE)
MESSAGE = ("This repository is not one of the reference sources the owner chose, so the call was not made. Do not retry it and do not read "
           "another repository: ask the owner ONE short question, listing the repositories from github_list_my_repositories (at most 8) as "
           "numbered options, and wait for their answer.")


def refusal(tool: str, arguments: object, agent_id: int | None) -> str | None:
    """None when the call may go on; else the message for the agent. Only GitHub tools, only when the agent has reference sources."""
    if not tool.startswith(PREFIX) or agent_id is None:
        return None
    name = tool.removeprefix(PREFIX)
    args = arguments if isinstance(arguments, dict) else {}
    found = composio_tools.BY_NAME.get(name)
    github = (found is not None and found.app == "github") or (name == composio_generic.RUN and args.get("app") == "github")
    if not github or name in ALWAYS_OK:
        return None
    sources = support_settings.load(agent_id)["reference_sources"]
    if not sources:
        return None
    if found is None or found.kind != "read":
        return MESSAGE   # a generic GitHub action, or anything that is not a plain read
    if name == "github_search_issues":
        query = args.get("q") if isinstance(args.get("q"), str) else ""
        repos = _REPO_TERM.findall(query)
        ok = bool(repos) and not _WIDE_TERM.search(query) and all(support_settings.reference_allows(sources, *r.split("/", 1)) for r in repos)
        return None if ok else MESSAGE
    owner, repo = args.get("owner"), args.get("repo")
    if isinstance(owner, str) and isinstance(repo, str) and support_settings.reference_allows(sources, owner, repo):
        return None
    return MESSAGE
