import logging
import os
import threading
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from app.services.file_service import FileService, file_service
from app.services.writing_snapshot_service import WritingSnapshotService

logger = logging.getLogger(__name__)


class WritingSnapshotScheduler:
    """Capture per-user chapter totals when the backend crosses midnight."""

    TIMEZONE = ZoneInfo("Asia/Shanghai")

    def __init__(self, service: FileService = file_service):
        self.file_service = service
        self._stop_event = threading.Event()
        self._thread = None

    def _seconds_until_next_midnight(self) -> float:
        now = datetime.now(self.TIMEZONE)
        next_midnight = (now + timedelta(days=1)).replace(
            hour=0,
            minute=0,
            second=0,
            microsecond=0,
        )
        return max((next_midnight - now).total_seconds(), 0.1)

    def _is_at_midnight(self) -> bool:
        now = datetime.now(self.TIMEZONE)
        return now.hour == 0 and now.minute == 0

    def capture_all_users(self) -> int:
        users_path = self.file_service.base_novel_repo_path / "users"
        if not users_path.is_dir():
            return 0

        captured = 0
        date_str = datetime.now(self.TIMEZONE).strftime("%Y-%m-%d")
        for user_path in users_path.iterdir():
            if not (user_path / "novel_repo").is_dir():
                continue
            with self.file_service.user_folder_scope(user_path.name):
                stats_root = self.file_service.novel_repo_path / ".writing_stats"
                stats_root.mkdir(parents=True, exist_ok=True)
                lock_path = stats_root / "snapshot.lock"
                try:
                    descriptor = os.open(lock_path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                    os.close(descriptor)
                except FileExistsError:
                    continue
                try:
                    WritingSnapshotService(self.file_service).capture_snapshot(
                        date_str,
                        capture_status="exact",
                    )
                    captured += 1
                finally:
                    lock_path.unlink(missing_ok=True)
        return captured

    def _run(self) -> None:
        while not self._stop_event.wait(self._seconds_until_next_midnight()):
            try:
                if not self._is_at_midnight():
                    logger.warning("Skipped late writing snapshot capture")
                    continue
                captured = self.capture_all_users()
                logger.info("Midnight writing snapshots captured for %s users", captured)
            except Exception:
                logger.exception("Midnight writing snapshot capture failed")

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop_event.clear()
        self._thread = threading.Thread(
            target=self._run,
            name="writing-snapshot-scheduler",
            daemon=True,
        )
        self._thread.start()
        logger.info("Writing snapshot scheduler started")

    def stop(self) -> None:
        self._stop_event.set()
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=1.0)
        self._thread = None
        logger.info("Writing snapshot scheduler stopped")


writing_snapshot_scheduler = WritingSnapshotScheduler()
