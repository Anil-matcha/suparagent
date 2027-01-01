"""Phone access for the desktop app (docs/AUTH.md, "Phone access").

Off by default. When the owner turns it on, a second listener answers on this
computer's address on the local network, beside the loopback one the app window
uses. It serves the same app, but through a gate: only the routes a paired phone
needs, no browser pages from elsewhere, and (in AuthMiddleware) only a paired
device's bearer token. The launch token neither works nor is needed there.
"""

import asyncio
import contextlib
import ipaddress
import json
import logging
import os
import socket
from collections.abc import Callable
from pathlib import Path

import uvicorn
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from app.auth import live, policy, request_info
from app.desktop import profile

logger = logging.getLogger("dots.phone_access")

PORT = 47821
SETTINGS_FILE = "phone-access.json"
ADDRESS_CHECK_SECONDS = 15
MAX_CONNECTIONS = 64

_PUBLIC = frozenset(
    (method, f"{policy.API}{path}")
    for method, path in (
        ("GET", "/auth/status"),
        ("GET", "/health"),
        ("GET", "/version"),
        ("POST", "/auth/pair"),
        ("POST", "/auth/logout"),
    )
)
_LOCAL_NETWORKS = tuple(ipaddress.ip_network(n) for n in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))


def is_public(method: str, path: str) -> bool:
    return (method, path) in _PUBLIC


def reachable(method: str, path: str) -> bool:
    """An allowlist: public pairing calls, and what a paired phone's scopes cover."""
    return is_public(method, path) or policy.required_scope(method, path) in ("chat", "files", "manage")


def lan_address() -> str | None:
    """This computer's private IPv4 address on the network it would send from.
    Connecting a UDP socket picks the interface without sending anything."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            probe.connect(("192.0.2.1", 9))
            found = probe.getsockname()[0]
        address = ipaddress.ip_address(found)
    except (OSError, ValueError):
        return None
    # The phone app accepts plain HTTP only inside these ranges.
    return found if any(address in network for network in _LOCAL_NETWORKS) else None


class PhoneGate:
    """What stands between the network and the app."""

    def __init__(self, app: ASGIApp, authority: str) -> None:
        self.app = app
        self.authority = authority  # "192.168.1.10:47821"

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            if scope["type"] == "websocket":
                await send({"type": "websocket.close", "code": 1008})
            return
        refusal = self._refusal(scope)
        if refusal is not None:
            status, code, message = refusal
            await JSONResponse({"detail": {"error_code": code, "message": message}}, status_code=status)(scope, receive, send)
            return
        await self.app({**scope, profile.PHONE_SCOPE_KEY: True}, receive, send)

    def _refusal(self, scope: Scope) -> tuple[int, str, str] | None:
        # Only the numeric address: a name pointed at this machine (DNS rebinding) is refused.
        if request_info.header_values(scope, b"host") != [self.authority]:
            return (421, "untrusted_host", "This computer does not answer to that address.")
        origins = request_info.header_values(scope, b"origin")
        if origins and origins != [f"http://{self.authority}"]:
            return (403, "untrusted_origin", "Requests from this page's address are not allowed.")
        if not reachable(scope["method"].upper(), scope["path"]):
            return (404, "not_found", "Not available to a phone.")
        return None


class _Server(uvicorn.Server):
    @contextlib.contextmanager
    def capture_signals(self):
        yield  # the app window's server owns the process's signals


class PhoneAccess:
    def __init__(
        self, app: ASGIApp, data_dir: Path, *, port: int = PORT, address: Callable[[], str | None] = lan_address
    ) -> None:
        self.app = app
        self.file = data_dir / SETTINGS_FILE
        self.port = port
        self._address = address
        self.enabled = False
        self.error: str | None = None
        self.url: str | None = None
        self._server: _Server | None = None
        self._serving: asyncio.Task | None = None
        self._watcher: asyncio.Task | None = None
        self._lock = asyncio.Lock()

    def state(self) -> dict[str, object]:
        return {"enabled": self.enabled, "url": self.url, "error": self.error}

    async def start(self) -> None:
        try:
            self.enabled = json.loads(self.file.read_text(encoding="utf-8")).get("enabled") is True
        except (OSError, ValueError, AttributeError):
            self.enabled = False
        await self.sync()
        self._watcher = asyncio.create_task(self._watch())

    async def stop(self) -> None:
        if self._watcher is not None:
            self._watcher.cancel()
            await asyncio.gather(self._watcher, return_exceptions=True)
            self._watcher = None
        async with self._lock:
            await self._close()

    async def set_enabled(self, enabled: bool) -> None:
        temporary = self.file.with_suffix(".tmp")
        temporary.write_text(json.dumps({"enabled": enabled}), encoding="utf-8")
        os.replace(temporary, self.file)
        self.enabled = enabled
        await self.sync()

    async def sync(self) -> None:
        """Make the listener match the setting and the computer's present address."""
        async with self._lock:
            if not self.enabled:
                await self._close()
                self.error = None
                return
            host = self._address()
            wanted = f"http://{host}:{self.port}" if host else None
            if wanted and wanted == self.url and self._serving is not None and not self._serving.done():
                return
            await self._close()
            if host is None:
                self.error = "no_network"
                return
            await self._open(host)

    async def _watch(self) -> None:
        while True:
            await asyncio.sleep(ADDRESS_CHECK_SECONDS)
            try:
                await self.sync()
            except Exception:  # noqa: BLE001
                logger.exception("phone access could not follow the network")

    async def _open(self, host: str) -> None:
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            if os.name != "nt":  # on Windows this would let another program share the port
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            sock.bind((host, self.port))
        except OSError:
            sock.close()
            self.error = "port_unavailable"
            return
        authority = f"{host}:{self.port}"
        self._server = _Server(
            uvicorn.Config(
                PhoneGate(self.app, authority),
                lifespan="off",
                ws="none",
                log_config=None,
                access_log=False,
                server_header=False,
                proxy_headers=False,
                limit_concurrency=MAX_CONNECTIONS,
                timeout_graceful_shutdown=2,
            )
        )
        self._serving = asyncio.create_task(self._server.serve(sockets=[sock]))
        self.url = f"http://{authority}"
        self.error = None
        logger.info("phone access is listening on %s", self.url)

    async def _close(self) -> None:
        server, serving = self._server, self._serving
        self._server = self._serving = None
        self.url = None
        if server is None or serving is None:
            return
        live.close_all_sessions()
        server.should_exit = True
        await asyncio.gather(serving, return_exceptions=True)
