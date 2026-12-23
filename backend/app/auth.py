"""Accounts and signing in.

Passwords are kept as salted scrypt hashes. Signing in gives the browser a random
cookie, and the database keeps only a hash of it, so neither can be read back out.
"""

from __future__ import annotations

import hashlib
import hmac
import math
import re
import secrets
import threading
import time
from base64 import b64decode, b64encode
from datetime import timedelta

from sqlalchemy import delete, func, select

from .config import Settings
from .storage import Database, SignIn, User, utcnow

# The name is also the name of the person's data folder, so it sticks to characters that are safe in one.
_USERNAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,28}[A-Za-z0-9]")
_DEVICE_NAMES = {"con", "prn", "aux", "nul", *(f"{port}{n}" for port in ("com", "lpt") for n in range(10))}

_PASSWORD_LENGTH = range(8, 201)
# One hash takes 16 MB of memory and a fraction of a second, which makes guessing slow.
_SCRYPT_COST = {"n": 2**14, "r": 8, "p": 5}

# After this many wrong passwords in a row, a name has to wait before the next try.
_MAX_TRIES = 5
_WAIT_SECONDS = 30


class AuthError(Exception):
    """Signing in or up was refused. The message is safe to show."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, **_SCRYPT_COST)
    cost = "$".join(str(_SCRYPT_COST[key]) for key in ("n", "r", "p"))
    return f"scrypt${cost}${b64encode(salt).decode()}${b64encode(digest).decode()}"


def password_matches(password: str, stored: str) -> bool:
    _, n, r, p, salt, digest = stored.split("$")
    actual = hashlib.scrypt(password.encode(), salt=b64decode(salt), n=int(n), r=int(r), p=int(p))
    return hmac.compare_digest(actual, b64decode(digest))


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class Accounts:
    def __init__(self, settings: Settings, db: Database):
        self.settings = settings
        self.db = db
        self._sign_up_lock = threading.Lock()  # so only one account can be the first
        self._failures: dict[str, tuple[int, float]] = {}  # name -> (wrong tries, time of the last one)

    def any(self) -> bool:
        with self.db.session() as session:
            return session.scalar(select(func.count()).select_from(User)) > 0

    @property
    def open_to_new(self) -> bool:
        """The first account can always be created; the setting decides about the ones after it."""
        return self.settings.auth.allow_signup or not self.any()

    # ----- accounts ---------------------------------------------------------------

    def sign_up(self, username: str, password: str) -> tuple[dict, bool]:
        """Creates an account. Returns the person and whether theirs is the first account."""
        name = username.strip()
        folder = name.lower()
        if not _USERNAME.fullmatch(name):
            raise AuthError(
                "Use 2 to 30 letters, numbers, dots, dashes or underscores for the username, "
                "starting and ending with a letter or number."
            )
        if folder.split(".")[0] in _DEVICE_NAMES:
            raise AuthError("Windows reserves that name. Pick another one.")
        self._check_new_password(password)

        with self._sign_up_lock:
            first = not self.any()
            if not self.open_to_new:
                raise AuthError("New accounts are turned off here.", 403)
            with self.db.session() as session:
                if session.scalar(select(User.id).where(User.folder == folder)) is not None:
                    raise AuthError("That username is taken. Pick another one.", 409)
                user = User(username=name, folder=folder, password_hash=hash_password(password))
                session.add(user)
                session.flush()
                return user.to_dict(), first

    def sign_in(self, username: str, password: str) -> dict:
        folder = username.strip().lower()
        tries, last = self._failures.get(folder, (0, 0.0))
        wait = last + _WAIT_SECONDS - time.monotonic()
        if tries >= _MAX_TRIES and wait > 0:
            raise AuthError(f"Too many wrong passwords. Try again in {math.ceil(wait)} seconds.", 429)

        with self.db.session() as session:
            user = session.scalar(select(User).where(User.folder == folder))
        if user is None or not password_matches(password, user.password_hash):
            if len(self._failures) > 1000:
                self._failures.clear()  # keeps made-up names from filling the memory
            self._failures[folder] = (tries + 1, time.monotonic())
            raise AuthError("That username and password do not match.", 401)
        self._failures.pop(folder, None)
        return user.to_dict()

    def set_password(self, username: str, password: str) -> None:
        """Replaces a forgotten password and signs the person out everywhere."""
        self._check_new_password(password)
        with self.db.session() as session:
            user = session.scalar(select(User).where(User.folder == username.strip().lower()))
            if user is None:
                raise AuthError(f'There is no account named "{username}".', 404)
            user.password_hash = hash_password(password)
            session.execute(delete(SignIn).where(SignIn.user_id == user.id))

    @staticmethod
    def _check_new_password(password: str) -> None:
        if len(password) not in _PASSWORD_LENGTH:
            raise AuthError(
                f"Use a password of {_PASSWORD_LENGTH.start} to {_PASSWORD_LENGTH.stop - 1} characters."
            )

    # ----- signed-in browsers -----------------------------------------------------

    def remember(self, user_id: int) -> str:
        """Signs a browser in and returns the value for its cookie."""
        token = secrets.token_urlsafe(32)
        expires_at = utcnow() + timedelta(days=self.settings.auth.session_days)
        with self.db.session() as session:
            session.execute(delete(SignIn).where(SignIn.expires_at <= utcnow()))
            session.add(SignIn(token_hash=_token_hash(token), user_id=user_id, expires_at=expires_at))
        return token

    def who(self, token: str | None) -> dict | None:
        """The person a cookie belongs to, or None when it is missing, unknown or expired."""
        if not token:
            return None
        with self.db.session() as session:
            user = session.scalar(
                select(User)
                .join(SignIn, SignIn.user_id == User.id)
                .where(SignIn.token_hash == _token_hash(token), SignIn.expires_at > utcnow())
            )
            return user.to_dict() if user else None

    def forget(self, token: str | None) -> None:
        if token:
            with self.db.session() as session:
                session.execute(delete(SignIn).where(SignIn.token_hash == _token_hash(token)))
