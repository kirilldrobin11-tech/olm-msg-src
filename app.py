"""OLM MSG application factory.

Run locally with::

    python app.py

The Flask process serves the SPA, the JSON API and the SSE stream. Storage
is SQLite in WAL mode; cryptography happens in the browser.
"""

from __future__ import annotations

import mimetypes
import os
from pathlib import Path

from flask import Flask, Response, jsonify, redirect, render_template, request
from werkzeug.middleware.proxy_fix import ProxyFix
from werkzeug.serving import WSGIRequestHandler

import db
from api import bp as api_bp
from security import json_error

BASE_DIR = Path(__file__).resolve().parent

# Windows registry mimetypes map .woff2/.ttf to application/octet-stream,
# which breaks font preload type checks. Register explicit values.
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("font/ttf", ".ttf")


class OLMRequestHandler(WSGIRequestHandler):
    """Do not disclose Werkzeug/Python versions in the Server header."""

    def version_string(self) -> str:
        return "OLM MSG"


def _env_flag(name: str) -> bool:
    return os.environ.get(name, "").strip().lower() in {"1", "true", "yes", "on"}


CSP = (
    "default-src 'self'; "
    "script-src 'self' 'wasm-unsafe-eval'; "
    "style-src 'self'; "
    "font-src 'self'; "
    "img-src 'self' data:; "
    "connect-src 'self'; "
    "worker-src 'self' blob:; "
    "object-src 'none'; "
    "base-uri 'none'; "
    "form-action 'self'; "
    "frame-ancestors 'none'"
)


def create_app() -> Flask:
    """Build the Flask application."""
    app = Flask(
        __name__,
        static_folder=str(BASE_DIR / "static"),
        template_folder=str(BASE_DIR / "templates"),
    )
    app.config.update(
        SEND_FILE_MAX_AGE_DEFAULT=3600,
        TEMPLATES_AUTO_RELOAD=True,
        MAX_CONTENT_LENGTH=64 * 1024,
        DATABASE=os.environ.get("OLM_DB", str(BASE_DIR / "olm.db")),
    )

    trust_proxy = _env_flag("OLM_TRUST_PROXY")
    force_https = _env_flag("OLM_FORCE_HTTPS")
    if trust_proxy:
        # Run behind exactly one TLS-terminating reverse proxy so that
        # request.is_secure reflects X-Forwarded-Proto and cookies get Secure.
        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)

    db.init_app(app)
    app.register_blueprint(api_bp)

    @app.before_request
    def redirect_to_https():
        """Optionally force HTTPS when the app itself terminates plain HTTP."""
        if force_https and not request.is_secure:
            url = request.url
            if url.startswith("http://"):
                url = "https://" + url[len("http://") :]
            return redirect(url, code=308)
        return None

    @app.get("/")
    def index() -> str:
        """Render the single-page shell."""
        return render_template("index.html")

    @app.get("/healthz")
    def healthz() -> Response:
        """Liveness probe used by the local runner and tests."""
        return jsonify({"status": "ok", "mode": "e2e"})

    @app.after_request
    def security_headers(response: Response) -> Response:
        """Apply conservative headers for the local deployment."""
        response.headers["Content-Security-Policy"] = CSP
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Permissions-Policy"] = (
            "camera=(), microphone=(), geolocation=(), payment=()"
        )
        response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
        response.headers["Cross-Origin-Resource-Policy"] = "same-origin"
        response.headers["X-Permitted-Cross-Domain-Policies"] = "none"
        if request.is_secure:
            response.headers["Strict-Transport-Security"] = (
                "max-age=31536000; includeSubDomains"
            )
        if request.path.startswith("/api/stream"):
            response.headers["Cache-Control"] = "no-cache, no-transform"
        elif not request.path.startswith("/static/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.errorhandler(404)
    def not_found(_error):
        if request.path.startswith("/api/"):
            return json_error("not_found", "Маршрут не найден.", 404)
        return render_template("index.html"), 404

    @app.errorhandler(413)
    def too_large(_error):
        return json_error("too_large", "Запрос слишком большой.", 413)

    @app.errorhandler(500)
    def internal_error(_error):
        if request.path.startswith("/api/"):
            return json_error("internal_error", "Внутренняя ошибка сервера.", 500)
        return "Internal Server Error", 500, {"Content-Type": "text/plain; charset=utf-8"}

    return app


app = create_app()


if __name__ == "__main__":
    app.run(
        host="127.0.0.1",
        port=5000,
        debug=False,
        threaded=True,
        request_handler=OLMRequestHandler,
    )
