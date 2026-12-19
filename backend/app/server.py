"""The app instance the web server imports. Started by run.py."""

from .main import create_app

app = create_app()
