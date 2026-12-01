import os
import socket
import sys
import tempfile
import threading
import time
from pathlib import Path

import pytest


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


PORT = _free_port()
os.environ["SIM_PORT"] = str(PORT)
os.environ["HMS_MODE"] = "mock"
os.environ["AI_INTERPRETER"] = "rules"
_tmp = Path(tempfile.mkdtemp())
os.environ["SIM_DB_PATH"] = str(_tmp / "test.db")
os.environ["SIM_AI_SETTINGS"] = str(_tmp / "ai_settings.json")
os.environ["SIM_MOCK_STATE"] = str(_tmp / "mock_state.json")
os.environ.pop("ANTHROPIC_API_KEY", None)
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


@pytest.fixture(scope="session")
def base_url():
    import uvicorn
    from app.main import app

    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=PORT, log_level="warning"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    deadline = time.time() + 15
    while not server.started and time.time() < deadline:
        time.sleep(0.05)
    assert server.started, "simulator server did not start"
    yield f"http://127.0.0.1:{PORT}"
    server.should_exit = True
    thread.join(timeout=5)
