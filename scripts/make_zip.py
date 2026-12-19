"""Packs GenQuery into one zip that is safe to share.

    python scripts/make_zip.py            use the interface that is already built
    python scripts/make_zip.py --build    rebuild the interface first (needs Node.js)

The zip holds the code, the config files, the sample and test data and the
built interface. It leaves out everything personal or machine-specific: your .env
(the API key), your uploaded files and chat history (the data folder), and the
installed packages (.venv, node_modules). The result is release/GenQuery.zip.
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "release" / "GenQuery.zip"
TOP_FOLDER = "GenQuery"

INCLUDE = [
    "backend", "config", "frontend", "sample_data", "test_data", "scripts",
    "run.py", "start.bat", "start.sh", "README.md", ".env.example", ".gitignore",
]
SKIP_FOLDERS = {".venv", "node_modules", "__pycache__", ".pytest_cache", "data", "release", ".git", ".vite"}
SKIP_SUFFIXES = {".pyc", ".pyo", ".log", ".duckdb", ".db", ".wal"}


def is_secret(path: Path) -> bool:
    """Any .env file except the empty template."""
    return path.name.startswith(".env") and path.name != ".env.example"


def wanted(path: Path) -> bool:
    relative = path.relative_to(ROOT)
    if any(part in SKIP_FOLDERS for part in relative.parts):
        return False
    return not is_secret(path) and path.suffix.lower() not in SKIP_SUFFIXES


def build_interface() -> None:
    npm = shutil.which("npm")
    if npm is None:
        sys.exit("Node.js (npm) was not found, so the interface cannot be rebuilt. Install it from https://nodejs.org/")
    frontend = ROOT / "frontend"
    if not (frontend / "node_modules").exists():
        subprocess.run([npm, "install"], cwd=frontend, check=True)
    subprocess.run([npm, "run", "build"], cwd=frontend, check=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Pack GenQuery into a zip to share")
    parser.add_argument("--build", action="store_true", help="rebuild the interface before packing")
    args = parser.parse_args()

    if args.build:
        build_interface()
    if not (ROOT / "frontend" / "dist" / "index.html").exists():
        sys.exit("The interface has not been built yet. Run this script with --build (needs Node.js).")

    files: list[Path] = []
    for name in INCLUDE:
        source = ROOT / name
        if source.is_file():
            files.append(source)
        elif source.is_dir():
            files.extend(path for path in sorted(source.rglob("*")) if path.is_file() and wanted(path))
        else:
            print(f"  note: {name} was not found and is left out")

    OUTPUT.parent.mkdir(exist_ok=True)
    with zipfile.ZipFile(OUTPUT, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for path in files:
            archive.write(path, Path(TOP_FOLDER) / path.relative_to(ROOT))

    # Check the finished zip itself, so a mistake above can never ship a secret.
    with zipfile.ZipFile(OUTPUT) as archive:
        names = archive.namelist()
    leaked = [
        name
        for name in names
        if is_secret(Path(name)) or any(part in SKIP_FOLDERS for part in Path(name).parts[1:])
    ]
    if leaked:
        OUTPUT.unlink()
        sys.exit("Stopped: these files must not be shared, so no zip was written:\n  " + "\n  ".join(leaked))

    size_mb = OUTPUT.stat().st_size / (1024 * 1024)
    print(f"\n  Created {OUTPUT}")
    print(f"  {len(names):,} files, {size_mb:.1f} MB")
    print("  Left out: .env (your API key), the data folder (uploads and chats), installed packages.")
    print("  Whoever receives it unzips it, runs start.bat (or start.sh) and adds their own API key.\n")


if __name__ == "__main__":
    main()
