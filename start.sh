#!/usr/bin/env bash
# Starts GenQuery on macOS or Linux:  bash start.sh
set -e
cd "$(dirname "$0")"

PY=python3
if ! "$PY" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)' 2>/dev/null; then
  echo "Python 3.11 or newer was not found. Install it from https://www.python.org/downloads/ and try again."
  exit 1
fi

# First run: create a private environment for the app's packages.
if [ ! -x ".venv/bin/python" ]; then
  echo "Setting up GenQuery for the first time. This takes a few minutes."
  "$PY" -m venv .venv
fi

# Install packages when the list is new or has changed.
if ! cmp -s backend/requirements.txt .venv/requirements.installed; then
  echo "Installing packages..."
  .venv/bin/python -m pip install --quiet --disable-pip-version-check -r backend/requirements.txt
  cp backend/requirements.txt .venv/requirements.installed
fi

# First run: create the file that holds the AI key.
if [ ! -f ".env" ]; then
  cp .env.example .env
  echo
  echo "A file named .env was created in this folder. Open it and paste your Gemini API key"
  echo "after GEMINI_API_KEY= to enable answers, then start GenQuery again."
  echo "Free keys: https://aistudio.google.com/apikey"
  echo
fi

exec .venv/bin/python run.py "$@"
