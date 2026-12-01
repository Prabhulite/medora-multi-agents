"""HTTP executor shared by HMS adapters: every call is timed, masked, recorded and checked.

An adapter never reports success on its own: a call is ``ok`` only if the HMS answered with one of
the expected status codes. Whether the *step* passes is decided by the adapter's validations on the
returned data (and read-back GETs), see medora_adapter.py.
"""
from __future__ import annotations

import time
from typing import Any, Awaitable, Callable

import httpx

from ..models import ApiCall, now_iso

SENSITIVE_KEYS = ("password", "token", "authorization", "secret", "mobile", "phone", "email", "aadhaar",
                  "address", "dateofbirth", "dob", "cookie")
MAX_LIST = 5
MAX_STR = 400


def mask(value: Any, depth: int = 0) -> Any:
    """Mask sensitive fields and truncate large payloads before they are logged or stored."""
    if depth > 6:
        return "…"
    if isinstance(value, dict):
        out = {}
        for k, v in value.items():
            if any(s in str(k).lower().replace("_", "") for s in SENSITIVE_KEYS):
                out[k] = "***masked***" if v not in (None, "") else v
            else:
                out[k] = mask(v, depth + 1)
        return out
    if isinstance(value, list):
        items = [mask(v, depth + 1) for v in value[:MAX_LIST]]
        if len(value) > MAX_LIST:
            items.append(f"… {len(value) - MAX_LIST} more item(s)")
        return items
    if isinstance(value, str) and len(value) > MAX_STR:
        return value[:MAX_STR] + "…"
    return value


class HmsError(Exception):
    """Raised when an HMS call does not return an expected status. Carries the recorded call."""

    def __init__(self, call: ApiCall, message: str):
        super().__init__(message)
        self.call = call


Recorder = Callable[[ApiCall], Awaitable[None]]


class HttpExecutor:
    def __init__(self, base_url: str, timeout_s: float, recorder: Recorder):
        self.base_url = base_url.rstrip("/")
        self.client = httpx.AsyncClient(base_url=self.base_url, timeout=timeout_s)
        self.recorder = recorder
        self.token: str | None = None
        self.extra_headers: dict[str, str] = {}

    async def close(self) -> None:
        await self.client.aclose()

    async def call(self, method: str, path: str, *, body: Any = None, params: dict | None = None,
                   expected: tuple[int, ...] = (200,), step_id: str | None = None, agent_id: str | None = None,
                   raise_on_error: bool = True, headers: dict[str, str] | None = None) -> tuple[ApiCall, Any]:
        endpoint = path + (("?" + "&".join(f"{k}={v}" for k, v in params.items())) if params else "")
        hdrs = {"Accept": "application/json", **self.extra_headers, **(headers or {})}
        if self.token:
            hdrs["Authorization"] = f"Bearer {self.token}"
        record = ApiCall(step_id=step_id, agent_id=agent_id, method=method.upper(), endpoint=endpoint,
                         requested_at=now_iso(), request_payload=mask(body), expected_status=list(expected))
        started = time.perf_counter()
        data: Any = None
        try:
            response = await self.client.request(method, path, json=body, params=params, headers=hdrs)
            record.duration_ms = round((time.perf_counter() - started) * 1000, 1)
            record.status = response.status_code
            try:
                payload = response.json()
            except ValueError:
                payload = {"raw": response.text[:MAX_STR]}
            # Medora envelope: {success, data, message}
            data = payload.get("data", payload) if isinstance(payload, dict) else payload
            record.response_payload = mask(payload)
            record.ok = response.status_code in expected
            if not record.ok:
                msg = payload.get("message") if isinstance(payload, dict) else None
                errors = payload.get("errors") if isinstance(payload, dict) else None
                record.error = f"HTTP {response.status_code}: {msg or response.reason_phrase}" + (f" — {mask(errors)}" if errors else "")
        except httpx.HTTPError as exc:
            record.duration_ms = round((time.perf_counter() - started) * 1000, 1)
            record.ok = False
            record.error = f"{type(exc).__name__}: {exc or 'no response from HMS'}"
        await self.recorder(record)
        if not record.ok and raise_on_error:
            raise HmsError(record, record.error or "HMS call failed")
        return record, data


def rows(data: Any) -> list:
    """Normalise list responses ({items}/{rows}/[...])."""
    if isinstance(data, list):
        return data
    if isinstance(data, dict):
        for key in ("items", "rows", "data", "results"):
            if isinstance(data.get(key), list):
                return data[key]
    return []


def pick(obj: Any, *keys: str, default: Any = None) -> Any:
    """First present key (supports dotted paths) — tolerant of camelCase/snake_case response shapes."""
    if not isinstance(obj, dict):
        return default
    for key in keys:
        cur: Any = obj
        for part in key.split("."):
            cur = cur.get(part) if isinstance(cur, dict) else None
        if cur is not None:
            return cur
    return default
