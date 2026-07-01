import os
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.services.file_service import file_service
from app.services.writing_snapshot_service import WritingSnapshotService


def capture_status(now: datetime) -> str:
    seconds_after_midnight = now.hour * 3600 + now.minute * 60 + now.second
    return "exact" if seconds_after_midnight <= 60 else "estimated"


def capture_user_repo(user_folder: str, date_str: str, status: str) -> bool:
    with file_service.user_folder_scope(user_folder):
        stats_root = file_service.novel_repo_path / ".writing_stats"
        stats_root.mkdir(parents=True, exist_ok=True)
        lock_path = stats_root / "snapshot.lock"
        try:
            descriptor = os.open(lock_path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            os.close(descriptor)
        except FileExistsError:
            return False
        try:
            WritingSnapshotService(file_service).capture_snapshot(date_str, capture_status=status)
            return True
        finally:
            lock_path.unlink(missing_ok=True)


def main() -> int:
    timezone = ZoneInfo("Asia/Shanghai")
    now = datetime.now(timezone)
    date_str = now.strftime("%Y-%m-%d")
    status = capture_status(now)
    users_path = file_service.base_novel_repo_path / "users"
    if not users_path.is_dir():
        return 0

    failures = 0
    for user_path in users_path.iterdir():
        if not (user_path / "novel_repo").is_dir():
            continue
        if not capture_user_repo(user_path.name, date_str, status):
            failures += 1
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
