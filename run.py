"""Starts GenQuery.

    python run.py               start the app and open it in the browser
    python run.py --no-browser  start the app without opening the browser
    python run.py --dev         restart automatically when backend code changes
"""

from __future__ import annotations

import argparse
import threading
import webbrowser

import uvicorn

from backend.app.config import load_settings


def main() -> None:
    parser = argparse.ArgumentParser(description="Start GenQuery")
    parser.add_argument("--dev", action="store_true", help="reload on backend code changes (does not open the browser)")
    parser.add_argument("--no-browser", action="store_true", help="do not open the browser")
    args = parser.parse_args()

    settings = load_settings()
    host, port = settings.app.host, settings.app.port
    shown_host = "localhost" if host in ("127.0.0.1", "0.0.0.0") else host
    url = f"http://{shown_host}:{port}"

    print(f"\n  {settings.app.name} is running at {url}")
    if not settings.api_key:
        print(f"  No AI key found: add {settings.llm.api_key_env} to the .env file to enable answers.")
    if not (settings.frontend_dist / "index.html").exists():
        print("  The interface has not been built yet: see 'Changing the interface' in README.md.")
    print("  Keep this window open while you use the app. Press Ctrl+C to stop.\n")

    if settings.app.open_browser and not args.dev and not args.no_browser:
        threading.Timer(1.5, webbrowser.open, args=[url]).start()

    uvicorn.run(
        "backend.app.server:app",
        host=host,
        port=port,
        reload=args.dev,
        reload_dirs=["backend"] if args.dev else None,
        log_level="info" if args.dev else "warning",
    )


if __name__ == "__main__":
    main()
