"""Production WSGI entry point for OLM MSG (Waitress).

Run behind a TLS-terminating reverse proxy with::

    OLM_TRUST_PROXY=1 python serve.py

The dev server in ``app.py`` stays for local development only.
"""

from __future__ import annotations

import os

from waitress import serve as waitress_serve

from app import create_app

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 5000
DEFAULT_THREADS = 8
MAX_THREADS = 64
SERVER_IDENT = "OLM MSG"


def _env_int(name: str, default: int, minimum: int, maximum: int) -> int:
    """Read a bounded integer; malformed values fall back to ``default``."""
    raw = os.environ.get(name)
    if raw is None or not raw.strip():
        return default
    try:
        value = int(raw)
    except ValueError:
        return default
    return max(minimum, min(maximum, value))


def _env_flag(name: str) -> bool:
    return os.environ.get(name, "").strip().lower() in {"1", "true", "yes", "on"}


def server_options() -> dict:
    """Waitress options from the environment with safe defaults.

    Waitress strips X-Forwarded-* headers by default. When OLM_TRUST_PROXY=1
    the app enables ProxyFix and expects those headers from the single TLS
    reverse proxy, so Waitress must pass them through instead of clearing them.
    """
    host = (os.environ.get("OLM_HOST") or "").strip() or DEFAULT_HOST
    return {
        "host": host,
        "port": _env_int("OLM_PORT", DEFAULT_PORT, 1, 65535),
        "threads": _env_int("OLM_THREADS", DEFAULT_THREADS, 1, MAX_THREADS),
        "ident": SERVER_IDENT,
        "clear_untrusted_proxy_headers": not _env_flag("OLM_TRUST_PROXY"),
    }


def main() -> None:
    waitress_serve(create_app(), **server_options())


if __name__ == "__main__":
    main()
