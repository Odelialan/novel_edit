import re
from datetime import datetime, timedelta
from pathlib import Path
from typing import Dict, Optional
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.services.file_service import FileService, file_service
from app.utils.safe_io import atomic_write_json, safe_resolve


class WritingSnapshotService:
    TIMEZONE = "Asia/Shanghai"
    MODULES = ("chapters", "outlines", "summaries", "characters", "ideas", "worldbuilding")
    TEXT_EXTENSIONS = {".md", ".txt"}
    EXCLUDED_DIRS = {".versions", ".autosave_backups", "deleted"}
    EXCLUDED_SUFFIXES = {".tmp", ".temp", ".bak", ".backup", ".swp", ".swo"}

    def __init__(self, service: FileService = file_service):
        self.file_service = service

    def _timezone(self):
        try:
            return ZoneInfo(self.TIMEZONE)
        except ZoneInfoNotFoundError:
            return datetime.now().astimezone().tzinfo

    def _count_words(self, text: str) -> int:
        return len(re.sub(r"\s+", "", text or ""))

    def _snapshot_dir(self) -> Path:
        return safe_resolve(self.file_service.novel_repo_path, ".writing_stats", "snapshots")

    def snapshot_path(self, date_str: str) -> Path:
        return safe_resolve(self._snapshot_dir(), f"{date_str}.json")

    def _is_included_file(self, path: Path, module_path: Path) -> bool:
        try:
            relative = path.relative_to(module_path)
        except ValueError:
            return False
        if path.suffix.lower() not in self.TEXT_EXTENSIONS:
            return False
        if any(part.startswith(".") or part in self.EXCLUDED_DIRS for part in relative.parts[:-1]):
            return False
        name = path.name.lower()
        return not (
            path.name.startswith(".")
            or path.name.startswith("~")
            or path.name.startswith("#")
            or path.name.endswith("~")
            or path.suffix.lower() in self.EXCLUDED_SUFFIXES
        )

    def _capture_module(self, module_path: Path) -> dict:
        files: Dict[str, int] = {}
        errors = []
        if not module_path.is_dir():
            return {"total_words": 0, "files": files, "errors": errors}

        for path in module_path.rglob("*"):
            if not path.is_file() or not self._is_included_file(path, module_path):
                continue
            try:
                files[path.relative_to(module_path).as_posix()] = self._count_words(path.read_text(encoding="utf-8"))
            except (OSError, UnicodeDecodeError) as exc:
                errors.append({"file": path.relative_to(module_path).as_posix(), "error": type(exc).__name__})

        return {"total_words": sum(files.values()), "files": files, "errors": errors}

    def capture_snapshot(
        self,
        date_str: Optional[str] = None,
        capture_status: str = "exact",
        overwrite: bool = False,
    ) -> dict:
        timezone = self._timezone()
        captured_at = datetime.now(timezone)
        date_str = date_str or captured_at.strftime("%Y-%m-%d")
        scheduled_for = datetime.combine(
            datetime.strptime(date_str, "%Y-%m-%d").date(),
            datetime.min.time(),
            tzinfo=timezone,
        )
        target = self.snapshot_path(date_str)

        if target.exists() and not overwrite:
            existing = self.read_snapshot(date_str)
            if existing and existing.get("capture_status") != "incomplete":
                return existing

        novels = {}
        errors = []
        for novel in self.file_service.list_novels():
            novel_id = novel.get("id", "")
            config = self.file_service.ensure_novel_uuid(novel_id)
            if not config:
                errors.append({"novel_id": novel_id, "error": "missing_config"})
                continue
            novel_path = safe_resolve(self.file_service.novel_repo_path, novel_id, must_exist=True)
            modules = {}
            for module in self.MODULES:
                module_stat = self._capture_module(novel_path / module)
                modules[module] = module_stat
                errors.extend(
                    {"novel_id": novel_id, "module": module, **error}
                    for error in module_stat["errors"]
                )
            novels[config["novel_uuid"]] = {
                "novel_uuid": config["novel_uuid"],
                "directory": novel_id,
                "title": config.get("title", novel_id),
                "modules": modules,
            }

        if errors:
            capture_status = "incomplete"
        snapshot = {
            "schema_version": 1,
            "date": date_str,
            "timezone": self.TIMEZONE,
            "scheduled_for": scheduled_for.isoformat(),
            "captured_at": captured_at.isoformat(),
            "capture_status": capture_status,
            "novels": novels,
            "errors": errors,
        }
        target.parent.mkdir(parents=True, exist_ok=True)
        atomic_write_json(target, snapshot)
        return snapshot

    def read_snapshot(self, date_str: str) -> Optional[dict]:
        path = self.snapshot_path(date_str)
        if not path.exists():
            return None
        try:
            import json

            with open(path, "r", encoding="utf-8") as file:
                data = json.load(file)
            return data if isinstance(data, dict) else None
        except (OSError, ValueError):
            return None

    def get_novel_daily_delta(self, novel_uuid: str, date_str: str) -> Optional[dict]:
        next_date = (datetime.strptime(date_str, "%Y-%m-%d").date() + timedelta(days=1)).strftime("%Y-%m-%d")
        start = self.read_snapshot(date_str)
        end = self.read_snapshot(next_date)
        if not start or not end:
            return None
        if start.get("capture_status") == "incomplete" or end.get("capture_status") == "incomplete":
            return None
        start_novel = (start.get("novels") or {}).get(novel_uuid)
        end_novel = (end.get("novels") or {}).get(novel_uuid)
        if not end_novel:
            return None
        start_words = (
            int(start_novel.get("modules", {}).get("chapters", {}).get("total_words", 0) or 0)
            if start_novel
            else 0
        )
        end_words = int(end_novel.get("modules", {}).get("chapters", {}).get("total_words", 0) or 0)
        return {
            "date": date_str,
            "word_count": end_words - start_words,
            "net_word_delta": end_words - start_words,
            "chapters_updated": 0,
            "writing_time": 0,
            "source": "midnight_snapshots",
            "capture_status": (
                "exact"
                if start.get("capture_status") == "exact" and end.get("capture_status") == "exact"
                else "estimated"
            ),
            "period_start": start.get("scheduled_for"),
            "period_end": end.get("scheduled_for"),
            "previous_total_words_at_cutoff": start_words,
            "total_words_at_cutoff": end_words,
        }

    def remove_novel(self, novel_uuid: str) -> int:
        changed = 0
        snapshot_dir = self._snapshot_dir()
        if not snapshot_dir.is_dir():
            return changed
        for path in snapshot_dir.glob("*.json"):
            try:
                import json

                with open(path, "r", encoding="utf-8") as file:
                    snapshot = json.load(file)
                novels = snapshot.get("novels") or {}
                if novel_uuid not in novels:
                    continue
                novels.pop(novel_uuid, None)
                snapshot["novels"] = novels
                atomic_write_json(path, snapshot)
                changed += 1
            except (OSError, ValueError):
                continue
        return changed


writing_snapshot_service = WritingSnapshotService()
