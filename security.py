"""Authentication and request-hardening helpers.

Only public metadata is ever stored next to password hashes; private
Olm keys never reach this module. Passwords are hashed with Argon2id and
sessions are persisted as SHA-256 token digests.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import json
import math
import re
import secrets
import time
from collections import defaultdict, deque
from functools import wraps
from threading import Lock
from typing import Callable, Optional
from urllib.parse import urlsplit

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from flask import Response, g, jsonify, request

USERNAME_RE = re.compile(r"^[a-zA-Z0-9_]{3,24}$")
CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
SESSION_COOKIE = "olm_session"
SESSION_TTL = 60 * 60 * 24 * 30
CSRF_HEADER = "X-OLM-CSRF"
CSRF_VALUE = "1"
LOGIN_WINDOW = 60 * 15
LOGIN_MAX_USER = 8
LOGIN_MAX_IP = 25
MAX_CIPHERTEXT = 16 * 1024

_hasher = PasswordHasher(
    time_cost=3,
    memory_cost=64 * 1024,
    parallelism=1,
    hash_len=32,
    salt_len=16,
)

# Valid Argon2id hash with the parameters above. Verifying against it when a
# username or code does not exist keeps failure latency close to a real
# password check, so timing cannot be used to enumerate accounts.
# Fixed non-secret hash for constant-time failure parity (not a credential).
DUMMY_PASSWORD_HASH = (  # nosec B105
    "$argon2id$v=19$m=65536,t=3,p=1$flkolh/YYjexChL7bCachg$"
    "FYwWmxE8EXdPMeyca/oIyWx1l5GggkmMbTvprGq3tVg"
)


class RateLimiter:
    """Small in-process sliding window for non-persistent rate limits."""

    PRUNE_INTERVAL = 60.0
    MAX_WINDOW = 3600.0

    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()
        self._last_prune = 0.0

    def _prune(self, now: float) -> None:
        """Drop buckets whose newest hit is older than any used window."""
        if now - self._last_prune < self.PRUNE_INTERVAL:
            return
        self._last_prune = now
        stale = [
            key
            for key, bucket in self._hits.items()
            if not bucket or now - bucket[-1] > self.MAX_WINDOW
        ]
        for key in stale:
            del self._hits[key]

    def check(self, key: str, limit: int, window: float) -> bool:
        """Return True when the call is allowed, and record it."""
        now = time.monotonic()
        with self._lock:
            self._prune(now)
            bucket = self._hits[key]
            while bucket and now - bucket[0] > window:
                bucket.popleft()
            if len(bucket) >= limit:
                return False
            bucket.append(now)
            return True

    def retry_after(self, key: str, window: float) -> int:
        """Seconds until the oldest recorded hit leaves the window."""
        now = time.monotonic()
        with self._lock:
            bucket = self._hits.get(key)
            if not bucket:
                return 0
            remaining = window - (now - bucket[0])
            return max(1, math.ceil(remaining)) if remaining > 0 else 0

    def clear(self, key: str) -> None:
        """Forget a bucket, used after a successful login."""
        with self._lock:
            self._hits.pop(key, None)

    def reset(self) -> None:
        """Drop every bucket; used by tests and local reconfiguration."""
        with self._lock:
            self._hits.clear()
            self._last_prune = 0.0


availability_limiter = RateLimiter()
lookup_limiter = RateLimiter()
register_limiter = RateLimiter()
bundle_limiter = RateLimiter()


def reset_rate_limits() -> None:
    """Clear all in-process limiters (tests and manual resets)."""
    for limiter in (availability_limiter, lookup_limiter, register_limiter, bundle_limiter):
        limiter.reset()


def now() -> int:
    """Unix time in seconds."""
    return int(time.time())


def to_ms(value: Optional[int]) -> Optional[int]:
    """Convert stored seconds to the milliseconds used by the UI."""
    return None if value is None else int(value) * 1000


def hash_password(password: str) -> str:
    """Hash a password with Argon2id."""
    return _hasher.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    """Check a password, treating malformed hashes as failures."""
    try:
        return _hasher.verify(password_hash, password)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def b64decode(value: str) -> bytes:
    """Decode padded or unpadded base64, rejecting garbage."""
    text = str(value or "").strip()
    text += "=" * (-len(text) % 4)
    try:
        return base64.b64decode(text, validate=True)
    except (binascii.Error, ValueError) as error:
        raise ValueError("invalid base64") from error


def b64encode(value: bytes) -> str:
    """Unpadded base64, matching Vodozemac's encoding."""
    return base64.b64encode(value).decode("ascii").rstrip("=")


def is_key(value: str) -> bool:
    """True when the value decodes to a 32-byte Curve25519/Ed25519 key."""
    try:
        return len(b64decode(value)) == 32
    except ValueError:
        return False


def fingerprint(ed25519_key: str) -> str:
    """SHA-256 fingerprint, formatted as eight groups of four hex digits."""
    digest = hashlib.sha256(b64decode(ed25519_key)).hexdigest().upper()
    return " ".join(digest[index : index + 4] for index in range(0, 32, 4))


def new_code() -> str:
    """Generate a human-friendly XX-XXXX recovery code."""
    block = lambda size: "".join(  # noqa: E731 - short local helper
        secrets.choice(CODE_ALPHABET) for _ in range(size)
    )
    return f"{block(2)}-{block(4)}"


def normalize_code(value: str) -> str:
    """Normalize a code for comparison."""
    return re.sub(r"[^A-Z0-9]", "", str(value or "").upper())


def code_variants(normalized: str) -> tuple[str, ...]:
    """Stored spellings a normalized code may have (XX-XXXX and bare)."""
    if len(normalized) == 6:
        return (f"{normalized[:2]}-{normalized[2:]}", normalized)
    return (normalized,)


def unique_code(db) -> str:
    """Return a code that is not present yet."""
    for _ in range(50):
        candidate = new_code()
        row = db.execute(
            "SELECT 1 FROM users WHERE unique_code = ?", (candidate,)
        ).fetchone()
        if row is None:
            return candidate
    raise RuntimeError("could not allocate a unique code")


def new_session_token() -> str:
    """Random bearer token; only its digest is stored."""
    return secrets.token_urlsafe(32)


def token_digest(token: str) -> str:
    """Hex digest used as the sessions primary key."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def create_session(db, user_id: int, device_id: int, user_agent: str) -> str:
    """Persist a new session and return the raw cookie token."""
    token = new_session_token()
    timestamp = now()
    db.execute(
        """
        INSERT INTO sessions
          (id, user_id, device_id, created_at, last_seen_at, expires_at, user_agent)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (
            token_digest(token),
            user_id,
            device_id,
            timestamp,
            timestamp,
            timestamp + SESSION_TTL,
            (user_agent or "")[:255],
        ),
    )
    return token


def set_session_cookie(response: Response, token: str) -> None:
    """Attach the session cookie with strict same-site rules."""
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=SESSION_TTL,
        httponly=True,
        samesite="Strict",
        secure=request.is_secure,
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    """Remove the session cookie with the same attributes used to set it."""
    response.delete_cookie(
        SESSION_COOKIE,
        path="/",
        httponly=True,
        samesite="Strict",
        secure=request.is_secure,
    )


def current_session(db) -> Optional[dict]:
    """Resolve the cookie into a live session row, if any."""
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        return None
    row = db.execute(
        """
        SELECT * FROM sessions
        WHERE id = ? AND revoked_at IS NULL AND expires_at > ?
        """,
        (token_digest(token), now()),
    ).fetchone()
    if row is None:
        return None
    db.execute(
        "UPDATE sessions SET last_seen_at = ? WHERE id = ?", (now(), row["id"])
    )
    return dict(row)


def load_identity(db) -> bool:
    """Populate g.user/g.session for the current request."""
    session = current_session(db)
    if session is None:
        return False
    user = db.execute(
        "SELECT * FROM users WHERE id = ?", (session["user_id"],)
    ).fetchone()
    if user is None:
        return False
    g.session = session
    g.user = dict(user)
    db.execute(
        """
        UPDATE devices SET last_seen_at = ?
        WHERE user_id = ? AND status = 'active'
        """,
        (now(), user["id"]),
    )
    return True


def login_required(view: Callable) -> Callable:
    """Reject requests without a valid session cookie."""

    @wraps(view)
    def wrapped(*args, **kwargs):
        from db import get_db

        if not load_identity(get_db()):
            return jsonify(
                {"error": "unauthorized", "message": "Сессия истекла. Войдите снова."}
            ), 401
        return view(*args, **kwargs)

    return wrapped


def csrf_protected(view: Callable) -> Callable:
    """Require the custom header and a same-origin Origin when present."""

    @wraps(view)
    def wrapped(*args, **kwargs):
        if request.method in {"GET", "HEAD", "OPTIONS"}:
            return view(*args, **kwargs)
        if request.headers.get(CSRF_HEADER) != CSRF_VALUE:
            return jsonify(
                {"error": "csrf", "message": "Запрос отклонён проверкой CSRF."}
            ), 403
        origin = request.headers.get("Origin")
        if origin:
            parsed = urlsplit(origin)
            if parsed.netloc.lower() != request.host.lower():
                return jsonify(
                    {"error": "origin", "message": "Неверный источник запроса."}
                ), 403
        return view(*args, **kwargs)

    return wrapped


def client_ip() -> str:
    """Client address; ProxyFix handles X-Forwarded-For when OLM_TRUST_PROXY=1."""
    return (request.remote_addr or "unknown")[:64]


def login_allowed(db, username: str, ip: str) -> bool:
    """Check persistent failure counters for this user and address."""
    since = now() - LOGIN_WINDOW
    user_failures = db.execute(
        """
        SELECT COUNT(*) FROM login_attempts
        WHERE username = ? AND success = 0 AND attempted_at >= ?
        """,
        (username.lower(), since),
    ).fetchone()[0]
    ip_failures = db.execute(
        """
        SELECT COUNT(*) FROM login_attempts
        WHERE ip = ? AND success = 0 AND attempted_at >= ?
        """,
        (ip, since),
    ).fetchone()[0]
    return user_failures < LOGIN_MAX_USER and ip_failures < LOGIN_MAX_IP


def record_attempt(db, username: str, ip: str, success: bool) -> None:
    """Append an audit row used only for throttling."""
    key = (username or "").lower()[:64]
    timestamp = now()
    db.execute(
        """
        INSERT INTO login_attempts (username, ip, attempted_at, success)
        VALUES (?, ?, ?, ?)
        """,
        (key, ip, timestamp, 1 if success else 0),
    )
    # Rows outside the throttling window are never read again. Prune them
    # for this user and address on every write so the table stays bounded.
    stale_before = timestamp - LOGIN_WINDOW
    db.execute(
        "DELETE FROM login_attempts WHERE username = ? AND attempted_at < ?",
        (key, stale_before),
    )
    db.execute(
        "DELETE FROM login_attempts WHERE ip = ? AND attempted_at < ?",
        (ip, stale_before),
    )


def public_user(
    row, device=None, *, online: bool = False, include_code: bool = False
) -> dict:
    """Serialize a user row for the client.

    The contact/recovery code is only included for the account owner's own
    views; peer views never receive it.
    """
    payload = {
        "id": row["id"],
        "name": row["display_name"],
        "username": row["username"],
        "online": online,
        "fingerprint": fingerprint(device["ed25519_key"]) if device else None,
        "ed25519": device["ed25519_key"] if device else None,
        "device": device["name"] if device else None,
        "createdAt": to_ms(row["created_at"]),
    }
    if include_code:
        payload["code"] = row["unique_code"]
    return payload


def account_bundle(device) -> dict:
    """Fields the browser needs to decrypt its local account pickle."""
    return {
        "deviceId": device["id"],
        "identity": {
            "curve25519": device["curve25519_key"],
            "ed25519": device["ed25519_key"],
        },
        "encryptedAccount": device["encrypted_account"],
        "kdfSalt": device["kdf_salt"],
        "kdfParams": json.loads(device["kdf_params"]) if device["kdf_params"] else None,
    }


def json_error(code: str, message: str, status: int = 400):
    """Uniform error response."""
    return jsonify({"error": code, "message": message}), status
