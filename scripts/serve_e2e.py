"""Create one owned disposable database for the real full-stack browser suite."""

import signal
import tempfile
from pathlib import Path

import uvicorn

from helpdesk.app import create_app


def main():
    root = Path(__file__).resolve().parents[1]
    qa = root / ".qa"
    qa.mkdir(exist_ok=True)

    def stop(_signum, _frame):
        # Uvicorn restores and re-raises SIGTERM after graceful shutdown.
        # Unwind contexts so the owned temporary database is removed.
        raise SystemExit(0)

    signal.signal(signal.SIGTERM, stop)
    with tempfile.TemporaryDirectory(prefix="browser-", dir=qa) as folder:
        app = create_app(Path(folder) / "browser.sqlite", root / "frontend" / "dist")
        app.state.helpdesk.seed()
        uvicorn.run(app, host="127.0.0.1", port=8038, log_level="warning")


if __name__ == "__main__":
    main()
