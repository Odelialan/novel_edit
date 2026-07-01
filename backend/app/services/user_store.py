import json
import os
import sqlite3
from datetime import datetime
from typing import Optional
from uuid import uuid4


class SQLiteUserStore:
    def __init__(self, database_url: str, legacy_users_file: str):
        self.db_path = self._resolve_sqlite_path(database_url)
        self.legacy_users_file = legacy_users_file
        self._ensure_parent_dir()
        self._init_schema()
        self._migrate_legacy_users_if_needed()

    def _resolve_sqlite_path(self, database_url: str) -> str:
        prefix = "sqlite:///"
        if database_url.startswith(prefix):
            return os.path.abspath(database_url[len(prefix):])
        return os.path.abspath("./novel_platform.db")

    def _ensure_parent_dir(self) -> None:
        parent = os.path.dirname(self.db_path)
        if parent:
            os.makedirs(parent, exist_ok=True)

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id TEXT PRIMARY KEY,
                    email TEXT NOT NULL UNIQUE,
                    password_hash TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    is_admin INTEGER NOT NULL DEFAULT 0
                )
                """
            )
            self._ensure_profile_columns(conn)
            conn.commit()

    def _ensure_profile_columns(self, conn: sqlite3.Connection) -> None:
        existing_columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(users)").fetchall()
        }
        profile_columns = {
            "nickname": "TEXT NOT NULL DEFAULT ''",
            "avatar_url": "TEXT NOT NULL DEFAULT ''",
            "bio": "TEXT NOT NULL DEFAULT ''",
        }
        for column_name, column_definition in profile_columns.items():
            if column_name not in existing_columns:
                conn.execute(f"ALTER TABLE users ADD COLUMN {column_name} {column_definition}")

    def _users_count(self) -> int:
        with self._connect() as conn:
            row = conn.execute("SELECT COUNT(1) AS c FROM users").fetchone()
            return int(row["c"]) if row else 0

    def _migrate_legacy_users_if_needed(self) -> None:
        if self._users_count() > 0:
            return
        if not os.path.exists(self.legacy_users_file):
            return

        try:
            with open(self.legacy_users_file, "r", encoding="utf-8") as f:
                users = json.load(f)
        except Exception:
            return

        if not isinstance(users, dict) or len(users) == 0:
            return

        with self._connect() as conn:
            for user_id, user_data in users.items():
                email = user_data.get("email")
                password_hash = user_data.get("password_hash")
                created_at = user_data.get("created_at") or datetime.utcnow().isoformat()
                is_admin = 1 if user_data.get("is_admin") else 0
                if not email or not password_hash:
                    continue
                conn.execute(
                    """
                    INSERT OR IGNORE INTO users (id, email, password_hash, created_at, is_admin)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (str(user_id), email, password_hash, created_at, is_admin),
                )
            conn.commit()

    def is_setup_required(self) -> bool:
        return self._users_count() == 0

    def create_initial_admin(self, email: str, password_hash: str) -> bool:
        if not self.is_setup_required():
            return False

        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO users (id, email, password_hash, created_at, is_admin)
                VALUES (?, ?, ?, ?, ?)
                """,
                ("admin", email, password_hash, datetime.utcnow().isoformat(), 1),
            )
            conn.commit()
        return True

    def create_user(self, email: str, password_hash: str, is_admin: bool = False) -> Optional[str]:
        user_id = str(uuid4())
        try:
            with self._connect() as conn:
                conn.execute(
                    """
                    INSERT INTO users (id, email, password_hash, created_at, is_admin)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (user_id, email, password_hash, datetime.utcnow().isoformat(), 1 if is_admin else 0),
                )
                conn.commit()
            return user_id
        except sqlite3.IntegrityError:
            return None

    def get_user_by_email(self, email: str) -> Optional[dict]:
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT id, email, password_hash, created_at, is_admin, nickname, avatar_url, bio
                FROM users
                WHERE email = ?
                """,
                (email,),
            ).fetchone()
        if not row:
            return None
        return {
            "user_id": row["id"],
            "email": row["email"],
            "password_hash": row["password_hash"],
            "created_at": row["created_at"],
            "is_admin": bool(row["is_admin"]),
            "nickname": row["nickname"] or "",
            "avatar_url": row["avatar_url"] or "",
            "bio": row["bio"] or "",
        }

    def get_user_by_id(self, user_id: str) -> Optional[dict]:
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT id, email, password_hash, created_at, is_admin, nickname, avatar_url, bio
                FROM users
                WHERE id = ?
                """,
                (user_id,),
            ).fetchone()
        if not row:
            return None
        return {
            "user_id": row["id"],
            "email": row["email"],
            "password_hash": row["password_hash"],
            "created_at": row["created_at"],
            "is_admin": bool(row["is_admin"]),
            "nickname": row["nickname"] or "",
            "avatar_url": row["avatar_url"] or "",
            "bio": row["bio"] or "",
        }

    def list_users(self) -> list[dict]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT id, email, created_at, is_admin, nickname, avatar_url, bio
                FROM users
                ORDER BY created_at ASC
                """
            ).fetchall()

        return [
            {
                "user_id": row["id"],
                "email": row["email"],
                "created_at": row["created_at"],
                "is_admin": bool(row["is_admin"]),
                "nickname": row["nickname"] or "",
                "avatar_url": row["avatar_url"] or "",
                "bio": row["bio"] or "",
            }
            for row in rows
        ]

    def update_profile(self, user_id: str, nickname: str, avatar_url: str, bio: str) -> bool:
        with self._connect() as conn:
            cursor = conn.execute(
                """
                UPDATE users
                SET nickname = ?, avatar_url = ?, bio = ?
                WHERE id = ?
                """,
                (nickname, avatar_url, bio, user_id),
            )
            conn.commit()
            return cursor.rowcount > 0

    def update_password_hash(self, user_id: str, new_hash: str) -> bool:
        with self._connect() as conn:
            cursor = conn.execute(
                "UPDATE users SET password_hash = ? WHERE id = ?",
                (new_hash, user_id),
            )
            conn.commit()
            return cursor.rowcount > 0

    def set_admin_by_email(self, email: str, is_admin: bool) -> bool:
        with self._connect() as conn:
            cursor = conn.execute(
                "UPDATE users SET is_admin = ? WHERE email = ?",
                (1 if is_admin else 0, email),
            )
            conn.commit()
            return cursor.rowcount > 0
