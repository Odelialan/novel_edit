import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Dict, List, Optional, Set
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.services.file_service import file_service
from app.services.writing_activity_service import WritingActivityService
from app.services.writing_snapshot_service import WritingSnapshotService
from app.utils.safe_io import PathTraversalError, atomic_write_json, safe_resolve


class StatsService:
    WRITING_STATS_TIMEZONE = "Asia/Shanghai"
    DAILY_BOUNDARY_HOUR = 0

    def __init__(self):
        self.file_service = file_service

    def _stats_timezone(self):
        try:
            return ZoneInfo(self.WRITING_STATS_TIMEZONE)
        except ZoneInfoNotFoundError:
            return datetime.now().astimezone().tzinfo

    def _today(self) -> datetime:
        return datetime.now(self._stats_timezone())

    def _date_window(self, days: int) -> List[str]:
        days = max(int(days or 0), 1)
        today = self._today().date()
        return [
            (today - timedelta(days=offset)).strftime("%Y-%m-%d")
            for offset in range(days - 1, -1, -1)
        ]

    def _empty_daily_stat(self, date_str: str) -> dict:
        return {
            "date": date_str,
            "word_count": 0,
            "chapters_updated": 0,
            "writing_time": 0,
        }

    def _count_words(self, text: str) -> int:
        if not text:
            return 0
        return len(re.sub(r"\s+", "", text))

    def _chapter_stats_key(self, original_file: str) -> str:
        """Keep chapter identity stable when only its title/filename changes."""
        normalized = str(original_file or "").replace("\\", "/")
        name = Path(normalized).name
        match = re.match(r"^(\d+)(?:[_\.\s]|$)", name)
        if match:
            return f"chapters/order:{int(match.group(1))}"
        return normalized

    def _parse_snapshot_timestamp(self, value: str) -> Optional[datetime]:
        if not value:
            return None

        try:
            normalized = value.replace("Z", "+00:00")
            parsed = datetime.fromisoformat(normalized)
        except ValueError:
            return None

        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)

        return parsed.astimezone(self._stats_timezone())

    def _daily_boundary(self, date_str: str, day_offset: int = 0) -> datetime:
        date_value = datetime.strptime(date_str, "%Y-%m-%d").date()
        date_value = date_value + timedelta(days=day_offset)
        return datetime(
            date_value.year,
            date_value.month,
            date_value.day,
            self.DAILY_BOUNDARY_HOUR,
            0,
            0,
            tzinfo=self._stats_timezone(),
        )

    def _read_json_file(self, path: Path) -> Optional[dict]:
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            return data if isinstance(data, dict) else None
        except (OSError, json.JSONDecodeError):
            return None

    def _read_recorded_daily_stats(self, novel_id: str, date_window: Set[str]) -> Dict[str, dict]:
        try:
            stats_path = safe_resolve(self.file_service.novel_repo_path, novel_id, "stats", must_exist=True)
        except (PathTraversalError, FileNotFoundError):
            return {}

        recorded: Dict[str, dict] = {}
        for date_str in date_window:
            daily_file = stats_path / f"{date_str}.json"
            if not daily_file.exists():
                continue

            daily_stats = self._read_json_file(daily_file)
            if not daily_stats:
                continue

            recorded[date_str] = {
                "date": date_str,
                "word_count": int(daily_stats.get("word_count", 0) or 0),
                "chapters_updated": int(daily_stats.get("chapters_updated", 0) or 0),
                "writing_time": int(daily_stats.get("writing_time", 0) or 0),
                "updated_at": daily_stats.get("updated_at"),
            }

        return recorded

    def _read_snapshot_word_count(self, versions_path: Path, snapshot_file: str) -> Optional[int]:
        if not snapshot_file:
            return None

        try:
            snapshot_path = safe_resolve(versions_path, snapshot_file, must_exist=True)
            with open(snapshot_path, "r", encoding="utf-8") as f:
                return self._count_words(f.read())
        except (PathTraversalError, FileNotFoundError, OSError, UnicodeDecodeError):
            return None

    def _read_snapshot_modified_at(self, versions_path: Path, snapshot_file: str) -> Optional[datetime]:
        if not snapshot_file:
            return None
        try:
            snapshot_path = safe_resolve(versions_path, snapshot_file, must_exist=True)
            return datetime.fromtimestamp(snapshot_path.stat().st_mtime, self._stats_timezone())
        except (PathTraversalError, FileNotFoundError, OSError):
            return None

    def _read_version_events(self, novel_id: str) -> List[dict]:
        try:
            versions_path = safe_resolve(self.file_service.novel_repo_path, novel_id, ".versions", must_exist=True)
        except (PathTraversalError, FileNotFoundError):
            return []

        events: List[dict] = []
        seen_version_ids: Set[str] = set()
        for meta_file in versions_path.glob("*.json"):
            meta = self._read_json_file(meta_file)
            if not meta:
                continue
            if meta.get("version_type") == "autosave":
                continue

            original_file = str(meta.get("original_file") or "")
            normalized_original = original_file.replace("\\", "/")
            if not normalized_original.startswith("chapters/"):
                continue

            timestamp = str(meta.get("timestamp") or "")
            occurred_at = self._parse_snapshot_timestamp(timestamp)
            snapshot_file = str(meta.get("snapshot_file") or "")
            word_count = self._read_snapshot_word_count(versions_path, snapshot_file)
            snapshot_modified_at = self._read_snapshot_modified_at(versions_path, snapshot_file)
            if not occurred_at or word_count is None:
                continue

            track_for_stats = meta.get("track_for_stats", True) is not False
            if (
                not track_for_stats
                and meta.get("version_type") == "baseline"
                and snapshot_modified_at
                and snapshot_modified_at.date() == occurred_at.date()
            ):
                track_for_stats = True

            version_id = str(meta.get("version_id") or meta_file.stem)
            seen_version_ids.add(version_id)
            events.append({
                "occurred_at": occurred_at,
                "timestamp": timestamp,
                "version_id": version_id,
                "chapter": self._chapter_stats_key(normalized_original),
                "original_file": normalized_original,
                "word_count": word_count,
                "track_for_stats": track_for_stats,
            })

        try:
            backups_path = safe_resolve(versions_path.parent, ".autosave_backups", must_exist=True)
        except (PathTraversalError, FileNotFoundError):
            backups_path = None
        if backups_path:
            for backup_file in backups_path.glob("*.json"):
                backup = self._read_json_file(backup_file)
                if not backup:
                    continue
                normalized_original = str(backup.get("original_file") or "").replace("\\", "/")
                if not normalized_original.startswith("chapters/"):
                    continue
                for version in backup.get("versions") or []:
                    if not isinstance(version, dict):
                        continue
                    version_id = str(version.get("version_id") or "")
                    timestamp = str(version.get("timestamp") or "")
                    content = version.get("content")
                    occurred_at = self._parse_snapshot_timestamp(timestamp)
                    if not version_id or version_id in seen_version_ids or not occurred_at or not isinstance(content, str):
                        continue
                    seen_version_ids.add(version_id)
                    events.append({
                        "occurred_at": occurred_at,
                        "timestamp": timestamp,
                        "version_id": version_id,
                        "chapter": self._chapter_stats_key(normalized_original),
                        "original_file": normalized_original,
                        "word_count": self._count_words(content),
                        "track_for_stats": True,
                    })

        events.sort(key=lambda item: (item["occurred_at"], item["version_id"]))
        previous_words_by_chapter: Dict[str, int] = {}
        for event in events:
            previous_words = previous_words_by_chapter.get(event["chapter"], 0)
            event["word_delta"] = event["word_count"] - previous_words
            previous_words_by_chapter[event["chapter"]] = event["word_count"]
        return events

    def _read_chapter_activity_counts(self, novel_id: str, date_window: Set[str]) -> Dict[str, int]:
        touched: Dict[str, Set[str]] = {date_str: set() for date_str in date_window}
        try:
            novel_path = safe_resolve(self.file_service.novel_repo_path, novel_id, must_exist=True)
            versions_path = safe_resolve(novel_path, ".versions", must_exist=True)
        except (PathTraversalError, FileNotFoundError):
            return {}

        for meta_file in versions_path.glob("*.json"):
            meta = self._read_json_file(meta_file)
            if not meta:
                continue
            occurred_at = self._parse_snapshot_timestamp(str(meta.get("timestamp") or ""))
            original_file = str(meta.get("original_file") or "").replace("\\", "/")
            if not occurred_at or not original_file.startswith("chapters/"):
                continue
            date_str = occurred_at.strftime("%Y-%m-%d")
            if date_str in touched:
                touched[date_str].add(self._chapter_stats_key(original_file))

        try:
            chapters_path = safe_resolve(novel_path, "chapters", must_exist=True)
        except (PathTraversalError, FileNotFoundError):
            chapters_path = None
        if chapters_path:
            for pattern in ("*.md", "*.txt"):
                for chapter_path in chapters_path.glob(pattern):
                    try:
                        modified_at = datetime.fromtimestamp(chapter_path.stat().st_mtime, self._stats_timezone())
                    except OSError:
                        continue
                    date_str = modified_at.strftime("%Y-%m-%d")
                    if date_str in touched:
                        touched[date_str].add(self._chapter_stats_key(f"chapters/{chapter_path.name}"))

        return {date_str: len(chapters) for date_str, chapters in touched.items() if chapters}

    def _totals_at_boundaries(self, events: List[dict], boundaries: List[datetime]) -> Dict[datetime, Dict[str, int]]:
        totals: Dict[datetime, Dict[str, int]] = {}
        words_by_chapter: Dict[str, int] = {}
        event_index = 0

        for boundary in boundaries:
            while event_index < len(events) and events[event_index]["occurred_at"] < boundary:
                event = events[event_index]
                words_by_chapter[event["chapter"]] = event["word_count"]
                event_index += 1
            totals[boundary] = dict(words_by_chapter)

        return totals

    def _current_chapter_words(self, novel_id: str) -> Dict[str, int]:
        current: Dict[str, int] = {}
        try:
            novel_path = safe_resolve(self.file_service.novel_repo_path, novel_id, must_exist=True)
            chapters_path = safe_resolve(novel_path, "chapters", must_exist=True)
        except (PathTraversalError, FileNotFoundError):
            return current
        for pattern in ("*.md", "*.txt"):
            for chapter_path in chapters_path.glob(pattern):
                try:
                    key = self._chapter_stats_key(f"chapters/{chapter_path.name}")
                    current[key] = self._count_words(chapter_path.read_text(encoding="utf-8"))
                except (OSError, UnicodeDecodeError):
                    continue
        return current

    def _rebuild_daily_stats_from_versions(self, novel_id: str, dates: List[str]) -> Dict[str, dict]:
        events = self._read_version_events(novel_id)
        if not events or not dates:
            return {}

        boundaries_by_date = {
            date_str: (self._daily_boundary(date_str), self._daily_boundary(date_str, 1))
            for date_str in dates
        }
        boundaries = sorted({boundary for boundary_pair in boundaries_by_date.values() for boundary in boundary_pair})
        totals = self._totals_at_boundaries(events, boundaries)
        rebuilt: Dict[str, dict] = {}
        today_str = self._today().strftime("%Y-%m-%d")

        for date_str in dates:
            start_boundary, end_boundary = boundaries_by_date[date_str]

            current_by_chapter = totals.get(end_boundary, {})
            previous_by_chapter = totals.get(start_boundary, {})
            if date_str == today_str:
                live_chapters = self._current_chapter_words(novel_id)
                if live_chapters:
                    current_by_chapter = live_chapters
            current_total = sum(current_by_chapter.values())
            previous_total = sum(previous_by_chapter.values())
            excluded_by_chapter: Dict[str, int] = {}
            for event in events:
                if event["occurred_at"] < start_boundary:
                    continue
                if event["occurred_at"] >= end_boundary:
                    break
                if not event["track_for_stats"]:
                    chapter = event["chapter"]
                    excluded_by_chapter[chapter] = excluded_by_chapter.get(chapter, 0) + event["word_delta"]

            chapter_deltas = {
                chapter: current_by_chapter.get(chapter, 0)
                - previous_by_chapter.get(chapter, 0)
                - excluded_by_chapter.get(chapter, 0)
                for chapter in set(current_by_chapter) | set(previous_by_chapter) | set(excluded_by_chapter)
            }
            net_delta = sum(chapter_deltas.values())
            increased_chapters = len([
                chapter
                for chapter, delta in chapter_deltas.items()
                if delta > 0
            ])
            has_tracked_events = any(
                event["track_for_stats"]
                and start_boundary <= event["occurred_at"] < end_boundary
                for event in events
            )

            rebuilt[date_str] = {
                "date": date_str,
                "word_count": net_delta,
                "chapters_updated": increased_chapters if net_delta > 0 else 0,
                "writing_time": 0,
                "source": "versions",
                "total_words_at_cutoff": current_total,
                "previous_total_words_at_cutoff": previous_total,
                "net_word_delta": net_delta,
                "boundary_hour": self.DAILY_BOUNDARY_HOUR,
                "period_start": start_boundary.isoformat(),
                "period_end": end_boundary.isoformat(),
                "_has_tracked_events": has_tracked_events,
            }

        return rebuilt

    def get_daily_stats(self, novel_id: str, days: int = 30) -> List[dict]:
        """Return daily writing stats.

        Complete midnight snapshots finalize historical dates. During the
        current day, append-only activity events are combined with any legacy
        stats recorded before activity logging began. Version snapshots and
        legacy stats remain recovery sources when activity data is absent.
        """
        try:
            dates = self._date_window(days)
            date_window = set(dates)
            recorded = self._read_recorded_daily_stats(novel_id, date_window)
            rebuilt = self._rebuild_daily_stats_from_versions(novel_id, dates)
            activity_counts = self._read_chapter_activity_counts(novel_id, date_window)
            config = self.file_service.ensure_novel_uuid(novel_id)
            activity_service = WritingActivityService(self.file_service)
            snapshot_service = WritingSnapshotService(self.file_service)
            today_str = self._today().strftime("%Y-%m-%d")

            stats: List[dict] = []
            for date_str in dates:
                stat = self._empty_daily_stat(date_str)
                if date_str in recorded:
                    stat.update(recorded[date_str])
                    stat["source"] = "recorded"
                    if date_str in activity_counts:
                        stat["chapters_updated"] = activity_counts[date_str]
                rebuilt_stat = rebuilt.get(date_str)
                activity_stat = (
                    activity_service.aggregate(config["novel_uuid"], date_str)
                    if config
                    else None
                )
                if activity_stat:
                    if date_str in recorded:
                        recorded_words = int(stat.get("word_count", 0) or 0)
                        recorded_chapters = int(stat.get("chapters_updated", 0) or 0)
                        writing_time = int(stat.get("writing_time", 0) or 0)
                        stat.update(activity_stat)
                        stat["word_count"] = recorded_words + activity_stat["word_count"]
                        stat["net_word_delta"] = stat["word_count"]
                        stat["chapters_updated"] = max(recorded_chapters, activity_stat["chapters_updated"])
                        stat["writing_time"] = writing_time
                        stat["source"] = "recorded_plus_activity"
                    else:
                        stat.update(activity_stat)
                elif rebuilt_stat and (
                    date_str not in recorded
                    or rebuilt_stat.get("_has_tracked_events", False)
                ):
                    writing_time = stat.get("writing_time", 0)
                    stat.update(rebuilt_stat)
                    stat["writing_time"] = writing_time
                stat.pop("_has_tracked_events", None)
                if date_str < today_str and config:
                    finalized = snapshot_service.get_novel_daily_delta(config["novel_uuid"], date_str)
                    if finalized:
                        stat.update(finalized)
                stats.append(stat)

            return stats
        except Exception:
            return []

    def update_daily_stats(self, novel_id: str, word_count: int, chapters_updated: int = 0, writing_time: int = 0):
        """Append a legacy daily stat entry.

        This method is kept for compatibility with older API calls and dates
        that have no activity events or complete midnight snapshots.
        """
        try:
            stats_path = safe_resolve(self.file_service.novel_repo_path, novel_id, "stats")
            stats_path.mkdir(exist_ok=True)

            today = self._today().strftime("%Y-%m-%d")
            daily_file = stats_path / f"{today}.json"

            daily_stats = self._read_json_file(daily_file) if daily_file.exists() else {}
            if not daily_stats:
                daily_stats = {}

            daily_stats.update({
                "date": today,
                "word_count": int(daily_stats.get("word_count", 0) or 0) + int(word_count or 0),
                "chapters_updated": int(daily_stats.get("chapters_updated", 0) or 0) + int(chapters_updated or 0),
                "writing_time": int(daily_stats.get("writing_time", 0) or 0) + int(writing_time or 0),
                "updated_at": self._today().isoformat(),
            })

            atomic_write_json(daily_file, daily_stats)
            return True
        except Exception:
            return False

    def get_novel_progress(self, novel_id: str) -> dict:
        """Return current novel progress."""
        try:
            chapters = self.file_service.list_chapters(novel_id)
            total_words = 0
            for chapter in chapters:
                content = self.file_service.read_chapter(novel_id, chapter.get("filename", "")) or ""
                total_words += self._count_words(content)

            target_words = self._get_target_words(novel_id)
            remaining_words = max(target_words - total_words, 0)
            progress_percentage = min(100, (total_words / target_words) * 100) if target_words > 0 else 0

            return {
                "total_chapters": len(chapters),
                "total_words": total_words,
                "chapter_word_count": total_words,
                "target_words": target_words,
                "remaining_words": remaining_words,
                "progress_percentage": round(progress_percentage, 2),
                "chapters_with_content": len([c for c in chapters if c.get("size", 0) > 0]),
                "word_count_source": "chapters",
            }
        except Exception:
            return {
                "total_chapters": 0,
                "total_words": 0,
                "chapter_word_count": 0,
                "target_words": 50000,
                "remaining_words": 50000,
                "progress_percentage": 0,
                "chapters_with_content": 0,
                "word_count_source": "chapters",
            }

    def _get_target_words(self, novel_id: str) -> int:
        config = self.file_service.get_novel_config(novel_id) or {}
        meta = config.get("meta") or {}
        return self._target_words_from_meta(meta)

    @staticmethod
    def _target_words_from_meta(meta: dict) -> int:
        explicit = meta.get("target_word_count")
        if isinstance(explicit, (int, float)) and explicit > 0:
            return int(explicit)
        if isinstance(explicit, str):
            digits = re.sub(r"\D", "", explicit)
            if digits:
                value = int(digits)
                if value > 0:
                    return value

        length_text = str(meta.get("target_length") or meta.get("length") or "")
        if not length_text:
            return 50000

        normalized = length_text.lower().replace("万", "w")
        range_match = re.search(r"(\d+(?:\.\d+)?)\s*w?\s*[-~到至]\s*(\d+(?:\.\d+)?)\s*w", normalized)
        if range_match:
            return int(float(range_match.group(2)) * 10000)

        w_match = re.search(r"(\d+(?:\.\d+)?)\s*w", normalized)
        if w_match:
            return int(float(w_match.group(1)) * 10000)

        digit_match = re.search(r"\d+", normalized)
        if digit_match:
            value = int(digit_match.group(0))
            if value == 100000 and "以上" in length_text:
                return 1000000
            return value if value >= 10000 else value * 10000

        return 50000

    def get_writing_streak(self, novel_id: str) -> dict:
        """Return current and longest writing streaks."""
        try:
            daily_stats = self.get_daily_stats(novel_id, 365)

            current_streak = 0
            for stat in reversed(daily_stats):
                if stat.get("word_count", 0) > 0:
                    current_streak += 1
                else:
                    break

            longest_streak = 0
            temp_streak = 0
            for stat in daily_stats:
                if stat.get("word_count", 0) > 0:
                    temp_streak += 1
                    longest_streak = max(longest_streak, temp_streak)
                else:
                    temp_streak = 0

            return {
                "current_streak": current_streak,
                "longest_streak": longest_streak,
            }
        except Exception:
            return {"current_streak": 0, "longest_streak": 0}

    def set_writing_goal(self, novel_id: str, goal_data: dict) -> bool:
        """Set novel writing goals."""
        try:
            goals_path = safe_resolve(self.file_service.novel_repo_path, novel_id, "writing_goals.json")

            goals = self._read_json_file(goals_path) if goals_path.exists() else {}
            if not goals:
                goals = {}

            goals.update(goal_data)
            goals["updated_at"] = self._today().isoformat()

            atomic_write_json(goals_path, goals)
            return True
        except Exception:
            return False

    def get_writing_goal(self, novel_id: str) -> dict:
        """Return novel writing goals."""
        try:
            goals_path = safe_resolve(self.file_service.novel_repo_path, novel_id, "writing_goals.json", must_exist=True)
            return self._read_json_file(goals_path) or {}
        except (PathTraversalError, FileNotFoundError):
            return {}

    def get_weekly_stats(self, novel_id: str, weeks: int = 12) -> List[dict]:
        """Return weekly writing stats."""
        try:
            daily_stats = self.get_daily_stats(novel_id, weeks * 7)
            weekly_stats = []

            for i in range(0, len(daily_stats), 7):
                week_data = daily_stats[i:i + 7]
                if not week_data:
                    continue

                week_start = datetime.strptime(week_data[0]["date"], "%Y-%m-%d")
                week_end = datetime.strptime(week_data[-1]["date"], "%Y-%m-%d")
                total_words = sum(stat.get("word_count", 0) for stat in week_data)
                total_chapters = sum(stat.get("chapters_updated", 0) for stat in week_data)
                writing_days = len([stat for stat in week_data if stat.get("word_count", 0) > 0])

                weekly_stats.append({
                    "week_start": week_start.strftime("%Y-%m-%d"),
                    "week_end": week_end.strftime("%Y-%m-%d"),
                    "week_label": f"{week_start.strftime('%m/%d')}-{week_end.strftime('%m/%d')}",
                    "total_words": total_words,
                    "total_chapters": total_chapters,
                    "writing_days": writing_days,
                    "average_words_per_day": round(total_words / max(writing_days, 1)),
                })

            return weekly_stats
        except Exception:
            return []

    def get_monthly_stats(self, novel_id: str, months: int = 12) -> List[dict]:
        """Return monthly writing stats."""
        try:
            daily_stats = self.get_daily_stats(novel_id, months * 31)
            monthly_stats = []
            current_month = None
            month_data = []

            for stat in daily_stats:
                stat_date = datetime.strptime(stat["date"], "%Y-%m-%d")
                month_key = stat_date.strftime("%Y-%m")

                if current_month != month_key:
                    if current_month and month_data:
                        monthly_stats.append(self._build_month_stat(current_month, month_data))
                    current_month = month_key
                    month_data = []

                month_data.append(stat)

            if current_month and month_data:
                monthly_stats.append(self._build_month_stat(current_month, month_data))

            return monthly_stats
        except Exception:
            return []

    def _build_month_stat(self, month_key: str, month_data: List[dict]) -> dict:
        total_words = sum(s.get("word_count", 0) for s in month_data)
        total_chapters = sum(s.get("chapters_updated", 0) for s in month_data)
        writing_days = len([s for s in month_data if s.get("word_count", 0) > 0])
        return {
            "month": month_key,
            "month_label": datetime.strptime(month_key, "%Y-%m").strftime("%Y-%m"),
            "total_words": total_words,
            "total_chapters": total_chapters,
            "writing_days": writing_days,
            "total_days": len(month_data),
            "average_words_per_day": round(total_words / max(writing_days, 1)),
        }

    def get_yearly_stats(self, novel_id: str, years: int = 3) -> List[dict]:
        """Return yearly writing stats."""
        try:
            daily_stats = self.get_daily_stats(novel_id, years * 365)
            yearly_stats = []
            current_year = None
            year_data = []

            for stat in daily_stats:
                stat_date = datetime.strptime(stat["date"], "%Y-%m-%d")
                year_key = stat_date.strftime("%Y")

                if current_year != year_key:
                    if current_year and year_data:
                        yearly_stats.append(self._build_year_stat(current_year, year_data))
                    current_year = year_key
                    year_data = []

                year_data.append(stat)

            if current_year and year_data:
                yearly_stats.append(self._build_year_stat(current_year, year_data))

            return yearly_stats
        except Exception:
            return []

    def _build_year_stat(self, year_key: str, year_data: List[dict]) -> dict:
        total_words = sum(s.get("word_count", 0) for s in year_data)
        total_chapters = sum(s.get("chapters_updated", 0) for s in year_data)
        writing_days = len([s for s in year_data if s.get("word_count", 0) > 0])
        return {
            "year": year_key,
            "year_label": year_key,
            "total_words": total_words,
            "total_chapters": total_chapters,
            "writing_days": writing_days,
            "total_days": len(year_data),
            "average_words_per_day": round(total_words / max(writing_days, 1)),
        }

    def get_comprehensive_stats(self, novel_id: str) -> dict:
        """Return daily, weekly, monthly, yearly, streak, and summary stats."""
        try:
            daily_stats = self.get_daily_stats(novel_id, 365)
            weekly_stats = self.get_weekly_stats(novel_id, 12)
            monthly_stats = self.get_monthly_stats(novel_id, 12)
            yearly_stats = self.get_yearly_stats(novel_id, 3)
            streak = self.get_writing_streak(novel_id)

            total_words = sum(stat.get("word_count", 0) for stat in daily_stats)
            total_chapters = sum(stat.get("chapters_updated", 0) for stat in daily_stats)
            writing_days = len([stat for stat in daily_stats if stat.get("word_count", 0) > 0])

            return {
                "daily_stats": daily_stats,
                "weekly_stats": weekly_stats,
                "monthly_stats": monthly_stats,
                "yearly_stats": yearly_stats,
                "streak": streak,
                "summary": {
                    "total_words": total_words,
                    "total_chapters": total_chapters,
                    "writing_days": writing_days,
                    "average_words_per_day": round(total_words / max(writing_days, 1)),
                    "current_streak": streak.get("current_streak", 0),
                    "longest_streak": streak.get("longest_streak", 0),
                },
            }
        except Exception:
            return {
                "daily_stats": [],
                "weekly_stats": [],
                "monthly_stats": [],
                "yearly_stats": [],
                "streak": {"current_streak": 0, "longest_streak": 0},
                "summary": {
                    "total_words": 0,
                    "total_chapters": 0,
                    "writing_days": 0,
                    "average_words_per_day": 0,
                    "current_streak": 0,
                    "longest_streak": 0,
                },
            }


stats_service = StatsService()
