import logging
import threading
import time
from datetime import datetime
from pathlib import Path
from contextlib import nullcontext
from typing import Dict, Iterator, Optional, Tuple
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.config import settings
from app.services.file_service import FileService, file_service
from app.services.writing_activity_service import WritingActivityService

logger = logging.getLogger(__name__)

FileSignature = Tuple[int, int]


class ChapterFileWatcher:
    """Poll chapter files and snapshot external writes after a short debounce."""

    def __init__(
        self,
        service: FileService = file_service,
        poll_interval: float = 1.0,
        debounce_seconds: float = 2.0,
    ):
        self.file_service = service
        self.poll_interval = max(float(poll_interval), 0.1)
        self.debounce_seconds = max(float(debounce_seconds), 0.0)
        self._known: Dict[Path, FileSignature] = {}
        self._word_counts: Dict[Path, int] = {}
        self._pending: Dict[Path, float] = {}
        self._pending_before_words: Dict[Path, int] = {}
        self._stop_event = threading.Event()
        self._thread: Optional[threading.Thread] = None

    def _scan_files(self) -> Dict[Path, FileSignature]:
        files: Dict[Path, FileSignature] = {}
        for repo_path in self._repo_paths():
            for novel_path in repo_path.iterdir():
                chapters_path = novel_path / "chapters"
                if not novel_path.is_dir() or not chapters_path.is_dir():
                    continue
                for pattern in ("*.txt", "*.md"):
                    for chapter_path in chapters_path.glob(pattern):
                        try:
                            stat = chapter_path.stat()
                            files[chapter_path.resolve()] = (stat.st_mtime_ns, stat.st_size)
                        except OSError:
                            continue
        return files

    def _repo_paths(self) -> Iterator[Path]:
        base_path = self.file_service.base_novel_repo_path
        if base_path.exists():
            yield base_path
        users_path = base_path / "users"
        if not users_path.is_dir():
            return
        for user_path in users_path.iterdir():
            user_repo_path = user_path / "novel_repo"
            if user_repo_path.is_dir():
                yield user_repo_path

    def prime(self) -> None:
        self._known = self._scan_files()
        self._word_counts = {
            chapter_path: self._read_word_count(chapter_path)
            for chapter_path in self._known
        }
        self._pending.clear()
        self._pending_before_words.clear()
        for chapter_path in self._known:
            self._snapshot(
                chapter_path,
                version_type="baseline",
                track_for_stats=self._modified_today(chapter_path),
            )

    def _read_word_count(self, chapter_path: Path) -> int:
        try:
            return WritingActivityService.count_words(chapter_path.read_text(encoding="utf-8"))
        except (OSError, UnicodeDecodeError):
            return 0

    def _record_activity(self, chapter_path: Path, before_words: int, after_words: int, source: str) -> None:
        context = self._chapter_context(chapter_path)
        if not context:
            return
        user_folder, novel_id = context
        scope = self.file_service.user_folder_scope(user_folder) if user_folder else nullcontext()
        with scope:
            WritingActivityService(self.file_service).append_event(
                novel_id,
                f"chapters/{chapter_path.name}",
                before_words,
                after_words,
                source,
            )

    def _modified_today(self, chapter_path: Path) -> bool:
        try:
            timezone = ZoneInfo("Asia/Shanghai")
        except ZoneInfoNotFoundError:
            timezone = datetime.now().astimezone().tzinfo
        try:
            modified_at = datetime.fromtimestamp(chapter_path.stat().st_mtime, timezone)
            return modified_at.date() == datetime.now(timezone).date()
        except OSError:
            return False

    def _snapshot(
        self,
        chapter_path: Path,
        version_type: str = "external",
        track_for_stats: bool = True,
    ) -> str:
        context = self._chapter_context(chapter_path)
        if not context:
            return ""
        user_folder, novel_id = context
        scope = self.file_service.user_folder_scope(user_folder) if user_folder else nullcontext()
        with scope:
            return self.file_service.create_version_snapshot_if_changed(
                novel_id,
                chapter_path,
                version_type=version_type,
                track_for_stats=track_for_stats,
            )

    def _chapter_context(self, chapter_path: Path) -> Optional[Tuple[Optional[str], str]]:
        try:
            relative = chapter_path.relative_to(self.file_service.base_novel_repo_path)
        except ValueError:
            return None
        if len(relative.parts) == 3 and relative.parts[1] == "chapters":
            return None, relative.parts[0]
        if (
            len(relative.parts) == 6
            and relative.parts[0] == "users"
            and relative.parts[2] == "novel_repo"
            and relative.parts[4] == "chapters"
        ):
            return relative.parts[1], relative.parts[3]
        return None

    def scan_once(self, force_pending: bool = False) -> int:
        now = time.monotonic()
        current = self._scan_files()

        for path, signature in current.items():
            if self._known.get(path) != signature:
                if self.file_service.consume_versionless_write(path, signature):
                    self._pending.pop(path, None)
                    self._pending_before_words.pop(path, None)
                    continue
                self._pending_before_words.setdefault(path, self._word_counts.get(path, 0))
                self._pending[path] = now

        for path in set(self._known) - set(current):
            self._pending.pop(path, None)
            self._pending_before_words.pop(path, None)
            if self.file_service.consume_versionless_delete(path):
                continue
            context = self._chapter_context(path)
            if not context:
                continue
            user_folder, novel_id = context
            scope = self.file_service.user_folder_scope(user_folder) if user_folder else nullcontext()
            with scope:
                if not (self.file_service.novel_repo_path / novel_id).is_dir():
                    continue
            self._record_activity(path, self._word_counts.get(path, 0), 0, "direct_delete")

        for path in list(self._pending):
            if path not in current:
                self._pending.pop(path, None)
                self._pending_before_words.pop(path, None)
                continue
            if not force_pending and now - self._pending[path] < self.debounce_seconds:
                continue
            after_words = self._read_word_count(path)
            self._record_activity(
                path,
                self._pending_before_words.get(path, self._word_counts.get(path, 0)),
                after_words,
                "direct_write",
            )
            self._snapshot(path)
            self._pending.pop(path, None)
            self._pending_before_words.pop(path, None)

        self._known = current
        self._word_counts = {
            chapter_path: self._read_word_count(chapter_path)
            for chapter_path in current
        }
        return len(self._pending)

    def _run(self) -> None:
        self.prime()
        while not self._stop_event.wait(self.poll_interval):
            try:
                self.scan_once()
            except Exception:
                logger.exception("Chapter file watcher scan failed")

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop_event.clear()
        self._thread = threading.Thread(
            target=self._run,
            name="chapter-file-watcher",
            daemon=True,
        )
        self._thread.start()
        logger.info("Chapter file watcher started")

    def stop(self) -> None:
        self._stop_event.set()
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=max(self.poll_interval * 2, 1.0))
        self._thread = None
        logger.info("Chapter file watcher stopped")


chapter_file_watcher = ChapterFileWatcher(
    poll_interval=settings.CHAPTER_FILE_WATCHER_POLL_INTERVAL,
    debounce_seconds=settings.CHAPTER_FILE_WATCHER_DEBOUNCE_SECONDS,
)
