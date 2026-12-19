"""JSON API for OLM MSG.

The server is a blind relay: it stores public Olm keys, one-time prekeys,
ciphertext and an encrypted account backup. It never sees plaintext
messages, private keys, passwords or the client-side KDF key.
"""

from __future__ import annotations

import json
import queue
import sqlite3
from typing import Optional

from flask import (
    Blueprint,
    Response,
    current_app,
    g,
    jsonify,
    request,
    stream_with_context,
)

from db import connect, get_db
from security import (
    CSRF_VALUE,
    DUMMY_PASSWORD_HASH,
    LOGIN_WINDOW,
    MAX_CIPHERTEXT,
    USERNAME_RE,
    account_bundle,
    availability_limiter,
    b64decode,
    bundle_limiter,
    clear_session_cookie,
    client_ip,
    code_variants,
    create_session,
    csrf_protected,
    fingerprint,
    hash_password,
    is_key,
    json_error,
    load_identity,
    login_allowed,
    login_required,
    lookup_limiter,
    normalize_code,
    now,
    public_user,
    record_attempt,
    register_limiter,
    set_session_cookie,
    to_ms,
    unique_code,
    verify_password,
)
from sse import broker, heartbeat_frame

bp = Blueprint("api", __name__, url_prefix="/api")

PREKEY_TARGET = 20
PREKEY_MAX = 100
ONLINE_SECONDS = 90


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------


def _body() -> Optional[dict]:
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else None


def _rate_limited(message: str, retry_after: int):
    """429 response with Retry-After so clients can wait the right time."""
    response, status = json_error("rate_limited", message, 429)
    response.headers["Retry-After"] = str(max(1, int(retry_after)))
    return response, status


def _active_device(db, user_id: int):
    return db.execute(
        """
        SELECT * FROM devices
        WHERE user_id = ? AND status = 'active'
        ORDER BY id DESC LIMIT 1
        """,
        (user_id,),
    ).fetchone()


def _online(device) -> bool:
    return bool(device and device["last_seen_at"] and now() - device["last_seen_at"] < ONLINE_SECONDS)


def _peer_bundle(device) -> dict:
    return {
        "deviceId": device["id"],
        "name": device["name"],
        "identity": {
            "curve25519": device["curve25519_key"],
            "ed25519": device["ed25519_key"],
        },
        "fingerprint": fingerprint(device["ed25519_key"]),
    }


def _consume_prekey(db, device_id: int):
    row = db.execute(
        """
        SELECT * FROM prekeys
        WHERE device_id = ? AND consumed_at IS NULL
        ORDER BY id LIMIT 1
        """,
        (device_id,),
    ).fetchone()
    if row is None:
        return None
    db.execute(
        "UPDATE prekeys SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL",
        (now(), row["id"]),
    )
    return row


def _prekey_count(db, device_id: int) -> int:
    row = db.execute(
        """
        SELECT COUNT(*) FROM prekeys
        WHERE device_id = ? AND consumed_at IS NULL
        """,
        (device_id,),
    ).fetchone()
    return int(row[0])


def _dialog_for_user(db, dialog_id: int, user_id: int):
    return db.execute(
        """
        SELECT * FROM dialogs
        WHERE id = ? AND (user_a = ? OR user_b = ?)
        """,
        (dialog_id, user_id, user_id),
    ).fetchone()


def _peers(dialog, user_id: int) -> list[int]:
    return [dialog["user_a"], dialog["user_b"]]


def _last_message(db, dialog_id: int):
    return db.execute(
        """
        SELECT * FROM messages
        WHERE dialog_id = ?
        ORDER BY id DESC LIMIT 1
        """,
        (dialog_id,),
    ).fetchone()


def _unread_count(db, dialog_id: int, user_id: int) -> int:
    row = db.execute(
        """
        SELECT COUNT(*) FROM messages
        WHERE dialog_id = ? AND sender_id != ? AND read_at IS NULL
        """,
        (dialog_id, user_id),
    ).fetchone()
    return int(row[0])


def _message_view(db, row, me_id: int) -> dict:
    device = db.execute(
        "SELECT * FROM devices WHERE id = ?", (row["sender_device_id"],)
    ).fetchone()
    return {
        "id": row["id"],
        "dialogId": row["dialog_id"],
        "senderId": row["sender_id"],
        "senderDeviceId": row["sender_device_id"],
        "senderCurve25519": device["curve25519_key"] if device else None,
        "senderEd25519": device["ed25519_key"] if device else None,
        "type": row["message_type"],
        "ciphertext": row["ciphertext"],
        "at": to_ms(row["created_at"]),
        "deliveredAt": to_ms(row["delivered_at"]),
        "readAt": to_ms(row["read_at"]),
        "mine": row["sender_id"] == me_id,
    }


def _dialog_view(db, dialog, me_id: int) -> dict:
    peer_id = dialog["user_b"] if dialog["user_a"] == me_id else dialog["user_a"]
    user = db.execute("SELECT * FROM users WHERE id = ?", (peer_id,)).fetchone()
    device = _active_device(db, peer_id)
    last = _last_message(db, dialog["id"])
    return {
        "id": dialog["id"],
        "user": public_user(user, device, online=_online(device)),
        "unread": _unread_count(db, dialog["id"], me_id),
        "lastMessage": _message_view(db, last, me_id) if last else None,
        "createdAt": to_ms(dialog["created_at"]),
    }


def _touch_device(db, user_id: int) -> None:
    db.execute(
        """
        UPDATE devices SET last_seen_at = ?
        WHERE user_id = ? AND status = 'active'
        """,
        (now(), user_id),
    )


def _revoke_sessions(db, user_id: int, *, keep: Optional[str] = None) -> int:
    if keep:
        cursor = db.execute(
            """
            UPDATE sessions SET revoked_at = ?
            WHERE user_id = ? AND revoked_at IS NULL AND id != ?
            """,
            (now(), user_id, keep),
        )
    else:
        cursor = db.execute(
            """
            UPDATE sessions SET revoked_at = ?
            WHERE user_id = ? AND revoked_at IS NULL
            """,
            (now(), user_id),
        )
    return cursor.rowcount


def _session_alive(database, session_id: str) -> bool:
    row = database.execute(
        """
        SELECT 1 FROM sessions
        WHERE id = ? AND revoked_at IS NULL AND expires_at > ?
        """,
        (session_id, now()),
    ).fetchone()
    return row is not None


def _set_login_cookie(response: Response, db, user_id: int, device_id: int) -> None:
    token = create_session(db, user_id, device_id, request.headers.get("User-Agent", ""))
    set_session_cookie(response, token)


def _valid_kdf(params: dict) -> bool:
    try:
        memory = int(params.get("memory"))
        iterations = int(params.get("iterations"))
        parallelism = int(params.get("parallelism"))
    except (TypeError, ValueError):
        return False
    return (
        8192 <= memory <= 262144
        and 1 <= iterations <= 10
        and 1 <= parallelism <= 4
    )


# ---------------------------------------------------------------------------
# Auth
# ---------------------------------------------------------------------------


@bp.post("/register")
@csrf_protected
def register():
    if not register_limiter.check(client_ip(), 20, 3600):
        return _rate_limited(
            "Слишком много попыток. Повторите позже.",
            register_limiter.retry_after(client_ip(), 3600),
        )

    data = _body()
    if data is None:
        return json_error("bad_request", "Ожидается JSON.", 400)

    username = str(data.get("username") or "").strip()
    password = str(data.get("password") or "")
    if not USERNAME_RE.match(username):
        return json_error(
            "invalid_username",
            "ID: 3–24 символа, латиница, цифры и подчёркивание.",
            422,
        )
    if not 12 <= len(password) <= 256:
        return json_error("weak_password", "Пароль должен содержать минимум 12 символов.", 422)

    identity = data.get("identity")
    if not isinstance(identity, dict):
        return json_error("invalid_keys", "Некорректные публичные ключи устройства.", 422)
    curve = str(identity.get("curve25519") or "")
    ed = str(identity.get("ed25519") or "")
    if not is_key(curve) or not is_key(ed):
        return json_error("invalid_keys", "Некорректные публичные ключи устройства.", 422)

    prekeys = data.get("prekeys")
    if not isinstance(prekeys, list) or not 1 <= len(prekeys) <= PREKEY_MAX:
        return json_error("invalid_prekeys", "Нужен хотя бы один one-time key.", 422)
    seen_ids: set[str] = set()
    cleaned: list[tuple[str, str]] = []
    for item in prekeys:
        if not isinstance(item, dict):
            return json_error("invalid_prekeys", "Некорректный формат prekey.", 422)
        key_id = str(item.get("key_id") or "").strip()
        key = str(item.get("key") or "")
        if not 1 <= len(key_id) <= 32 or key_id in seen_ids or not is_key(key):
            return json_error("invalid_prekeys", "Некорректный one-time key.", 422)
        seen_ids.add(key_id)
        cleaned.append((key_id, key))

    encrypted_account = str(data.get("encrypted_account") or "")
    kdf_salt = str(data.get("kdf_salt") or "")
    kdf_params = data.get("kdf_params")
    if not encrypted_account or len(encrypted_account) > 20000:
        return json_error("invalid_backup", "Отсутствует зашифрованная резервная копия.", 422)
    if not kdf_salt or len(kdf_salt) > 64:
        return json_error("invalid_backup", "Отсутствует соль KDF.", 422)
    if not isinstance(kdf_params, dict) or not _valid_kdf(kdf_params):
        return json_error("invalid_backup", "Некорректные параметры KDF.", 422)

    device_name = str(data.get("device_name") or "Браузер")[:64]
    db = get_db()
    existing = db.execute(
        "SELECT 1 FROM users WHERE username = ?", (username,)
    ).fetchone()
    if existing is not None:
        return json_error("username_taken", "Этот ID уже занят.", 409)

    timestamp = now()
    code = unique_code(db)
    try:
        cursor = db.execute(
            """
            INSERT INTO users (username, display_name, password_hash, unique_code, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (username, username, hash_password(password), code, timestamp),
        )
        user_id = cursor.lastrowid
        device_cursor = db.execute(
            """
            INSERT INTO devices
              (user_id, name, curve25519_key, ed25519_key, status,
               encrypted_account, kdf_salt, kdf_params, created_at, last_seen_at)
            VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)
            """,
            (
                user_id,
                device_name,
                curve,
                ed,
                encrypted_account,
                kdf_salt,
                json.dumps(kdf_params, separators=(",", ":")),
                timestamp,
                timestamp,
            ),
        )
        device_id = device_cursor.lastrowid
        db.executemany(
            """
            INSERT INTO prekeys (device_id, key_id, public_key, created_at)
            VALUES (?, ?, ?, ?)
            """,
            [(device_id, key_id, key, timestamp) for key_id, key in cleaned],
        )
        device = db.execute("SELECT * FROM devices WHERE id = ?", (device_id,)).fetchone()
        user = db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        response = jsonify(
            {
                "user": public_user(user, device, online=True, include_code=True),
                "code": code,
                "fingerprint": fingerprint(ed),
                "account": account_bundle(device),
            }
        )
        _set_login_cookie(response, db, user_id, device_id)
        db.commit()
    except sqlite3.IntegrityError:
        db.rollback()
        return json_error("username_taken", "Этот ID уже занят.", 409)
    return response, 201


def _login_result(db, user, device) -> Response:
    timestamp = now()
    db.execute(
        "UPDATE devices SET last_seen_at = ? WHERE id = ?",
        (timestamp, device["id"]),
    )
    old_sessions = [
        row["id"]
        for row in db.execute(
            "SELECT id FROM sessions WHERE user_id = ? AND revoked_at IS NULL",
            (user["id"],),
        ).fetchall()
    ]
    revoked = _revoke_sessions(db, user["id"])
    response = jsonify(
        {
            "user": public_user(user, device, online=True, include_code=True),
            "account": account_bundle(device),
            "prekeys": _prekey_count(db, device["id"]),
            "revokedSessions": revoked,
        }
    )
    _set_login_cookie(response, db, user["id"], device["id"])
    db.commit()
    if old_sessions:
        broker.publish_to_sessions(
            user["id"],
            old_sessions,
            "session_revoked",
            {"reason": "Другой сеанс вошёл в аккаунт."},
        )
    return response


@bp.post("/login")
@csrf_protected
def login():
    data = _body()
    if data is None:
        return json_error("bad_request", "Ожидается JSON.", 400)

    username = str(data.get("username") or "").strip()
    password = str(data.get("password") or "")
    ip = client_ip()
    db = get_db()

    if not login_allowed(db, username, ip):
        return _rate_limited(
            "Слишком много попыток входа. Подождите 15 минут.", LOGIN_WINDOW
        )

    user = db.execute(
        "SELECT * FROM users WHERE username = ?", (username,)
    ).fetchone()
    password_hash = user["password_hash"] if user is not None else DUMMY_PASSWORD_HASH
    password_ok = verify_password(password_hash, password)
    if user is None or not password_ok:
        record_attempt(db, username, ip, False)
        db.commit()
        return json_error(
            "bad_credentials", "Неверный ID или пароль.", 401
        )

    device = _active_device(db, user["id"])
    if device is None or not device["encrypted_account"]:
        return json_error("no_device", "Активное устройство не найдено.", 409)

    record_attempt(db, username, ip, True)
    return _login_result(db, user, device)


@bp.post("/recovery")
@csrf_protected
def recovery():
    data = _body()
    if data is None:
        return json_error("bad_request", "Ожидается JSON.", 400)

    code = normalize_code(data.get("code"))
    password = str(data.get("password") or "")
    ip = client_ip()
    db = get_db()

    if len(code) != 6:
        return json_error("invalid_code", "Код состоит из 6 символов, например K7-2M9Q.", 422)
    if not login_allowed(db, f"code:{code}", ip):
        return _rate_limited(
            "Слишком много попыток. Подождите 15 минут.", LOGIN_WINDOW
        )

    user = db.execute(
        "SELECT * FROM users WHERE unique_code IN (?, ?)", code_variants(code)
    ).fetchone()
    password_hash = user["password_hash"] if user is not None else DUMMY_PASSWORD_HASH
    password_ok = verify_password(password_hash, password)
    if user is None or not password_ok:
        record_attempt(db, f"code:{code}", ip, False)
        db.commit()
        return json_error("bad_credentials", "Неверный код или пароль резервной копии.", 401)

    device = _active_device(db, user["id"])
    if device is None or not device["encrypted_account"]:
        return json_error("no_device", "Резервная копия не найдена.", 409)

    record_attempt(db, f"code:{code}", ip, True)
    result = _login_result(db, user, device)
    payload = result.get_json()
    payload["restoredPrekeys"] = _prekey_count(db, device["id"])
    payload["historyRestored"] = False
    result.set_data(json.dumps(payload, ensure_ascii=False))
    return result


@bp.post("/logout")
@csrf_protected
@login_required
def logout():
    db = get_db()
    db.execute(
        "UPDATE sessions SET revoked_at = ? WHERE id = ?",
        (now(), g.session["id"]),
    )
    db.commit()
    response = jsonify({"ok": True})
    clear_session_cookie(response)
    return response


@bp.get("/me")
@login_required
def me():
    db = get_db()
    device = _active_device(db, g.user["id"])
    return jsonify(
        {
            "user": public_user(g.user, device, online=True, include_code=True),
            "account": account_bundle(device) if device else None,
        }
    )


@bp.get("/session")
def session_state():
    """Public probe that avoids a noisy 401 on a fresh browser."""
    db = get_db()
    if not load_identity(db):
        return jsonify({"authenticated": False, "user": None})
    device = _active_device(db, g.user["id"])
    return jsonify(
        {
            "authenticated": True,
            "user": public_user(g.user, device, online=True, include_code=True),
        }
    )


@bp.get("/username-available")
def username_available():
    ip = client_ip()
    if not availability_limiter.check(ip, 60, 60):
        return _rate_limited(
            "Слишком частые проверки ID. Подождите минуту.",
            availability_limiter.retry_after(ip, 60),
        )
    username = str(request.args.get("username") or "").strip()
    if not USERNAME_RE.match(username):
        return jsonify({"available": False, "reason": "format"})
    row = get_db().execute(
        "SELECT 1 FROM users WHERE username = ?", (username,)
    ).fetchone()
    return jsonify({"available": row is None})


@bp.post("/profile")
@csrf_protected
@login_required
def update_profile():
    data = _body() or {}
    name = str(data.get("name") or "").strip()
    if not 2 <= len(name) <= 40:
        return json_error("invalid_name", "Имя: от 2 до 40 символов.", 422)
    db = get_db()
    db.execute("UPDATE users SET display_name = ? WHERE id = ?", (name, g.user["id"]))
    db.commit()
    g.user["display_name"] = name
    device = _active_device(db, g.user["id"])
    return jsonify({"user": public_user(g.user, device, online=True, include_code=True)})


@bp.post("/code/regenerate")
@csrf_protected
@login_required
def regenerate_code():
    db = get_db()
    for _ in range(10):
        code = unique_code(db)
        try:
            db.execute(
                "UPDATE users SET unique_code = ? WHERE id = ?",
                (code, g.user["id"]),
            )
            db.commit()
            return jsonify({"code": code})
        except sqlite3.IntegrityError:
            db.rollback()
    return json_error("code_failed", "Не удалось обновить код.", 500)


@bp.get("/account/backup")
@login_required
def account_backup():
    """Return the encrypted account backup for portable storage.

    The payload contains only ciphertext plus the public KDF parameters.
    It can be imported into another OLM MSG instance, but never reveals
    private keys without the account password.
    """
    db = get_db()
    device = _active_device(db, g.user["id"])
    if device is None or not device["encrypted_account"]:
        return json_error("no_device", "Резервная копия не найдена.", 409)
    return jsonify(
        {
            "format": "olm-msg-encrypted-account",
            "version": 1,
            "username": g.user["username"],
            "code": g.user["unique_code"],
            "exportedAt": to_ms(now()),
            "account": account_bundle(device),
        }
    )


@bp.get("/sessions")
@login_required
def list_sessions():
    db = get_db()
    rows = db.execute(
        """
        SELECT * FROM sessions
        WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
        ORDER BY created_at DESC
        """,
        (g.user["id"], now()),
    ).fetchall()
    device = _active_device(db, g.user["id"])
    return jsonify(
        {
            "sessions": [
                {
                    "id": row["id"][:12],
                    "device": (row["user_agent"] or "")[:80] or (device["name"] if device else "Устройство"),
                    "location": "устройство",
                    "current": row["id"] == g.session["id"],
                    "lastSeen": to_ms(row["last_seen_at"]),
                    "createdAt": to_ms(row["created_at"]),
                }
                for row in rows
            ]
        }
    )


@bp.post("/sessions/revoke-all")
@csrf_protected
@login_required
def revoke_other_sessions():
    db = get_db()
    revoked = _revoke_sessions(db, g.user["id"], keep=g.session["id"])
    db.commit()
    return jsonify({"ok": True, "revoked": revoked})


@bp.post("/password/change")
@csrf_protected
@login_required
def change_password():
    data = _body() or {}
    old_password = str(data.get("old_password") or "")
    new_password = str(data.get("new_password") or "")
    encrypted_account = str(data.get("encrypted_account") or "")
    kdf_salt = str(data.get("kdf_salt") or "")
    kdf_params = data.get("kdf_params")

    if not verify_password(g.user["password_hash"], old_password):
        return json_error("bad_password", "Текущий пароль неверен.", 401)
    if not 12 <= len(new_password) <= 256:
        return json_error("weak_password", "Новый пароль должен содержать минимум 12 символов.", 422)
    if new_password == old_password:
        return json_error("same_password", "Новый пароль совпадает с текущим.", 422)
    if not encrypted_account or len(encrypted_account) > 20000:
        return json_error("invalid_backup", "Некорректная резервная копия.", 422)
    if not kdf_salt or not isinstance(kdf_params, dict) or not _valid_kdf(kdf_params):
        return json_error("invalid_backup", "Некорректные параметры KDF.", 422)

    db = get_db()
    device = _active_device(db, g.user["id"])
    if device is None:
        return json_error("no_device", "Активное устройство не найдено.", 409)

    db.execute(
        "UPDATE users SET password_hash = ? WHERE id = ?",
        (hash_password(new_password), g.user["id"]),
    )
    db.execute(
        """
        UPDATE devices
        SET encrypted_account = ?, kdf_salt = ?, kdf_params = ?
        WHERE id = ?
        """,
        (
            encrypted_account,
            kdf_salt,
            json.dumps(kdf_params, separators=(",", ":")),
            device["id"],
        ),
    )
    old_sessions = [
        row["id"]
        for row in db.execute(
            """
            SELECT id FROM sessions
            WHERE user_id = ? AND revoked_at IS NULL AND id != ?
            """,
            (g.user["id"], g.session["id"]),
        ).fetchall()
    ]
    revoked = _revoke_sessions(db, g.user["id"], keep=g.session["id"])
    db.commit()
    if old_sessions:
        broker.publish_to_sessions(
            g.user["id"],
            old_sessions,
            "session_revoked",
            {"reason": "Пароль изменён на другом устройстве."},
        )
    return jsonify({"ok": True})


@bp.delete("/account")
@csrf_protected
@login_required
def delete_account():
    db = get_db()
    user_id = g.user["id"]
    username = g.user["username"]

    peer_ids = {
        row["user_b"] if row["user_a"] == user_id else row["user_a"]
        for row in db.execute(
            "SELECT user_a, user_b FROM dialogs WHERE user_a = ? OR user_b = ?",
            (user_id, user_id),
        ).fetchall()
    }
    other_sessions = [
        row["id"]
        for row in db.execute(
            "SELECT id FROM sessions WHERE user_id = ? AND id != ?",
            (user_id, g.session["id"]),
        ).fetchall()
    ]

    # Delete in dependency order so the operation also works on databases
    # created before the cascade rules were tightened.
    db.execute(
        """
        DELETE FROM messages
        WHERE sender_id = ?
           OR dialog_id IN (
                SELECT id FROM dialogs WHERE user_a = ? OR user_b = ?
           )
        """,
        (user_id, user_id, user_id),
    )
    db.execute(
        "DELETE FROM dialogs WHERE user_a = ? OR user_b = ?",
        (user_id, user_id),
    )
    db.execute(
        """
        DELETE FROM prekeys
        WHERE device_id IN (SELECT id FROM devices WHERE user_id = ?)
        """,
        (user_id,),
    )
    db.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
    db.execute("DELETE FROM devices WHERE user_id = ?", (user_id,))
    db.execute("DELETE FROM login_attempts WHERE username = ?", (username.lower(),))
    db.execute("DELETE FROM users WHERE id = ?", (user_id,))
    db.commit()

    # The current browser signs itself out after the response; only other
    # live sessions of this account need the revocation event.
    if other_sessions:
        broker.publish_to_sessions(
            user_id,
            other_sessions,
            "session_revoked",
            {"reason": "Аккаунт удалён."},
        )
    if peer_ids:
        broker.publish(peer_ids, "resync", {"reason": "Собеседник удалил аккаунт."})
    response = jsonify({"ok": True})
    clear_session_cookie(response)
    return response


# ---------------------------------------------------------------------------
# Lookup and dialogs
# ---------------------------------------------------------------------------


@bp.get("/lookup/<code>")
@login_required
def lookup(code: str):
    key = f"{g.user['id']}:{client_ip()}"
    if not lookup_limiter.check(key, 60, 60):
        return _rate_limited(
            "Слишком много поисков. Подождите минуту.",
            lookup_limiter.retry_after(key, 60),
        )
    normalized = normalize_code(code)
    if len(normalized) != 6:
        return json_error("invalid_code", "Код состоит из 6 символов, например K7-2M9Q.", 422)
    db = get_db()
    user = db.execute(
        "SELECT * FROM users WHERE unique_code IN (?, ?)", code_variants(normalized)
    ).fetchone()
    if user is None:
        return json_error("not_found", "Пользователь с таким кодом не найден.", 404)
    if user["id"] == g.user["id"]:
        return json_error("self", "Это ваш собственный код.", 422)
    device = _active_device(db, user["id"])
    return jsonify({"user": public_user(user, device, online=_online(device))})


@bp.get("/dialogs")
@login_required
def dialogs():
    db = get_db()
    rows = db.execute(
        """
        SELECT * FROM dialogs
        WHERE user_a = ? OR user_b = ?
        ORDER BY created_at DESC
        """,
        (g.user["id"], g.user["id"]),
    ).fetchall()
    views = [_dialog_view(db, row, g.user["id"]) for row in rows]
    views.sort(
        key=lambda item: (item["lastMessage"] or {}).get("at") or item["createdAt"],
        reverse=True,
    )
    return jsonify({"dialogs": views})


@bp.get("/dialogs/<int:dialog_id>")
@login_required
def dialog(dialog_id: int):
    db = get_db()
    row = _dialog_for_user(db, dialog_id, g.user["id"])
    if row is None:
        return json_error("not_found", "Диалог не найден.", 404)
    return jsonify({"dialog": _dialog_view(db, row, g.user["id"])})


@bp.post("/dialogs/start")
@csrf_protected
@login_required
def start_dialog():
    data = _body() or {}
    peer_id = data.get("user_id")
    try:
        peer_id = int(peer_id)
    except (TypeError, ValueError):
        return json_error("invalid_user", "Некорректный пользователь.", 422)

    db = get_db()
    peer = db.execute("SELECT * FROM users WHERE id = ?", (peer_id,)).fetchone()
    if peer is None:
        return json_error("not_found", "Пользователь не найден.", 404)
    if peer_id == g.user["id"]:
        return json_error("self", "Нельзя начать диалог с собой.", 422)
    device = _active_device(db, peer_id)
    if device is None:
        return json_error("no_device", "У собеседника нет активного устройства.", 409)

    low, high = sorted((g.user["id"], peer_id))
    row = db.execute(
        "SELECT * FROM dialogs WHERE user_a = ? AND user_b = ?", (low, high)
    ).fetchone()
    if row is None:
        db.execute(
            "INSERT INTO dialogs (user_a, user_b, created_at) VALUES (?, ?, ?)",
            (low, high, now()),
        )
        row = db.execute(
            "SELECT * FROM dialogs WHERE user_a = ? AND user_b = ?", (low, high)
        ).fetchone()

    bundle = None
    if data.get("include_bundle"):
        prekey = _consume_prekey(db, device["id"])
        bundle = _peer_bundle(device)
        bundle["prekey"] = (
            {"key_id": prekey["key_id"], "key": prekey["public_key"]}
            if prekey
            else None
        )
    db.commit()

    view = _dialog_view(db, row, g.user["id"])
    return jsonify({"dialog": view, "bundle": bundle}), 201 if bundle else 200


@bp.post("/dialogs/<int:dialog_id>/bundle")
@csrf_protected
@login_required
def dialog_bundle(dialog_id: int):
    key = f"{g.user['id']}"
    if not bundle_limiter.check(key, 120, 60):
        return _rate_limited(
            "Слишком много запросов ключей.",
            bundle_limiter.retry_after(key, 60),
        )
    db = get_db()
    row = _dialog_for_user(db, dialog_id, g.user["id"])
    if row is None:
        return json_error("not_found", "Диалог не найден.", 404)
    peer_id = row["user_b"] if row["user_a"] == g.user["id"] else row["user_a"]
    device = _active_device(db, peer_id)
    if device is None:
        return json_error("no_device", "У собеседника нет активного устройства.", 409)
    prekey = _consume_prekey(db, device["id"])
    if prekey is None:
        db.commit()
        return json_error(
            "no_prekeys",
            "У собеседника закончились one-time keys. Попросите открыть приложение.",
            409,
        )
    bundle = _peer_bundle(device)
    bundle["prekey"] = {"key_id": prekey["key_id"], "key": prekey["public_key"]}
    db.commit()
    return jsonify({"bundle": bundle})


@bp.get("/dialogs/<int:dialog_id>/messages")
@login_required
def messages(dialog_id: int):
    db = get_db()
    row = _dialog_for_user(db, dialog_id, g.user["id"])
    if row is None:
        return json_error("not_found", "Диалог не найден.", 404)

    try:
        limit = min(max(int(request.args.get("limit", 50)), 1), 100)
    except ValueError:
        limit = 50
    before = request.args.get("before")
    params: list = [dialog_id]
    clause = ""
    if before:
        try:
            clause = " AND id < ?"
            params.append(int(before))
        except ValueError:
            return json_error("invalid_before", "Некорректный параметр before.", 422)
    params.append(limit + 1)
    rows = db.execute(
        f"""
        SELECT * FROM messages
        WHERE dialog_id = ?{clause}
        ORDER BY id DESC LIMIT ?
        """,
        params,
    ).fetchall()
    has_more = len(rows) > limit
    rows = list(reversed(rows[:limit]))
    return jsonify(
        {
            "messages": [_message_view(db, item, g.user["id"]) for item in rows],
            "hasMore": has_more,
        }
    )


@bp.post("/dialogs/<int:dialog_id>/messages")
@csrf_protected
@login_required
def send_message(dialog_id: int):
    data = _body() or {}
    client_msg_id = str(data.get("client_msg_id") or "").strip()
    message_type = data.get("type")
    ciphertext = str(data.get("ciphertext") or "")
    if not 1 <= len(client_msg_id) <= 64:
        return json_error("invalid_id", "Некорректный идентификатор сообщения.", 422)
    if message_type not in (0, 1):
        return json_error("invalid_type", "Тип сообщения: 0 или 1.", 422)
    if not 1 <= len(ciphertext) <= MAX_CIPHERTEXT:
        return json_error("too_long", "Шифротекст слишком длинный.", 422)

    db = get_db()
    dialog_row = _dialog_for_user(db, dialog_id, g.user["id"])
    if dialog_row is None:
        return json_error("not_found", "Диалог не найден.", 404)
    device = _active_device(db, g.user["id"])
    if device is None:
        return json_error("no_device", "Активное устройство не найдено.", 409)

    existing = db.execute(
        """
        SELECT * FROM messages
        WHERE sender_id = ? AND client_msg_id = ?
        """,
        (g.user["id"], client_msg_id),
    ).fetchone()
    if existing is not None:
        return jsonify({"message": _message_view(db, existing, g.user["id"])})

    try:
        cursor = db.execute(
            """
            INSERT INTO messages
              (dialog_id, sender_id, sender_device_id, client_msg_id,
               message_type, ciphertext, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                dialog_id,
                g.user["id"],
                device["id"],
                client_msg_id,
                int(message_type),
                ciphertext,
                now(),
            ),
        )
        db.commit()
    except sqlite3.IntegrityError:
        db.rollback()
        existing = db.execute(
            "SELECT * FROM messages WHERE sender_id = ? AND client_msg_id = ?",
            (g.user["id"], client_msg_id),
        ).fetchone()
        if existing is None:
            return json_error("duplicate", "Сообщение уже отправлено.", 409)
        return jsonify({"message": _message_view(db, existing, g.user["id"])})

    row = db.execute("SELECT * FROM messages WHERE id = ?", (cursor.lastrowid,)).fetchone()
    view = _message_view(db, row, g.user["id"])
    peer_id = dialog_row["user_b"] if dialog_row["user_a"] == g.user["id"] else dialog_row["user_a"]
    broker.publish([peer_id], "message", _message_view(db, row, peer_id))
    return jsonify({"message": view}), 201


@bp.post("/messages/<int:message_id>/ack")
@csrf_protected
@login_required
def ack_message(message_id: int):
    data = _body() or {}
    status = data.get("status")
    if not isinstance(status, str) or status not in {"delivered", "read"}:
        return json_error("invalid_status", "Статус: delivered или read.", 422)

    db = get_db()
    row = db.execute("SELECT * FROM messages WHERE id = ?", (message_id,)).fetchone()
    if row is None:
        return json_error("not_found", "Сообщение не найдено.", 404)
    dialog_row = _dialog_for_user(db, row["dialog_id"], g.user["id"])
    if dialog_row is None:
        return json_error("not_found", "Сообщение не найдено.", 404)
    if row["sender_id"] == g.user["id"]:
        return json_error("forbidden", "Нельзя подтверждать своё сообщение.", 403)

    column = "read_at" if status == "read" else "delivered_at"
    db.execute(
        f"UPDATE messages SET {column} = COALESCE({column}, ?) WHERE id = ?",
        (now(), message_id),
    )
    db.commit()
    updated = db.execute("SELECT * FROM messages WHERE id = ?", (message_id,)).fetchone()
    broker.publish(
        [row["sender_id"]],
        "receipt",
        {
            "messageId": message_id,
            "dialogId": row["dialog_id"],
            "status": status,
            "at": to_ms(updated[column]),
        },
    )
    return jsonify({"ok": True})


@bp.post("/dialogs/<int:dialog_id>/read")
@csrf_protected
@login_required
def mark_read(dialog_id: int):
    db = get_db()
    row = _dialog_for_user(db, dialog_id, g.user["id"])
    if row is None:
        return json_error("not_found", "Диалог не найден.", 404)

    rows = db.execute(
        """
        SELECT id, sender_id FROM messages
        WHERE dialog_id = ? AND sender_id != ? AND read_at IS NULL
        """,
        (dialog_id, g.user["id"]),
    ).fetchall()
    if not rows:
        return jsonify({"ok": True, "updated": 0})

    timestamp = now()
    db.execute(
        """
        UPDATE messages
        SET delivered_at = COALESCE(delivered_at, ?), read_at = COALESCE(read_at, ?)
        WHERE dialog_id = ? AND sender_id != ? AND read_at IS NULL
        """,
        (timestamp, timestamp, dialog_id, g.user["id"]),
    )
    db.commit()

    by_sender: dict[int, list[int]] = {}
    for item in rows:
        by_sender.setdefault(item["sender_id"], []).append(item["id"])
    for sender_id, message_ids in by_sender.items():
        for message_id in message_ids:
            broker.publish(
                [sender_id],
                "receipt",
                {
                    "messageId": message_id,
                    "dialogId": dialog_id,
                    "status": "read",
                    "at": to_ms(timestamp),
                },
            )
    return jsonify({"ok": True, "updated": len(rows)})


# ---------------------------------------------------------------------------
# Prekeys and service
# ---------------------------------------------------------------------------


@bp.get("/prekeys/count")
@login_required
def prekey_count():
    db = get_db()
    device = _active_device(db, g.user["id"])
    if device is None:
        return json_error("no_device", "Активное устройство не найдено.", 409)
    return jsonify(
        {
            "available": _prekey_count(db, device["id"]),
            "target": PREKEY_TARGET,
            "max": PREKEY_MAX,
        }
    )


@bp.post("/prekeys")
@csrf_protected
@login_required
def add_prekeys():
    data = _body() or {}
    prekeys = data.get("prekeys")
    if not isinstance(prekeys, list) or not 1 <= len(prekeys) <= PREKEY_MAX:
        return json_error("invalid_prekeys", "Некорректный список prekeys.", 422)

    db = get_db()
    device = _active_device(db, g.user["id"])
    if device is None:
        return json_error("no_device", "Активное устройство не найдено.", 409)

    available = _prekey_count(db, device["id"])
    room = max(0, PREKEY_MAX - available)
    if room == 0:
        return jsonify({"added": 0, "available": available})

    timestamp = now()
    added = 0
    for item in prekeys[:room]:
        if not isinstance(item, dict):
            continue
        key_id = str(item.get("key_id") or "").strip()
        key = str(item.get("key") or "")
        if not 1 <= len(key_id) <= 32 or not is_key(key):
            continue
        cursor = db.execute(
            """
            INSERT OR IGNORE INTO prekeys (device_id, key_id, public_key, created_at)
            VALUES (?, ?, ?, ?)
            """,
            (device["id"], key_id, key, timestamp),
        )
        added += cursor.rowcount
    db.commit()
    return jsonify({"added": added, "available": _prekey_count(db, device["id"])})


@bp.get("/stream")
@login_required
def stream():
    user_id = g.user["id"]
    session_id = g.session["id"]
    db_path = current_app.config["DATABASE"]
    raw_last = request.headers.get("Last-Event-ID") or request.args.get("lastEventId")
    try:
        last_event_id = int(raw_last) if raw_last else None
    except ValueError:
        last_event_id = None

    channel = broker.subscribe(user_id, session_id)

    def generate():
        keepalive = connect(db_path)
        try:
            yield "retry: 3000\n\n"
            for frame in broker.replay(user_id, last_event_id, session_id):
                yield frame
            yield "event: ready\ndata: {}\n\n"
            while True:
                try:
                    yield channel.get(timeout=15)
                except queue.Empty:
                    if not _session_alive(keepalive, session_id):
                        yield (
                            "event: session_revoked\n"
                            'data: {"reason":"Сессия завершена."}\n\n'
                        )
                        break
                    yield heartbeat_frame()
        finally:
            broker.unsubscribe(user_id, channel)
            keepalive.close()

    return Response(
        stream_with_context(generate()),
        mimetype="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            # No Connection/Keep-Alive here: hop-by-hop headers are forbidden
            # in WSGI responses (PEP 3333) and Waitress rejects them.
            "X-Accel-Buffering": "no",
        },
    )


@bp.get("/version")
def version():
    return jsonify(
        {
            "version": "1.0.0",
            "build": "2026.12.03",
            "commit": "local",
            "crypto": "vodozemac 0.11.2",
            "protocol": "Olm · Double Ratchet",
            "api": "v1",
            "mode": "e2e",
        }
    )


@bp.get("/csrf")
def csrf_token():
    """Non-secret marker so the client can prove it can set headers."""
    return jsonify({"header": "X-OLM-CSRF", "value": CSRF_VALUE})
