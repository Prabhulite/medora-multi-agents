"""Runtime configuration, read from environment variables (and an optional backend/.env file).

No credentials are hard-coded. In mock mode the simulator talks to its own built-in mock HMS;
in ``medora`` mode it talks to a Medora API you point it at (a test/dev instance only).
"""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlparse

BACKEND_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = BACKEND_DIR.parent


def _load_dotenv(path: Path) -> None:
    """Minimal .env reader (KEY=VALUE lines) so no extra dependency is needed.
    Values already set in the real environment win."""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_dotenv(BACKEND_DIR / ".env")


def _bool(name: str, default: bool = False) -> bool:
    return os.environ.get(name, str(default)).strip().lower() in {"1", "true", "yes", "on"}


@dataclass
class Settings:
    port: int = int(os.environ.get("SIM_PORT", "8100"))
    # mock  -> built-in mock HMS mounted at /mock-hms on this server
    # medora -> your Medora API (HMS_BASE_URL), test environment only
    hms_mode: str = os.environ.get("HMS_MODE", "mock").strip().lower()
    hms_base_url: str = os.environ.get("HMS_BASE_URL", "").strip().rstrip("/")
    hms_username: str = os.environ.get("HMS_USERNAME", "")
    hms_password: str = os.environ.get("HMS_PASSWORD", "")
    hms_timeout_s: float = float(os.environ.get("HMS_TIMEOUT_SECONDS", "20"))
    # Agents operate the HMS through its real web screens (browser) instead of calling the API.
    hms_ui_url: str = os.environ.get("HMS_UI_URL", "").strip().rstrip("/")
    hms_doctor_ui_url: str = os.environ.get("HMS_DOCTOR_UI_URL", "").strip().rstrip("/")  # doctor portal (physicians)
    ui_mode: bool = _bool("HMS_UI_MODE", False)
    ui_headed: bool = _bool("HMS_UI_HEADED", False)  # also show real browser windows on the desktop
    # Read the super admin login from Medora's own backend/.env (SUPER_ADMIN_USERNAME/PASSWORD) so it never
    # has to be copied anywhere. Used when HMS_USERNAME/HMS_PASSWORD are not set.
    hms_env_file: str = os.environ.get("HMS_ENV_FILE", "").strip()
    # Safety: only loopback / private-network HMS hosts are allowed unless explicitly approved.
    hms_allow_remote: bool = _bool("HMS_ALLOW_REMOTE", False)
    # Mock HMS login (synthetic; only used by the built-in mock).
    mock_username: str = os.environ.get("MOCK_HMS_USERNAME", "sim-admin")
    mock_password: str = os.environ.get("MOCK_HMS_PASSWORD", "sim-password")
    # Optional Claude-powered scenario interpreter; falls back to rules when unset/unavailable.
    ai_interpreter: str = os.environ.get("AI_INTERPRETER", "auto").strip().lower()  # auto | rules | claude
    claude_model: str = os.environ.get("CLAUDE_MODEL", "claude-opus-5-5")
    db_path: str = os.environ.get("SIM_DB_PATH", str(BACKEND_DIR / "simulator.db"))
    map_path: str = os.environ.get("SIM_MAP_PATH", str(ROOT_DIR / "shared" / "hospital_map.json"))
    cors_origins: list[str] = field(
        default_factory=lambda: [o.strip() for o in os.environ.get("SIM_CORS_ORIGINS", "http://localhost:5180,http://127.0.0.1:5180").split(",") if o.strip()]
    )

    @property
    def effective_base_url(self) -> str:
        if self.hms_mode == "mock":
            return f"http://127.0.0.1:{self.port}/mock-hms"
        return self.hms_base_url

    @property
    def credentials(self) -> tuple[str, str]:
        if self.hms_mode == "mock":
            return self.mock_username, self.mock_password
        if (not self.hms_username or not self.hms_password) and self.hms_env_file:
            vals: dict[str, str] = {}
            try:
                for line in Path(self.hms_env_file).read_text(encoding="utf-8").splitlines():
                    if "=" in line and not line.lstrip().startswith("#"):
                        k, v = line.split("=", 1)
                        vals[k.strip()] = v.strip().strip('"').strip("'")
            except OSError:
                pass
            return self.hms_username or vals.get("SUPER_ADMIN_USERNAME", ""), self.hms_password or vals.get("SUPER_ADMIN_PASSWORD", "")
        return self.hms_username, self.hms_password

    def target_problem(self) -> str | None:
        """Return why the configured HMS target must not be used, or None if it is acceptable."""
        if self.hms_mode not in {"mock", "medora"}:
            return f"HMS_MODE must be 'mock' or 'medora' (got '{self.hms_mode}')"
        if self.hms_mode == "mock":
            return None
        if not self.hms_base_url:
            return "HMS_MODE=medora needs HMS_BASE_URL (e.g. http://localhost:5163)"
        user, password = self.credentials
        if not user or not password:
            return ("HMS_MODE=medora needs a login: HMS_USERNAME/HMS_PASSWORD in backend/.env, or HMS_ENV_FILE pointing at "
                    "Medora's backend/.env (SUPER_ADMIN_USERNAME/PASSWORD)")
        if self.ui_mode and not self.hms_ui_url:
            return "HMS_UI_MODE=true needs HMS_UI_URL (the Medora admin portal, e.g. http://localhost:5264)"
        host = (urlparse(self.hms_base_url).hostname or "").lower()
        local = host in {"localhost", "127.0.0.1", "::1"} or host.startswith(("10.", "192.168.")) or any(
            host.startswith(f"172.{n}.") for n in range(16, 32)
        )
        if not local and not self.hms_allow_remote:
            return (f"HMS host '{host}' is not a local/private address. The simulator refuses remote HMS targets "
                    "unless HMS_ALLOW_REMOTE=true is set after you confirm it is a TEST environment, never production.")
        return None


settings = Settings()
