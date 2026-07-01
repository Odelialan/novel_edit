import json
import os
import re
import threading
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from typing import Iterable, Optional, Set
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.services.file_service import FileService, file_service
from app.utils.safe_io import atomic_write_text, safe_resolve


class WritingActivityService:
    """Append-only chapter change log used for live stats and recovery."""

    TIMEZONE = "Asia/Shanghai"
    SCHEMA_VERSION = 1
    _append_lock = threading.RLock()

    def __init__(self, service: FileService = file_service):
        self.file_service = service

    def _timezone(self):
        try:
            return ZoneInfo(self.TIMEZONE)
        except ZoneInfoNotFoundError:
            return datetime.now().astimezone().tzinfo

    @staticmethod
    def count_words(text: str) -> int:
        return len(re.sub(r"\s+", "", text or ""))

    @staticmethod
    def chapter_key(chapter_file: str) -> str:
        normalized = str(chapter_file or "").replace("\\", "/")
        name = Path(normalized).name
        match = re.match(r"^(\d+)(?:[_\.\s]|$)", name)
        if match:
            return f"chapters/order:{int(match.group(1))}"
        return normalized

    def activity_path(self, date_str: str) -> Path:
        return safe_resolve(
            self.file_service.novel_repo_path,
            ".writing_stats",
            "activity",
            f"{date_str}.jsonl",
        )

    def append_event(
        self,
        novel_id: str,
        chapter_file: str,
        before_words: int,
        after_words: int,
        source: str,
        occurred_at: Optional[datetime] = None,
    ) -> Optional[dict]:
        before_words = int(before_words or 0)
        after_words = int(after_words or 0)
        delta = after_words - before_words
        if delta == 0:
            return None

        config = self.file_service.ensure_novel_uuid(novel_id)
        if not config:
            return None

        occurred_at = occurred_at or datetime.now(self._timezone())
        if occurred_at.tzinfo is None:
            occurred_at = occurred_at.replace(tzinfo=self._timezone())
        occurred_at = occurred_at.astimezone(self._timezone())
        date_str = occurred_at.strftime("%Y-%m-%d")
        normalized_file = str(chapter_file or "").replace("\\", "/")
        if not normalized_file.startswith("chapters/"):
            normalized_file = f"chapters/{Path(normalized_file).name}"

        event = {
            "schema_version": self.SCHEMA_VERSION,
            "event_id": str(uuid.uuid4()),
            "occurred_at": occurred_at.isoformat(),
            "date": date_str,
            "novel_uuid": config["novel_uuid"],
            "novel_id": novel_id,
            "chapter_key": self.chapter_key(normalized_file),
            "chapter_file": normalized_file,
            "source": str(source or "unknown"),
            "before_words": before_words,
            "after_words": after_words,
            "delta": delta,
        }

        try:
            target = self.activity_path(date_str)
            target.parent.mkdir(parents=True, exist_ok=True)
            line = json.dumps(event, ensure_ascii=False, separators=(",", ":")) + "\n"
            with self._append_lock:
                with open(target, "a", encoding="utf-8", newline="\n") as file:
                    file.write(line)
                    file.flush()
                    os.fsync(file.fileno())
            return event
        except OSError:
            return None

    def read_events(self, date_str: str, novel_uuid: Optional[str] = None) -> Iterable[dict]:
        target = self.activity_path(date_str)
        if not target.is_file():
            return []

        events = []
        seen_ids: Set[str] = set()
        try:
            with open(target, "r", encoding="utf-8") as file:
                for line in file:
                    try:
                        event = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    if not isinstance(event, dict):
                        continue
                    event_id = str(event.get("event_id") or "")
                    if not event_id or event_id in seen_ids:
                        continue
                    if novel_uuid and event.get("novel_uuid") != novel_uuid:
                        continue
                    try:
                        event["delta"] = int(event.get("delta", 0) or 0)
                    except (TypeError, ValueError):
                        continue
                    seen_ids.add(event_id)
                    events.append(event)
        except (OSError, UnicodeDecodeError):
            return []
        return events

    def aggregate(self, novel_uuid: str, date_str: str) -> Optional[dict]:
        events = list(self.read_events(date_str, novel_uuid=novel_uuid))
        if not events:
            return None

        chapters = {
            str(event.get("chapter_key") or event.get("chapter_file") or "")
            for event in events
            if event.get("chapter_key") or event.get("chapter_file")
        }
        day = datetime.strptime(date_str, "%Y-%m-%d").date()
        start = datetime.combine(day, datetime.min.time(), tzinfo=self._timezone())
        end = start + timedelta(days=1)
        delta = sum(event["delta"] for event in events)
        return {
            "date": date_str,
            "word_count": delta,
            "net_word_delta": delta,
            "chapters_updated": len(chapters),
            "writing_time": 0,
            "source": "activity_log",
            "event_count": len(events),
            "period_start": start.isoformat(),
            "period_end": end.isoformat(),
        }

    def remove_novel(self, novel_uuid: str) -> int:
        activity_dir = safe_resolve(self.file_service.novel_repo_path, ".writing_stats", "activity")
        if not activity_dir.is_dir():
            return 0

        changed = 0
        with self._append_lock:
            for target in activity_dir.glob("*.jsonl"):
                try:
                    lines = target.read_text(encoding="utf-8").splitlines()
                except (OSError, UnicodeDecodeError):
                    continue
                kept_lines = []
                removed = False
                for line in lines:
                    try:
                        event = json.loads(line)
                    except json.JSONDecodeError:
                        kept_lines.append(line)
                        continue
                    if isinstance(event, dict) and event.get("novel_uuid") == novel_uuid:
                        removed = True
                        continue
                    kept_lines.append(line)
                if not removed:
                    continue
                try:
                    if kept_lines:
                        atomic_write_text(target, "\n".join(kept_lines) + "\n")
                    else:
                        target.unlink(missing_ok=True)
                    changed += 1
                except OSError:
                    continue
        return changed


writing_activity_service = WritingActivityService()
