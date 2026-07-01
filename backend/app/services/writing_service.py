import json
import os
from datetime import datetime, timedelta
from typing import List, Dict, Optional
from pathlib import Path
from app.services.file_service import file_service
from app.services.stats_service import stats_service

class WritingService:
    def __init__(self):
        self.file_service = file_service
        self.stats_service = stats_service

    def _calculate_streak_from_daily_stats(self, daily_stats: List[dict]) -> dict:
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

    def _rank_for_user(self, rows: List[dict], field: str, user_id: str) -> Optional[int]:
        current = next((row for row in rows if row.get("user_id") == user_id), None)
        if current is None:
            return None

        current_score = int(current.get(field, 0) or 0)
        return 1 + len([row for row in rows if int(row.get(field, 0) or 0) > current_score])

    def get_global_writing_stats(self) -> dict:
        """获取全局写作统计"""
        try:
            # 获取所有小说
            novels = self.file_service.list_novels()
            total_words = 0
            total_chapters = 0
            total_target_words = 0

            # 统计所有小说的数据
            for novel in novels:
                novel_id = novel.get('id', novel.get('slug', ''))
                if novel_id:
                    # 获取小说统计
                    novel_stats = self.stats_service.get_novel_progress(novel_id)
                    total_words += novel_stats.get('total_words', 0)
                    total_chapters += novel_stats.get('total_chapters', 0)
                    total_target_words += novel_stats.get('target_words', 0)

            # 连续写作天数按所有小说自然日汇总后计算
            daily_stats = self.get_global_daily_stats(365)
            total_writing_days = len([s for s in daily_stats if s.get('word_count', 0) > 0])
            streak = self._calculate_streak_from_daily_stats(daily_stats)

            # 计算总体进度（基于总字数目标，默认20万字）
            target_words = total_target_words or 200000
            progress_percentage = min(100, (total_words / target_words) * 100) if target_words > 0 else 0

            # 计算平均每日字数
            average_words_per_day = total_words / max(total_writing_days, 1)

            return {
                "total_novels": len(novels),
                "total_words": total_words,
                "total_chapters": total_chapters,
                "total_writing_days": total_writing_days,
                "current_streak": streak.get("current_streak", 0),
                "longest_streak": streak.get("longest_streak", 0),
                "average_words_per_day": round(average_words_per_day, 2),
                "target_words": target_words,
                "progress_percentage": round(progress_percentage, 2)
            }
        except Exception:
            return {
                "total_novels": 0,
                "total_words": 0,
                "total_chapters": 0,
                "total_writing_days": 0,
                "current_streak": 0,
                "longest_streak": 0,
                "average_words_per_day": 0,
                "target_words": 200000,
                "progress_percentage": 0
            }

    def get_global_writing_goals(self) -> dict:
        """获取全局写作目标"""
        try:
            goals_path = self.file_service.novel_repo_path / "global_writing_goals.json"
            if not goals_path.exists():
                return {}

            with open(goals_path, 'r', encoding='utf-8') as f:
                return json.load(f)
        except Exception:
            return {}

    def update_global_writing_goals(self, goals: dict) -> bool:
        """更新全局写作目标"""
        try:
            goals_path = self.file_service.novel_repo_path / "global_writing_goals.json"
            goals_path.parent.mkdir(exist_ok=True)

            # 读取现有目标
            existing_goals = {}
            if goals_path.exists():
                try:
                    with open(goals_path, 'r', encoding='utf-8') as f:
                        existing_goals = json.load(f)
                except Exception:
                    existing_goals = {}

            # 合并目标
            updated_goals = {**existing_goals, **goals}
            updated_goals["updated_at"] = datetime.now().isoformat()

            # 保存目标
            with open(goals_path, 'w', encoding='utf-8') as f:
                json.dump(updated_goals, f, ensure_ascii=False, indent=2)

            return True
        except Exception:
            return False

    def get_global_daily_stats(self, days: int = 30) -> List[dict]:
        """获取全局每日写作统计"""
        try:
            # 获取所有小说
            novels = self.file_service.list_novels()
            all_daily_stats = {}

            # 合并所有小说的每日统计
            for novel in novels:
                novel_id = novel.get('id', novel.get('slug', ''))
                if novel_id:
                    daily_stats = self.stats_service.get_daily_stats(novel_id, days)
                    for stat in daily_stats:
                        date = stat.get('date')
                        if date not in all_daily_stats:
                            all_daily_stats[date] = {
                                "date": date,
                                "word_count": 0,
                                "chapters_updated": 0,
                                "novels_updated": 0
                            }

                        all_daily_stats[date]["word_count"] += stat.get('word_count', 0)
                        all_daily_stats[date]["chapters_updated"] += stat.get('chapters_updated', 0)
                        if stat.get('word_count', 0) > 0:
                            all_daily_stats[date]["novels_updated"] += 1

            # 转换为列表并排序
            stats_list = list(all_daily_stats.values())
            stats_list.sort(key=lambda x: x["date"])

            return stats_list
        except Exception:
            return []

    def get_global_word_ranking_summary(self, current_user: dict, users: List[dict]) -> dict:
        """获取当前用户在所有用户中的今日/本周码字排行。"""
        try:
            current_user_id = str(current_user.get("user_id", "") or "")
            users_by_id = {
                str(user.get("user_id", "") or ""): user
                for user in users
                if user.get("user_id")
            }
            if current_user_id and current_user_id not in users_by_id:
                users_by_id[current_user_id] = current_user

            now = self.stats_service._today()
            today = now.date()
            week_start = today - timedelta(days=today.weekday())
            today_str = today.strftime("%Y-%m-%d")
            week_start_str = week_start.strftime("%Y-%m-%d")
            week_days = max((today - week_start).days + 1, 1)

            ranking_rows = []
            for user in users_by_id.values():
                user_id = str(user.get("user_id", "") or "")
                if not user_id:
                    continue

                with self.file_service.user_scope(
                    user_id,
                    email=str(user.get("email", "") or ""),
                    is_admin=bool(user.get("is_admin", False)),
                ):
                    daily_stats = self.get_global_daily_stats(week_days)

                daily_words = 0
                weekly_words = 0
                for stat in daily_stats:
                    date = str(stat.get("date") or "")
                    words = int(stat.get("word_count", 0) or 0)
                    if date == today_str:
                        daily_words += words
                    if week_start_str <= date <= today_str:
                        weekly_words += words

                ranking_rows.append({
                    "user_id": user_id,
                    "daily_words": daily_words,
                    "weekly_words": weekly_words,
                })

            current_row = next(
                (row for row in ranking_rows if row.get("user_id") == current_user_id),
                {"daily_words": 0, "weekly_words": 0},
            )

            return {
                "date": today_str,
                "week_start": week_start_str,
                "updated_at": now.isoformat(),
                "daily_words": int(current_row.get("daily_words", 0) or 0),
                "weekly_words": int(current_row.get("weekly_words", 0) or 0),
                "daily_rank": self._rank_for_user(ranking_rows, "daily_words", current_user_id),
                "weekly_rank": self._rank_for_user(ranking_rows, "weekly_words", current_user_id),
                "total_users": len(ranking_rows),
                "timezone": self.stats_service.WRITING_STATS_TIMEZONE,
                "daily_boundary_hour": self.stats_service.DAILY_BOUNDARY_HOUR,
                "weekly_boundary_weekday": 1,
            }
        except Exception:
            return {
                "date": "",
                "week_start": "",
                "updated_at": "",
                "daily_words": 0,
                "weekly_words": 0,
                "daily_rank": None,
                "weekly_rank": None,
                "total_users": 0,
                "timezone": self.stats_service.WRITING_STATS_TIMEZONE,
                "daily_boundary_hour": self.stats_service.DAILY_BOUNDARY_HOUR,
                "weekly_boundary_weekday": 1,
            }

    def get_global_novels_progress(self) -> List[dict]:
        """获取所有小说的进度概览"""
        try:
            novels = self.file_service.list_novels()
            novels_progress = []

            for novel in novels:
                novel_id = novel.get('id', novel.get('slug', ''))
                if novel_id:
                    # 获取小说统计
                    novel_stats = self.stats_service.get_novel_progress(novel_id)

                    # 计算进度百分比（基于默认5万字目标）
                    target_words = novel_stats.get('target_words', 50000)
                    total_words = novel_stats.get('chapter_word_count', novel_stats.get('total_words', 0))
                    remaining_words = max(target_words - total_words, 0)
                    progress_percentage = min(100, (total_words / target_words) * 100) if target_words > 0 else 0

                    novels_progress.append({
                        "id": novel_id,
                        "title": novel.get('title', novel.get('slug', '')),
                        "word_count": total_words,
                        "chapter_word_count": total_words,
                        "chapters_count": novel_stats.get('total_chapters', 0),
                        "target_words": target_words,
                        "remaining_words": remaining_words,
                        "word_count_source": "chapters",
                        "last_updated": novel.get('updated_at', ''),
                        "progress_percentage": round(progress_percentage, 2)
                    })

            # 按字数排序
            novels_progress.sort(key=lambda x: x["word_count"], reverse=True)

            return novels_progress
        except Exception:
            return []

    def get_novel_calendar_stats(self, novel_id: str, days: int = 30) -> List[dict]:
        """获取小说的写作日历统计"""
        try:
            # 获取小说的每日统计
            daily_stats = self.stats_service.get_daily_stats(novel_id, days)

            return [
                {
                    "date": stat.get("date"),
                    "word_count": stat.get("word_count", 0),
                    "chapters_updated": stat.get("chapters_updated", 0),
                    "writing_time": stat.get("writing_time", 0),
                }
                for stat in daily_stats
            ]
        except Exception:
            return []

# 创建写作服务实例
writing_service = WritingService()
