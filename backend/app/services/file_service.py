import os
import json
import shutil
import re
import logging
import threading
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import datetime
from typing import Dict, List, Optional
import uuid
import hashlib
from pathlib import Path

from app.config import settings
from app.utils.safe_io import (
    PathTraversalError,
    atomic_write_json,
    atomic_write_text,
    safe_resolve,
)

logger = logging.getLogger(__name__)
VERSION_LIMIT_PER_FILE = 20
AUTOSAVE_MIN_INTERVAL_SECONDS = 30 * 60
LEGACY_DATA_OWNER_EMAIL = "lanhanyue1996@gmail.com"
_active_user_id: ContextVar[Optional[str]] = ContextVar("active_file_user_id", default=None)
_active_user_folder: ContextVar[Optional[str]] = ContextVar("active_file_user_folder", default=None)


class FileService:
    def __init__(self):
        # Resolve repo path with a stable base (project root), so runtime CWD does not affect it
        raw_repo_path = os.environ.get('NOVEL_REPO_PATH') or settings.NOVEL_REPO_PATH or '../novel_repo'

        # If the configured path is absolute, use it directly
        raw_path_obj = Path(raw_repo_path)
        if raw_path_obj.is_absolute():
            resolved = raw_path_obj
        else:
            # 使用更可靠的方法：从当前文件位置向上查找项目根目录
            current_file = Path(__file__).resolve()

            # 从 backend/app/services 向上查找项目根目录
            # 当前文件位置：I:\novel_edit\backend\app\services\file_service.py
            # 需要向上3级到：I:\novel_edit\
            project_root = current_file.parents[3]  # novel_edit/

            # 验证是否找到了正确的项目根目录（包含novel_repo目录）
            if not (project_root / "novel_repo").exists():
                # 如果方法1失败，尝试向上4级
                project_root = current_file.parents[4]

            # 如果还是找不到，使用当前工作目录的父目录
            if not (project_root / "novel_repo").exists():
                project_root = Path.cwd().parent

            # 如果使用相对路径，直接拼接项目根目录
            if raw_repo_path.startswith('../'):
                resolved = project_root / raw_repo_path[3:]  # 去掉 '../'
            else:
                resolved = (project_root / raw_repo_path).resolve()

            # 最终验证：确保路径存在
            if not resolved.exists():
                # 如果还是找不到，尝试直接使用绝对路径
                absolute_path = Path("I:/novel_edit/novel_repo")
                if absolute_path.exists():
                    resolved = absolute_path
                    logger.warning("Using fallback novel repository path")

        self.base_novel_repo_path = resolved.resolve()
        self._version_snapshot_lock = threading.RLock()
        self._versionless_write_lock = threading.RLock()
        self._versionless_write_signatures: Dict[Path, tuple[int, int]] = {}
        self._versionless_delete_lock = threading.RLock()
        self._versionless_delete_paths: set[Path] = set()

        # 验证路径是否正确
        if not self.base_novel_repo_path.exists():
            logger.warning("Configured novel repository path does not exist")
        else:
            logger.debug("Novel repository path is available")

        self.ensure_repo_structure()

    @property
    def novel_repo_path(self) -> Path:
        user_folder = _active_user_folder.get()
        if not user_folder:
            return self.base_novel_repo_path
        return safe_resolve(self.current_user_root_path, "novel_repo")

    @novel_repo_path.setter
    def novel_repo_path(self, value):
        self.base_novel_repo_path = Path(value).resolve()
        self.ensure_repo_structure(self.base_novel_repo_path)

    def _safe_user_id(self, user_id: str) -> str:
        safe = re.sub(r"[^a-zA-Z0-9_.-]+", "_", str(user_id or "").strip())
        return safe or "anonymous"

    def _safe_user_folder_name(self, value: str) -> str:
        safe = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", str(value or "").strip())
        safe = re.sub(r"\s+", "_", safe).strip(" .")
        if safe in {"", ".", ".."}:
            return "anonymous"
        return safe[:160]

    def _user_folder_name(self, user_id: str = "", email: str = "") -> str:
        normalized_email = str(email or "").strip().lower()
        if normalized_email:
            return self._safe_user_folder_name(normalized_email)
        return self._safe_user_folder_name(user_id)

    @property
    def current_user_root_path(self) -> Path:
        user_folder = _active_user_folder.get()
        if not user_folder:
            return self.base_novel_repo_path
        return safe_resolve(self.base_novel_repo_path, "users", user_folder)

    @property
    def active_user_folder(self) -> Optional[str]:
        return _active_user_folder.get()

    @property
    def user_settings_path(self) -> Path:
        return safe_resolve(self.current_user_root_path, "settings")

    def user_root_path(self, user_id: str = "", email: str = "") -> Path:
        user_folder = self._user_folder_name(user_id, email)
        return safe_resolve(self.base_novel_repo_path, "users", user_folder)

    def user_repo_path(self, user_id: str = "", email: str = "") -> Path:
        return safe_resolve(self.user_root_path(user_id, email), "novel_repo")

    @contextmanager
    def user_scope(self, user_id: str, email: str = "", is_admin: bool = False):
        user_folder = self._user_folder_name(user_id, email)
        self.ensure_user_repo_structure(user_id, email=email, is_admin=is_admin)
        id_token = _active_user_id.set(str(user_id or ""))
        folder_token = _active_user_folder.set(user_folder)
        try:
            yield
        finally:
            _active_user_folder.reset(folder_token)
            _active_user_id.reset(id_token)

    @contextmanager
    def user_folder_scope(self, user_folder: str):
        """Activate an existing user repository without creating or seeding it."""
        folder_token = _active_user_folder.set(self._safe_user_folder_name(user_folder))
        try:
            yield
        finally:
            _active_user_folder.reset(folder_token)

    def ensure_user_repo_structure(self, user_id: str, email: str = "", is_admin: bool = False) -> Path:
        user_root_path = self.user_root_path(user_id, email)
        user_root_path.mkdir(parents=True, exist_ok=True)
        safe_resolve(user_root_path, "settings").mkdir(parents=True, exist_ok=True)
        user_repo_path = safe_resolve(user_root_path, "novel_repo")
        self.ensure_repo_structure(user_repo_path)
        self._seed_user_repo_defaults(user_repo_path, user_id, email=email, is_admin=is_admin)
        return user_repo_path

    def ensure_repo_structure(self, repo_path: Optional[Path] = None):
        """确保小说仓库目录结构存在"""
        repo_path = Path(repo_path or self.novel_repo_path)
        repo_path.mkdir(parents=True, exist_ok=True)

        # 创建全局配置文件
        global_config_path = repo_path / "global_config.json"
        if not global_config_path.exists():
            global_config = {
                "ai_provider": "mock",
                "max_versions": 100,
                "created_at": datetime.utcnow().isoformat()
            }
            atomic_write_json(global_config_path, global_config)

    def _seed_user_repo_defaults(self, user_repo_path: Path, user_id: str, email: str = "", is_admin: bool = False) -> None:
        marker_path = user_repo_path / ".user_repo_initialized"
        marker = self._read_user_repo_marker(marker_path)
        is_initialized = bool(marker)
        normalized_email = str(email or "").strip().lower()
        owns_legacy_data = normalized_email == LEGACY_DATA_OWNER_EMAIL
        legacy_data_copied = marker.get("legacy_data_owner_email") == LEGACY_DATA_OWNER_EMAIL

        if owns_legacy_data:
            if not is_initialized or not legacy_data_copied:
                self._copy_legacy_owner_data(user_repo_path)
                legacy_data_copied = True
            self._copy_legacy_owner_settings(user_repo_path.parent, user_id)
        else:
            prompt_defaults_copied = marker.get("prompt_defaults_owner_email") == LEGACY_DATA_OWNER_EMAIL
            if not prompt_defaults_copied or not (user_repo_path / "ai_prompts").exists():
                self._copy_prompt_defaults(user_repo_path)
                marker["prompt_defaults_owner_email"] = LEGACY_DATA_OWNER_EMAIL

        try:
            atomic_write_json(
                marker_path,
                {
                    "user_id": user_id,
                    "email": normalized_email,
                    "user_folder": self._user_folder_name(user_id, email),
                    "initialized_at": datetime.utcnow().isoformat(),
                    "is_admin": bool(is_admin),
                    "legacy_data_owner_email": LEGACY_DATA_OWNER_EMAIL if legacy_data_copied else "",
                    "prompt_defaults_owner_email": marker.get("prompt_defaults_owner_email", ""),
                },
            )
        except Exception:
            logger.warning("Failed to write user repo initialization marker", exc_info=True)

    def _read_user_repo_marker(self, marker_path: Path) -> dict:
        if not marker_path.exists():
            return {}
        try:
            with open(marker_path, "r", encoding="utf-8") as f:
                marker = json.load(f)
            return marker if isinstance(marker, dict) else {}
        except Exception:
            return {}

    def _copy_prompt_defaults(self, user_repo_path: Path) -> None:
        owner_repo_path = self.user_repo_path(email=LEGACY_DATA_OWNER_EMAIL)
        sources = [
            "ai_prompts",
            "ai_character_prompts.json",
            "ai_prompt_overrides.json",
        ]

        for name in sources:
            source = owner_repo_path / name
            target = user_repo_path / name
            if not source.exists() or target.exists():
                continue
            try:
                if source.is_dir():
                    shutil.copytree(
                        source,
                        target,
                        ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
                    )
                else:
                    shutil.copy2(source, target)
            except Exception:
                logger.warning("Failed to seed user prompt default from %s", source, exc_info=True)

    def _copy_legacy_owner_data(self, user_repo_path: Path) -> None:
        for source in self.base_novel_repo_path.iterdir():
            if source.name in {"users", "user_data", "deleted"}:
                continue
            if source.name.startswith("."):
                continue
            should_copy = (
                source.name in {"global_writing_goals.json", "ai_character_prompts.json", "ai_prompts"}
                or (source.is_dir() and re.match(r"^\d{3}_", source.name))
            )
            if not should_copy:
                continue

            target = user_repo_path / source.name
            if target.exists():
                continue

            try:
                if source.is_dir():
                    shutil.copytree(source, target)
                else:
                    shutil.copy2(source, target)
            except Exception:
                logger.warning("Failed to copy legacy owner data from %s", source, exc_info=True)

    def _copy_legacy_owner_settings(self, user_root_path: Path, user_id: str) -> None:
        target_settings_path = safe_resolve(user_root_path, "settings")
        target_settings_path.mkdir(parents=True, exist_ok=True)

        target_model_config = safe_resolve(target_settings_path, "model-config.json")
        if target_model_config.exists():
            return

        legacy_user_data_path = self.base_novel_repo_path / "user_data"
        if not legacy_user_data_path.exists():
            return

        candidates = []
        safe_user_id = self._safe_user_id(user_id)
        direct_candidate = legacy_user_data_path / safe_user_id / "model-config.json"
        if direct_candidate.exists() and direct_candidate.is_file():
            candidates.append(direct_candidate)

        root_candidate = legacy_user_data_path / "model-config.json"
        if root_candidate.exists() and root_candidate.is_file() and root_candidate not in candidates:
            candidates.append(root_candidate)

        for candidate in legacy_user_data_path.glob("*/model-config.json"):
            if candidate.exists() and candidate.is_file() and candidate not in candidates:
                candidates.append(candidate)

        source = candidates[0] if len(candidates) == 1 or direct_candidate in candidates else None
        if not source:
            return

        try:
            shutil.copy2(source, target_model_config)
        except Exception:
            logger.warning("Failed to copy legacy owner model config from %s", source, exc_info=True)

    def create_novel_directory(self, slug: str, title: str, meta: dict) -> str:
        """创建小说目录结构，返回实际的小说目录名"""
        # 生成带编号的小说目录名
        novel_number = self._get_next_novel_number()
        novel_dir_name = f"{novel_number:03d}_{slug}_novel"
        novel_path = safe_resolve(self.novel_repo_path, novel_dir_name)
        if novel_path.exists():
            return None

        # 创建目录结构
        novel_path.mkdir()
        (novel_path / "characters").mkdir()
        (novel_path / "outlines").mkdir()
        (novel_path / "chapters").mkdir()
        (novel_path / "worldbuilding").mkdir()
        (novel_path / "ideas").mkdir()
        (novel_path / ".versions").mkdir()
        (novel_path / ".autosave_backups").mkdir()

        # 创建小说配置文件
        novel_config = {
            "novel_uuid": str(uuid.uuid4()),
            "title": title,
            "slug": slug,
            "meta": meta,
            "created_at": datetime.utcnow().isoformat(),
            "updated_at": datetime.utcnow().isoformat(),
            "settings": {
                "indent": 2,
                "auto_format": True
            }
        }

        config_path = novel_path / "novel_config.json"
        atomic_write_json(config_path, novel_config)

        return novel_dir_name

    def _get_next_novel_number(self) -> int:
        """获取下一个小说编号"""
        if not self.novel_repo_path.exists():
            return 1

        # 获取所有小说目录
        novel_dirs = [d for d in self.novel_repo_path.iterdir()
                     if d.is_dir() and not d.name.startswith('.') and not d.name.startswith('deleted')]

        # 提取所有已使用的编号
        used_numbers = set()
        for novel_dir in novel_dirs:
            # 匹配格式：001_slug_novel
            match = re.match(r'^(\d{3})_', novel_dir.name)
            if match:
                used_numbers.add(int(match.group(1)))

        # 找到下一个可用的编号
        next_number = 1
        while next_number in used_numbers:
            next_number += 1

        return next_number

    def get_novel_config(self, novel_id: str) -> Optional[dict]:
        """获取小说配置"""
        try:
            config_path = safe_resolve(self.novel_repo_path, novel_id, "novel_config.json", must_exist=True)
            with open(config_path, 'r', encoding='utf-8') as f:
                return json.load(f)
        except (PathTraversalError, FileNotFoundError, OSError, json.JSONDecodeError):
            return None

    def ensure_novel_uuid(self, novel_id: str) -> Optional[dict]:
        config = self.get_novel_config(novel_id)
        if not config:
            return None
        if config.get("novel_uuid"):
            return config
        config["novel_uuid"] = str(uuid.uuid4())
        try:
            config_path = safe_resolve(self.novel_repo_path, novel_id, "novel_config.json", must_exist=True)
            atomic_write_json(config_path, config)
            return config
        except (PathTraversalError, FileNotFoundError, OSError, TypeError, ValueError):
            return None

    def update_novel_config(self, novel_id: str, config: dict) -> bool:
        """更新小说配置"""
        try:
            config_path = safe_resolve(self.novel_repo_path, novel_id, "novel_config.json", must_exist=True)
            config["updated_at"] = datetime.utcnow().isoformat()
            atomic_write_json(config_path, config)
            return True
        except (PathTraversalError, FileNotFoundError, OSError, TypeError, ValueError):
            return False

    def list_novels(self) -> List[dict]:
        """列出所有小说"""
        novels = []
        for novel_dir in self.novel_repo_path.iterdir():
            if novel_dir.is_dir() and not novel_dir.name.startswith('.') and not novel_dir.name.startswith('deleted'):
                config = self.get_novel_config(novel_dir.name)
                if config:
                    novels.append({
                        "id": novel_dir.name,
                        "title": config.get("title", novel_dir.name),
                        "slug": config.get("slug", novel_dir.name),
                        "updated_at": config.get("updated_at", ""),
                        "meta": config.get("meta", {})
                    })
        # 按编号排序
        novels.sort(key=lambda x: self._extract_novel_number(x["id"]))
        return novels

    def _extract_novel_number(self, novel_id: str) -> int:
        """从小说ID中提取编号用于排序"""
        match = re.match(r'^(\d{3})_', novel_id)
        if match:
            return int(match.group(1))
        return 999  # 没有编号的排在最后

    def write_chapter(
        self,
        novel_id: str,
        chapter_title: str,
        content: str,
        order: int = None,
        file_format: str = 'txt',
        version_type: str = "manual",
    ) -> Optional[str]:
        """写入章节文件

        Args:
            novel_id: 小说ID
            chapter_title: 章节标题
            content: 章节内容
            order: 章节顺序
            file_format: 文件格式，支持 'txt' 或 'md'
        """
        try:
            novel_path = safe_resolve(self.novel_repo_path, novel_id, must_exist=True)
        except (PathTraversalError, FileNotFoundError):
            return None

        # 确保章节目录存在
        chapters_path = novel_path / "chapters"
        chapters_path.mkdir(exist_ok=True)

        # 验证文件格式
        if file_format not in ['txt', 'md']:
            file_format = 'txt'

        # 使用自动编号工具生成文件名
        from app.utils.file_naming import FileNamingUtils
        chapter_filename = FileNamingUtils.generate_numbered_filename(
            base_name=chapter_title,
            directory=chapters_path,
            extension=f'.{file_format}',
            custom_number=order
        )
        chapter_path = safe_resolve(chapters_path, chapter_filename)

        try:
            # 写入章节内容
            if version_type == "autosave":
                return self.create_autosave_snapshot(novel_id, chapter_filename, content)
            atomic_write_text(chapter_path, content)

            # 创建版本快照
            if version_type == "manual":
                self._mark_versionless_write(chapter_path)
                return "manual-save"
            return self.create_version_snapshot(novel_id, chapter_path, version_type=version_type)
        except Exception as e:
            # 改进错误处理，记录具体错误信息
            import logging
            logger = logging.getLogger(__name__)
            logger.error(f"写入章节失败: novel_id={novel_id}, title={chapter_title}, error={str(e)}")
            return None

    def _mark_versionless_write(self, chapter_path: Path) -> None:
        try:
            resolved = Path(chapter_path).resolve()
            stat = resolved.stat()
        except OSError:
            return
        with self._versionless_write_lock:
            self._versionless_write_signatures[resolved] = (stat.st_mtime_ns, stat.st_size)

    def consume_versionless_write(self, chapter_path: Path, signature: tuple[int, int]) -> bool:
        resolved = Path(chapter_path).resolve()
        with self._versionless_write_lock:
            expected = self._versionless_write_signatures.pop(resolved, None)
        return expected == signature

    def _mark_versionless_delete(self, chapter_path: Path) -> None:
        with self._versionless_delete_lock:
            self._versionless_delete_paths.add(Path(chapter_path).resolve())

    def consume_versionless_delete(self, chapter_path: Path) -> bool:
        resolved = Path(chapter_path).resolve()
        with self._versionless_delete_lock:
            if resolved not in self._versionless_delete_paths:
                return False
            self._versionless_delete_paths.remove(resolved)
            return True

    def create_autosave_snapshot(
        self,
        novel_id: str,
        chapter_filename: str,
        content: str,
        min_interval_seconds: int = AUTOSAVE_MIN_INTERVAL_SECONDS,
    ) -> str:
        """Save editor content into .versions without changing the chapter file."""
        try:
            novel_path = safe_resolve(self.novel_repo_path, novel_id, must_exist=True)
            chapter_path = safe_resolve(novel_path, "chapters", chapter_filename, must_exist=True)
            original_file = chapter_path.relative_to(novel_path).as_posix()
            versions_path = safe_resolve(novel_path, ".versions")
            versions_path.mkdir(exist_ok=True)
        except (PathTraversalError, FileNotFoundError, ValueError, OSError):
            return ""

        content_hash = hashlib.md5(content.encode("utf-8")).hexdigest()
        with self._version_snapshot_lock:
            autosaves = [
                item
                for item in self.list_versions(novel_id, original_file=original_file)
                if item.get("version_type") == "autosave"
            ]
            latest = autosaves[0] if autosaves else None
            now = datetime.utcnow()

            if latest:
                latest_at = self._version_timestamp_sort_key(latest)
                if latest.get("file_hash") == content_hash:
                    return str(latest.get("version_id") or "")
                if (now - latest_at).total_seconds() < max(0, min_interval_seconds):
                    return str(latest.get("version_id") or "")

            version_id = str(uuid.uuid4())
            snapshot_name = self._unique_snapshot_name(
                versions_path,
                f"{chapter_path.stem}_{now.strftime('%Y%m%d_%H%M%S')}",
                chapter_path.suffix,
            )
            atomic_write_text(versions_path / snapshot_name, content)
            atomic_write_json(versions_path / f"{version_id}.json", {
                "version_id": version_id,
                "timestamp": now.isoformat(),
                "original_file": original_file,
                "snapshot_file": snapshot_name,
                "file_hash": content_hash,
                "version_type": "autosave",
                "track_for_stats": False,
            })
            self._prune_autosave_versions(versions_path, original_file, VERSION_LIMIT_PER_FILE)
            return version_id

    def read_chapter(self, novel_id: str, chapter_filename: str) -> Optional[str]:
        """读取章节内容"""
        try:
            novel_path = safe_resolve(self.novel_repo_path, novel_id, must_exist=True)
            chapters_path = safe_resolve(novel_path, "chapters", must_exist=True)
            chapter_path = safe_resolve(chapters_path, chapter_filename, must_exist=True)
            with open(chapter_path, 'r', encoding='utf-8') as f:
                return f.read()
        except (PathTraversalError, FileNotFoundError, OSError):
            return None

    def list_chapters(self, novel_id: str) -> List[dict]:
        """列出小说的所有章节，支持txt和md文件"""
        try:
            chapters_path = safe_resolve(self.novel_repo_path, novel_id, "chapters", must_exist=True)
        except (PathTraversalError, FileNotFoundError):
            return []

        chapters = []
        # 支持 .txt 和 .md 文件
        for pattern in ["*.txt", "*.md"]:
            for chapter_file in chapters_path.glob(pattern):
                stat = chapter_file.stat()
                chapters.append({
                    "filename": chapter_file.name,
                    "path": str(chapter_file.relative_to(self.novel_repo_path)),
                    "modified_time": datetime.fromtimestamp(stat.st_mtime).isoformat(),
                    "size": stat.st_size,
                    "file_format": chapter_file.suffix[1:]  # 去掉点号
                })

        # 排序：优先按三位数前缀排序，其次按文件名
        def sort_key(item: dict):
            name = item.get("filename", "")
            base = Path(name).stem
            # 兼容 001_ / 001. / 001 空格 等多种分隔
            num_part = base.split('_', 1)[0].split(' ', 1)[0].split('.', 1)[0]
            if num_part.isdigit():
                return (0, int(num_part), name)
            return (1, name)
        return sorted(chapters, key=sort_key)

    def create_version_snapshot(
        self,
        novel_id: str,
        file_path: Path,
        version_type: str = "manual",
        track_for_stats: bool = True,
    ) -> str:
        """创建文件版本快照"""
        try:
            novel_path = safe_resolve(self.novel_repo_path, novel_id, must_exist=True)
            file_path = Path(file_path).resolve()
            file_path.relative_to(novel_path.resolve())
        except (PathTraversalError, FileNotFoundError, ValueError, OSError):
            return ""

        versions_path = safe_resolve(novel_path, ".versions")

        # 确保版本目录存在
        versions_path.mkdir(exist_ok=True)

        # 生成版本ID
        version_id = str(uuid.uuid4())
        now = datetime.utcnow()
        timestamp = now.strftime("%Y%m%d_%H%M%S")

        # 生成快照文件名
        original_name = file_path.stem
        extension = file_path.suffix
        if version_type == "autosave":
            readable_timestamp = now.strftime("%m%d_%H%M%S")
            snapshot_name = self._unique_snapshot_name(
                versions_path,
                f"{original_name}_{readable_timestamp}",
                extension,
            )
        else:
            snapshot_name = f"{original_name}_{timestamp}_{version_id[:8]}{extension}"
        snapshot_path = versions_path / snapshot_name

        try:
            # 复制文件到版本目录
            shutil.copy2(file_path, snapshot_path)

            original_file = file_path.relative_to(novel_path).as_posix()
            file_hash = self.get_file_hash(file_path)

            # 记录版本信息
            version_info = {
                "version_id": version_id,
                "timestamp": now.isoformat(),
                "original_file": original_file,
                "snapshot_file": snapshot_name,
                "file_hash": file_hash,
                "version_type": version_type,
                "track_for_stats": bool(track_for_stats),
            }

            version_info_path = versions_path / f"{version_id}.json"
            atomic_write_json(version_info_path, version_info)

            self._prune_versions(
                versions_path=versions_path,
                original_file=original_file,
                keep=VERSION_LIMIT_PER_FILE,
            )

            return version_id
        except Exception:
            return ""

    def create_version_snapshot_if_changed(
        self,
        novel_id: str,
        file_path: Path,
        version_type: str = "external",
        track_for_stats: bool = True,
    ) -> str:
        """Create a snapshot only when the latest snapshot has different content."""
        try:
            novel_path = safe_resolve(self.novel_repo_path, novel_id, must_exist=True)
            file_path = Path(file_path).resolve()
            file_path.relative_to(novel_path.resolve())
            original_file = file_path.relative_to(novel_path).as_posix()
            current_hash = self.get_file_hash(file_path)
            if not current_hash:
                return ""
        except (PathTraversalError, FileNotFoundError, ValueError, OSError):
            return ""

        with self._version_snapshot_lock:
            recent_versions = self.list_versions(novel_id, original_file=original_file, limit=1)
            if recent_versions and recent_versions[0].get("file_hash") == current_hash:
                return ""
            return self.create_version_snapshot(
                novel_id,
                file_path,
                version_type=version_type,
                track_for_stats=track_for_stats,
            )

    def _unique_snapshot_name(self, versions_path: Path, base_name: str, extension: str) -> str:
        candidate = f"{base_name}{extension}"
        suffix = 2
        while (versions_path / candidate).exists():
            candidate = f"{base_name}_{suffix}{extension}"
            suffix += 1
        return candidate

    def record_autosave_backup(
        self,
        novel_id: str,
        original_file: str,
        source_path: Path,
        version_id: str,
        timestamp: str,
        file_hash: str,
    ) -> bool:
        """Append an autosaved chapter copy into the per-file backup JSON."""
        try:
            novel_path = safe_resolve(self.novel_repo_path, novel_id, must_exist=True)
            source_path = Path(source_path).resolve()
            source_path.relative_to(novel_path.resolve())
            backups_path = safe_resolve(novel_path, ".autosave_backups")
            backups_path.mkdir(exist_ok=True)
        except (PathTraversalError, FileNotFoundError, ValueError, OSError):
            return False

        backup_key = hashlib.sha1(original_file.encode("utf-8")).hexdigest()[:16]
        backup_path = backups_path / f"{backup_key}.json"

        try:
            content = source_path.read_text(encoding="utf-8")
            if backup_path.exists():
                with open(backup_path, "r", encoding="utf-8") as f:
                    backup = json.load(f)
            else:
                backup = {
                    "original_file": original_file,
                    "created_at": timestamp,
                    "versions": [],
                }

            backup["original_file"] = original_file
            backup["updated_at"] = timestamp
            versions = backup.setdefault("versions", [])
            versions.append({
                "version_id": version_id,
                "timestamp": timestamp,
                "file_hash": file_hash,
                "size": len(content.encode("utf-8")),
                "content": content,
            })
            versions.sort(key=self._version_timestamp_sort_key)
            backup["versions"] = list(reversed(self._versions_with_day_anchor(
                list(reversed(versions)),
                VERSION_LIMIT_PER_FILE,
            )))
            atomic_write_json(backup_path, backup)

            return True
        except (OSError, TypeError, ValueError, json.JSONDecodeError):
            return False

    def _version_timestamp_sort_key(self, item: dict) -> datetime:
        try:
            return datetime.fromisoformat(str(item.get("timestamp") or ""))
        except (TypeError, ValueError):
            return datetime.min

    def _versions_with_day_anchor(self, newest_first: List[dict], keep: int) -> List[dict]:
        """Keep recent versions plus one older-day boundary anchor."""
        recent = newest_first[:max(0, keep)]
        if not recent:
            return []

        oldest_recent_date = self._version_timestamp_sort_key(recent[-1]).date()
        anchor = next(
            (
                item
                for item in newest_first[len(recent):]
                if self._version_timestamp_sort_key(item).date() < oldest_recent_date
            ),
            None,
        )
        return recent + ([anchor] if anchor else [])

    def _delete_version_artifacts(self, versions_path: Path, version_id: str) -> None:
        try:
            meta_path = safe_resolve(versions_path, f"{version_id}.json")
            if not meta_path.exists() or not meta_path.is_file():
                return

            with open(meta_path, "r", encoding="utf-8") as f:
                info = json.load(f)
            snapshot_name = info.get("snapshot_file")
            if snapshot_name:
                snapshot_path = safe_resolve(versions_path, snapshot_name)
                if snapshot_path.exists() and snapshot_path.is_file():
                    snapshot_path.unlink()
            meta_path.unlink()
        except (PathTraversalError, OSError, TypeError, ValueError, json.JSONDecodeError):
            return

    def _prune_versions(self, versions_path: Path, original_file: str, keep: int) -> None:
        file_versions: List[dict] = []
        for meta_file in versions_path.glob("*.json"):
            try:
                with open(meta_file, "r", encoding="utf-8") as f:
                    info = json.load(f)
                if info.get("original_file") != original_file:
                    continue
                file_versions.append(info)
            except (OSError, TypeError, ValueError, json.JSONDecodeError):
                continue

        file_versions.sort(key=self._version_timestamp_sort_key, reverse=True)
        retained_ids = {
            info.get("version_id")
            for info in self._versions_with_day_anchor(file_versions, keep)
        }
        for info in file_versions:
            version_id = info.get("version_id")
            if version_id and version_id not in retained_ids:
                self._delete_version_artifacts(versions_path, version_id)

    def _prune_autosave_versions(self, versions_path: Path, original_file: str, keep: int) -> None:
        autosaves = []
        for meta_file in versions_path.glob("*.json"):
            try:
                with open(meta_file, "r", encoding="utf-8") as file:
                    info = json.load(file)
            except (OSError, TypeError, ValueError, json.JSONDecodeError):
                continue
            if (
                isinstance(info, dict)
                and info.get("original_file") == original_file
                and info.get("version_type") == "autosave"
            ):
                autosaves.append(info)
        autosaves.sort(key=self._version_timestamp_sort_key, reverse=True)
        for info in autosaves[max(0, keep):]:
            version_id = info.get("version_id")
            if version_id:
                self._delete_version_artifacts(versions_path, version_id)

    def prune_all_versions(self, novel_id: str, keep: int = VERSION_LIMIT_PER_FILE) -> int:
        """Prune every file in a novel to its most recent versions."""
        try:
            versions_path = safe_resolve(self.novel_repo_path, novel_id, ".versions", must_exist=True)
        except (PathTraversalError, FileNotFoundError):
            return 0

        original_files = set()
        before_count = 0
        for meta_file in versions_path.glob("*.json"):
            try:
                with open(meta_file, "r", encoding="utf-8") as f:
                    info = json.load(f)
                original_file = info.get("original_file")
                if original_file:
                    original_files.add(original_file)
                    before_count += 1
            except (OSError, TypeError, ValueError, json.JSONDecodeError):
                continue

        for original_file in original_files:
            self._prune_versions(versions_path, original_file, keep)

        after_count = len(list(versions_path.glob("*.json")))
        return max(0, before_count - after_count)

    def list_versions(
        self,
        novel_id: str,
        original_file: Optional[str] = None,
        limit: Optional[int] = None,
        version_type: Optional[str] = None,
    ) -> List[dict]:
        """列出指定小说的版本快照信息。"""
        try:
            novel_path = safe_resolve(self.novel_repo_path, novel_id, must_exist=True)
            versions_path = safe_resolve(novel_path, ".versions", must_exist=True)
        except (PathTraversalError, FileNotFoundError):
            return []
        versions: List[dict] = []
        for meta_file in versions_path.glob("*.json"):
            try:
                with open(meta_file, 'r', encoding='utf-8') as f:
                    info = json.load(f)
                if original_file and info.get("original_file") != original_file:
                    continue
                if version_type and info.get("version_type") != version_type:
                    continue
                # 兼容性字段
                info["meta_file"] = meta_file.name
                versions.append(info)
            except Exception:
                continue
        # 按时间倒序
        sorted_versions = sorted(versions, key=lambda x: x.get("timestamp", ""), reverse=True)
        if limit is not None:
            return sorted_versions[:max(0, limit)]
        return sorted_versions

    def restore_version(self, novel_id: str, version_id: str) -> bool:
        """将指定版本快照恢复到其原始文件路径。"""
        try:
            novel_path = safe_resolve(self.novel_repo_path, novel_id, must_exist=True)
            versions_path = safe_resolve(novel_path, ".versions", must_exist=True)
        except (PathTraversalError, FileNotFoundError):
            return False
        # 读取元信息
        try:
            meta_path = safe_resolve(versions_path, f"{version_id}.json", must_exist=True)
            with open(meta_path, 'r', encoding='utf-8') as f:
                info = json.load(f)
            original_rel = info.get("original_file")
            snapshot_name = info.get("snapshot_file")
            if not original_rel or not snapshot_name:
                return False
            src_snapshot = safe_resolve(versions_path, snapshot_name, must_exist=True)
            dest_file = safe_resolve(novel_path, original_rel)
            dest_file.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src_snapshot, dest_file)
            self._mark_versionless_write(dest_file)
            # 更新 novel_config 的更新时间
            cfg = self.get_novel_config(novel_id)
            if cfg:
                cfg["updated_at"] = datetime.utcnow().isoformat()
                self.update_novel_config(novel_id, cfg)
            return True
        except (PathTraversalError, FileNotFoundError, OSError, json.JSONDecodeError):
            return False

    def cleanup_version_files(self, novel_id: str, older_than_days: Optional[int] = None) -> dict:
        """Delete version snapshots and prune autosave backups."""
        try:
            novel_path = safe_resolve(self.novel_repo_path, novel_id, must_exist=True)
            versions_path = safe_resolve(novel_path, ".versions")
            backups_path = safe_resolve(novel_path, ".autosave_backups")
        except (PathTraversalError, FileNotFoundError):
            return {"deleted_files": 0, "deleted_versions": 0, "pruned_backup_versions": 0, "freed_bytes": 0}

        cutoff = None
        if older_than_days is not None:
            cutoff = datetime.utcnow().timestamp() - (older_than_days * 86400)

        def is_old_timestamp(value: str) -> bool:
            if cutoff is None:
                return True
            try:
                return datetime.fromisoformat(value).timestamp() <= cutoff
            except (TypeError, ValueError):
                return False

        result = {
            "deleted_files": 0,
            "deleted_versions": 0,
            "pruned_backup_versions": 0,
            "freed_bytes": 0,
        }

        if versions_path.exists():
            for meta_file in versions_path.glob("*.json"):
                try:
                    with open(meta_file, "r", encoding="utf-8") as f:
                        info = json.load(f)
                    if not is_old_timestamp(info.get("timestamp", "")):
                        continue

                    snapshot_name = info.get("snapshot_file")
                    if snapshot_name:
                        snapshot_path = safe_resolve(versions_path, snapshot_name)
                        if snapshot_path.exists() and snapshot_path.is_file():
                            result["freed_bytes"] += snapshot_path.stat().st_size
                            snapshot_path.unlink()
                            result["deleted_files"] += 1

                    result["freed_bytes"] += meta_file.stat().st_size
                    meta_file.unlink()
                    result["deleted_files"] += 1
                    result["deleted_versions"] += 1
                except (PathTraversalError, OSError, TypeError, ValueError, json.JSONDecodeError):
                    continue

        if backups_path.exists():
            if cutoff is None:
                for backup_file in backups_path.glob("*.json"):
                    try:
                        result["freed_bytes"] += backup_file.stat().st_size
                        backup_file.unlink()
                        result["deleted_files"] += 1
                    except OSError:
                        continue
            else:
                for backup_file in backups_path.glob("*.json"):
                    try:
                        before_size = backup_file.stat().st_size
                        with open(backup_file, "r", encoding="utf-8") as f:
                            backup = json.load(f)
                        versions = backup.get("versions", [])
                        kept_versions = [
                            item for item in versions
                            if not is_old_timestamp(item.get("timestamp", ""))
                        ]
                        removed = len(versions) - len(kept_versions)
                        if removed <= 0:
                            continue
                        backup["versions"] = kept_versions
                        backup["updated_at"] = datetime.utcnow().isoformat()
                        atomic_write_json(backup_file, backup)
                        after_size = backup_file.stat().st_size
                        result["freed_bytes"] += max(0, before_size - after_size)
                        result["pruned_backup_versions"] += removed
                    except (OSError, TypeError, ValueError, json.JSONDecodeError):
                        continue

        return result

    def get_file_hash(self, file_path: Path) -> str:
        """获取文件哈希值"""
        try:
            with open(file_path, 'rb') as f:
                return hashlib.md5(f.read()).hexdigest()
        except Exception:
            return ""

    def write_character(self, novel_id: str, character_data: dict) -> Optional[str]:
        """写入角色文件"""
        try:
            novel_path = safe_resolve(self.novel_repo_path, novel_id, must_exist=True)
        except (PathTraversalError, FileNotFoundError):
            return None

        character_id = str(uuid.uuid4())
        character_filename = f"character_{character_id[:8]}.json"
        character_path = safe_resolve(novel_path, "characters", character_filename)

        character_data.update({
            "id": character_id,
            "created_at": datetime.utcnow().isoformat(),
            "updated_at": datetime.utcnow().isoformat()
        })

        try:
            atomic_write_json(character_path, character_data)
            return character_id
        except Exception:
            return None

    def read_character(self, novel_id: str, character_id: str) -> Optional[dict]:
        """读取角色数据"""
        try:
            characters_path = safe_resolve(self.novel_repo_path, novel_id, "characters", must_exist=True)
        except (PathTraversalError, FileNotFoundError):
            return None
        for character_file in characters_path.glob("*.json"):
            try:
                with open(character_file, 'r', encoding='utf-8') as f:
                    data = json.load(f)
                    if data.get("id") == character_id:
                        return data
            except Exception:
                continue
        return None

    def list_characters(self, novel_id: str) -> List[dict]:
        """列出小说的所有角色"""
        try:
            characters_path = safe_resolve(self.novel_repo_path, novel_id, "characters", must_exist=True)
        except (PathTraversalError, FileNotFoundError):
            return []

        characters = []
        for character_file in characters_path.glob("*.json"):
            try:
                with open(character_file, 'r', encoding='utf-8') as f:
                    data = json.load(f)
                    characters.append(data)
            except Exception:
                continue

        return sorted(characters, key=lambda x: x.get("created_at", ""))

    def update_character(self, novel_id: str, character_id: str, updated_data: dict) -> bool:
        """更新角色文件（就地覆盖，保留原文件名与id）"""
        try:
            characters_path = safe_resolve(self.novel_repo_path, novel_id, "characters", must_exist=True)
        except (PathTraversalError, FileNotFoundError):
            return False
        for character_file in characters_path.glob("*.json"):
            try:
                with open(character_file, 'r', encoding='utf-8') as f:
                    data = json.load(f)
                if data.get("id") != character_id:
                    continue
                # 保留id与created_at
                preserved = {
                    "id": data.get("id"),
                    "created_at": data.get("created_at")
                }
                merged = {**data, **updated_data, **preserved}
                merged["updated_at"] = datetime.utcnow().isoformat()
                atomic_write_json(character_file, merged)
                return True
            except Exception:
                continue
        return False

    def delete_character(self, novel_id: str, character_id: str) -> bool:
        """删除角色文件"""
        try:
            characters_path = safe_resolve(self.novel_repo_path, novel_id, "characters", must_exist=True)
        except (PathTraversalError, FileNotFoundError):
            return False

        for character_file in characters_path.glob("*.json"):
            try:
                with open(character_file, 'r', encoding='utf-8') as f:
                    data = json.load(f)
                if data.get("id") == character_id:
                    # 使用delete_file方法删除文件
                    return self.delete_file(novel_id, f"characters/{character_file.name}")
            except Exception:
                continue
        return False

    def delete_file(self, novel_id: str, relative_path: str) -> bool:
        """删除文件（移动到deleted目录）"""
        try:
            novel_path = safe_resolve(self.novel_repo_path, novel_id, must_exist=True)
            file_path = safe_resolve(novel_path, relative_path, must_exist=True)
        except (PathTraversalError, FileNotFoundError):
            return False

        # 创建deleted目录
        deleted_path = safe_resolve(novel_path, "deleted")
        deleted_path.mkdir(exist_ok=True)

        # 移动文件
        timestamp = datetime.utcnow().strftime("%Y%m%d_%H%M%S")
        deleted_filename = f"{timestamp}_{file_path.name}"
        deleted_file_path = deleted_path / deleted_filename

        is_chapter = str(relative_path).replace("\\", "/").startswith("chapters/")
        if is_chapter:
            self._mark_versionless_delete(file_path)
        try:
            shutil.move(str(file_path), str(deleted_file_path))
            return True
        except Exception:
            if is_chapter:
                self.consume_versionless_delete(file_path)
            return False

    def delete_novel(self, novel_id: str) -> bool:
        """删除整本小说（移动到仓库 deleted 目录）"""
        try:
            src_path = safe_resolve(self.novel_repo_path, novel_id, must_exist=True)
        except (PathTraversalError, FileNotFoundError):
            return False
        if not src_path.is_dir():
            return False
        config = self.ensure_novel_uuid(novel_id)
        deleted_root = safe_resolve(self.novel_repo_path, "deleted")
        deleted_root.mkdir(exist_ok=True)
        timestamp = datetime.utcnow().strftime("%Y%m%d_%H%M%S")
        dest_path = safe_resolve(deleted_root, f"{src_path.name}_{timestamp}")
        try:
            shutil.move(str(src_path), str(dest_path))
            if config:
                from app.services.writing_activity_service import WritingActivityService
                from app.services.writing_snapshot_service import WritingSnapshotService

                WritingActivityService(self).remove_novel(config["novel_uuid"])
                WritingSnapshotService(self).remove_novel(config["novel_uuid"])
            return True
        except Exception:
            return False

# 创建文件服务实例
file_service = FileService()
