"""SQLite storage for OLM MSG.

The database runs in WAL mode so a threaded Flask process can serve the
JSON API and SSE streams at the same time. Every request gets its own
connection, closed automatically by Flask.
"""

from __future__ import annotations

import sqlite3
from pathlib import Path
from typing import Optional

from flask import current_app, g

SCHEMA_VERSION = 1

SCHEMA = """
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
PRAGMA synchronous=NORMAL;
PRAGMA busy_timeout=5000;

-- AUTOINCREMENT prevents a deleted account's numeric id from being reused.
-- That matters because the in-memory SSE log is keyed by user id: replayed
-- frames must never reach a different account created later.
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  unique_code TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  curve25519_key TEXT NOT NULL,
  ed25519_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  encrypted_account TEXT,
  kdf_salt TEXT,
  kdf_params TEXT,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_devices_active
  ON devices(user_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS prekeys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  key_id TEXT NOT NULL,
  public_key TEXT NOT NULL,
  consumed_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE(device_id, key_id)
);

CREATE INDEX IF NOT EXISTS idx_prekeys_available
  ON prekeys(device_id, consumed_at);

CREATE TABLE IF NOT EXISTS dialogs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_a INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  UNIQUE(user_a, user_b),
  CHECK(user_a < user_b)
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dialog_id INTEGER NOT NULL REFERENCES dialogs(id) ON DELETE CASCADE,
  sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender_device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  client_msg_id TEXT NOT NULL,
  message_type INTEGER NOT NULL,
  ciphertext TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  delivered_at INTEGER,
  read_at INTEGER,
  UNIQUE(sender_id, client_msg_id)
);

CREATE INDEX IF NOT EXISTS idx_messages_dialog ON messages(dialog_id, id);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id INTEGER REFERENCES devices(id),
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER,
  expires_at INTEGER,
  revoked_at INTEGER,
  user_agent TEXT
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS login_attempts (
  id INTEGER PRIMARY KEY,
  username TEXT,
  ip TEXT,
  attempted_at INTEGER NOT NULL,
  success INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_login_attempts
  ON login_attempts(username, attempted_at);

CREATE INDEX IF NOT EXISTS idx_login_attempts_ip
  ON login_attempts(ip, attempted_at);
"""


def connect(path: str | Path) -> sqlite3.Connection:
    """Open a connection with the project pragmas applied."""
    connection = sqlite3.connect(str(path), timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA journal_mode=WAL")
    connection.execute("PRAGMA foreign_keys=ON")
    connection.execute("PRAGMA synchronous=NORMAL")
    connection.execute("PRAGMA busy_timeout=5000")
    return connection


def init_db(path: str | Path) -> None:
    """Create the schema when the database file is new."""
    database = connect(path)
    try:
        database.executescript(SCHEMA)
        database.execute(f"PRAGMA user_version={SCHEMA_VERSION}")
        database.commit()
    finally:
        database.close()


def init_app(app) -> None:
    """Register the request-scoped connection lifecycle."""
    init_db(app.config["DATABASE"])
    app.teardown_appcontext(close_db)


def get_db() -> sqlite3.Connection:
    """Return the connection bound to the current request."""
    if "db" not in g:
        g.db = connect(current_app.config["DATABASE"])
    return g.db


def close_db(_error: Optional[BaseException] = None) -> None:
    """Close the request connection, if one was opened."""
    database = g.pop("db", None)
    if database is not None:
        database.close()
