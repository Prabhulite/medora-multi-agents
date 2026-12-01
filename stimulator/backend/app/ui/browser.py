"""Real browsers for the agents: each staff member operates the HMS web screens in their own Chromium.

- One Playwright/Chromium process; one isolated browser context (own cookies/session) per agent.
- The screen is streamed live to the simulator via the Chrome DevTools screencast (JPEG frames).
- A visible cursor and a "who is operating" banner are injected into the page, so you can follow every
  click and keystroke. Typing speed follows the simulation speed.
"""
from __future__ import annotations

import asyncio
import base64
import logging
import re
import time
from typing import Any, Awaitable, Callable

from ..config import settings

log = logging.getLogger("ui")

OVERLAY_JS = r"""
(() => {
  if (window.__simInstalled) return; window.__simInstalled = true;
  const mk = () => {
    if (!document.body || document.getElementById('__sim_cursor')) return;
    const c = document.createElement('div'); c.id = '__sim_cursor';
    c.style.cssText = 'position:fixed;left:40px;top:40px;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;' +
      'background:rgba(239,68,68,.35);border:3px solid #ef4444;z-index:2147483647;pointer-events:none;transition:left .35s ease,top .35s ease,transform .15s';
    document.body.appendChild(c);
    const b = document.createElement('div'); b.id = '__sim_banner';
    b.style.cssText = 'position:fixed;left:50%;bottom:14px;transform:translateX(-50%);background:rgba(15,23,42,.92);color:#fff;' +
      'font:600 15px system-ui;padding:8px 16px;border-radius:999px;z-index:2147483647;pointer-events:none;box-shadow:0 6px 20px rgba(0,0,0,.3);max-width:90vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
    document.body.appendChild(b);
  };
  window.__simCursor = (x, y, click) => { mk(); const c = document.getElementById('__sim_cursor'); if (!c) return;
    c.style.left = x + 'px'; c.style.top = y + 'px';
    if (click) { c.style.transform = 'scale(.6)'; setTimeout(() => c.style.transform = 'scale(1)', 160); } };
  window.__simBanner = (t, err) => { mk(); const b = document.getElementById('__sim_banner'); if (b) { b.textContent = t; b.style.display = t ? 'block' : 'none';
    b.style.background = err ? 'rgba(220,38,38,.95)' : 'rgba(15,23,42,.92)'; b.style.whiteSpace = err ? 'normal' : 'nowrap'; } };
  window.__simMark = (el) => { const o = el.style.outline; el.style.outline = '3px solid #f59e0b'; el.style.outlineOffset = '2px';
    setTimeout(() => { el.style.outline = o; }, 900); };
  document.addEventListener('DOMContentLoaded', mk);
})();
"""

FrameSink = Callable[[str, dict[str, Any]], Awaitable[None]]


class UiError(Exception):
    """The screen did not behave as expected (field missing, save rejected, error shown)."""


class AgentScreen:
    def __init__(self, agent_id: str, context: Any, page: Any, sink: FrameSink, speed: Callable[[], float]):
        self.agent_id = agent_id
        self.context = context
        self.page = page
        self.sink = sink
        self.speed = speed
        self.logged_in_as: str | None = None
        self.base_url = settings.hms_ui_url  # doctors switch to the doctor portal
        self.banner = ""
        self.cdp: Any = None
        self._last_frame = 0.0
        self.last: dict[str, Any] | None = None

    # ------------------------------------------------------------------ live view
    async def start_cast(self) -> None:
        self.cdp = await self.context.new_cdp_session(self.page)
        self.cdp.on("Page.screencastFrame", lambda p: asyncio.create_task(self._frame(p)))
        await self.cdp.send("Page.startScreencast", {"format": "jpeg", "quality": 55, "maxWidth": 1280, "maxHeight": 800, "everyNthFrame": 1})

    async def _frame(self, params: dict[str, Any]) -> None:
        try:
            await self.cdp.send("Page.screencastFrameAck", {"sessionId": params["sessionId"]})
        except Exception:
            return
        now = time.monotonic()
        if now - self._last_frame < 0.2:  # ~5 fps is plenty to watch
            return
        self._last_frame = now
        self.last = {"data": params["data"], "url": self.page.url, "banner": self.banner, "ts": now}
        await self.sink(self.agent_id, self.last)

    async def snapshot(self) -> None:
        """Push a frame now (e.g. right after navigation)."""
        try:
            img = await self.page.screenshot(type="jpeg", quality=55)
            self.last = {"data": base64.b64encode(img).decode(), "url": self.page.url, "banner": self.banner, "ts": time.monotonic()}
            await self.sink(self.agent_id, self.last)
        except Exception:
            pass

    # ------------------------------------------------------------------ pacing / overlay
    async def pause(self, ms: float) -> None:
        await asyncio.sleep(ms / 1000 / max(0.25, self.speed()))

    async def set_banner(self, text: str, error: bool = False) -> None:
        self.banner = text
        try:
            await self.page.evaluate("([t, e]) => window.__simBanner && window.__simBanner(t, e)", [text, error])
        except Exception:
            pass

    async def point(self, loc: Any, click: bool = False) -> None:
        try:
            await loc.scroll_into_view_if_needed(timeout=4000)
            box = await loc.bounding_box()
            if box:
                await self.page.evaluate("([x,y,c]) => window.__simCursor && window.__simCursor(x,y,c)",
                                         [box["x"] + min(box["width"] / 2, 60), box["y"] + box["height"] / 2, click])
                await loc.evaluate("el => window.__simMark && window.__simMark(el)")
                await self.pause(380)
        except Exception:
            pass

    # ------------------------------------------------------------------ actions (human-like)
    async def goto(self, path: str) -> None:
        await self.page.goto(self.base_url + path)
        await self.page.wait_for_load_state("networkidle")
        await self.set_banner(self.banner)
        await self.pause(500)

    def field(self, label: str) -> Any:
        return self.page.get_by_label(re.compile(label, re.IGNORECASE)).first

    def near(self, text: str, scope: str = "") -> Any:
        """The first input/select/textarea after a visible label text (for labels not linked to their input)."""
        t = text.replace("'", "\\'")
        return self.page.locator(f"xpath={scope}//*[normalize-space(text())='{t}']/following::*[self::input or self::select or self::textarea][1]").first

    async def fill(self, label: str, value: Any, loc: Any = None) -> None:
        loc = loc or self.field(label)
        if await loc.count() == 0:
            raise UiError(f"Field '{label}' not found on {self.page.url}")
        await self.point(loc, click=True)
        await loc.fill("")
        await loc.press_sequentially(str(value), delay=max(5, 45 / max(0.25, self.speed())))
        await self.pause(150)

    async def select(self, label: str, option: str | list[str], loc: Any = None) -> str:
        """Choose a <select> option whose text contains `option` (first match of a list of candidates)."""
        loc = loc or self.field(label)
        if await loc.count() == 0:
            raise UiError(f"Dropdown '{label}' not found on {self.page.url}")
        await self.point(loc, click=True)
        texts: list[str] = []
        for _ in range(20):  # cascading dropdowns fill in after the previous choice
            texts = await loc.evaluate("s => [...s.options].map(o => o.textContent.trim())")
            if any(t and not t.lower().startswith("select") for t in texts):
                break
            await asyncio.sleep(0.25)
        real = [t for t in texts if t and not re.match(r"(?i)^(select|choose|--)", t)]
        wanted = [option] if isinstance(option, str) else option
        for w in wanted:
            for t in real:
                if (w == "" and t) or (w and w.lower() in t.lower()):
                    await loc.select_option(label=t)
                    await self.pause(250)
                    return t
        raise UiError(f"'{label}' has no option like {wanted} (options: {texts[:12]})")

    async def click(self, name: str, exact: bool = False) -> None:
        loc = self.page.get_by_role("button", name=re.compile(f"^{re.escape(name)}$" if exact else re.escape(name), re.IGNORECASE)).first
        if await loc.count() == 0:
            raise UiError(f"Button '{name}' not found on {self.page.url}")
        await self.point(loc, click=True)
        await loc.click()
        await self.pause(300)

    async def page_errors(self) -> list[str]:
        """Visible validation / error messages on the screen."""
        return await self.page.evaluate("""() => {
            const out = new Set();
            document.querySelectorAll('.ant-form-item-explain-error, .ant-message-error, .ant-alert-error, [role=alert], .error, .field-error, .text-red-600, .text-danger')
              .forEach(e => { if (e.offsetParent !== null && e.innerText.trim()) out.add(e.innerText.trim()); });
            const re = /(is required|required\\.?$|invalid|must be|already exists|failed|not allowed|cannot|can't)/i;
            document.querySelectorAll('body *').forEach(e => {
              if (e.children.length || e.offsetParent === null) return;
              const t = (e.innerText || '').trim();
              if (t && t.length < 160 && re.test(t)) {
                const c = getComputedStyle(e).color; const m = c.match(/\\d+/g);
                if (m && +m[0] > 150 && +m[1] < 90 && +m[2] < 90) out.add(t);  // red text
              }
            });
            return [...out].slice(0, 8);
        }""")

    async def wait_for_url(self, pattern: str, timeout_ms: int = 15000) -> bool:
        try:
            await self.page.wait_for_url(re.compile(pattern), timeout=timeout_ms)
            return True
        except Exception:
            return False


class UiBrowser:
    """Owns the Playwright process and every agent's screen."""

    def __init__(self) -> None:
        self._pw: Any = None
        self._browser: Any = None
        self.screens: dict[str, AgentScreen] = {}
        self._lock = asyncio.Lock()
        self.sink: FrameSink | None = None
        self.speed: Callable[[], float] = lambda: 1.0

    async def start(self) -> None:
        async with self._lock:
            if self._browser:
                return
            from playwright.async_api import async_playwright
            self._pw = await async_playwright().start()
            self._browser = await self._pw.chromium.launch(headless=not settings.ui_headed)
            log.info("UI browser started (headless=%s)", not settings.ui_headed)

    async def screen(self, agent_id: str) -> AgentScreen:
        if agent_id in self.screens:
            return self.screens[agent_id]
        await self.start()
        context = await self._browser.new_context(viewport={"width": 1280, "height": 800}, locale="en-IN")
        await context.add_init_script(OVERLAY_JS)
        page = await context.new_page()

        async def sink(aid: str, frame: dict[str, Any]) -> None:
            if self.sink:
                await self.sink(aid, frame)
        s = AgentScreen(agent_id, context, page, sink, lambda: self.speed())
        self.screens[agent_id] = s
        await s.start_cast()
        return s

    async def drop(self, agent_id: str) -> None:
        s = self.screens.pop(agent_id, None)
        if s:
            try:
                await s.context.close()
            except Exception:
                pass

    async def close(self) -> None:
        for aid in list(self.screens):
            await self.drop(aid)
        if self._browser:
            await self._browser.close()
            self._browser = None
        if self._pw:
            await self._pw.stop()
            self._pw = None


BROWSER = UiBrowser()
