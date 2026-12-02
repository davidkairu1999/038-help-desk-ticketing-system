"""Run the local application with an explicitly selected database."""

import argparse
from pathlib import Path

import uvicorn

from .app import create_app


def main() -> None:
    parser = argparse.ArgumentParser(description="Fictional local helpdesk dashboard")
    parser.add_argument("--db", type=Path, default=Path(".data/helpdesk.sqlite3"))
    parser.add_argument("--port", type=int, default=8038)
    parser.add_argument("--frontend", type=Path)
    parser.add_argument("--seed", action="store_true")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("Port must be between 1 and 65535")
    app = create_app(
        args.db,
        args.frontend,
        allowed_origins=(
            f"http://127.0.0.1:{args.port}",
            "http://127.0.0.1:5038",
        ),
    )
    if args.seed:
        app.state.helpdesk.seed()
    uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
