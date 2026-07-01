import copy
import json
from datetime import datetime
from pathlib import Path
from typing import Any, Dict

from app.services.file_service import file_service
from app.utils.safe_io import atomic_write_json, safe_resolve


class TruthStateService:
    """Manage structured, reviewable long-term facts for a novel."""

    TRUTH_FILES = {
        "current_state": {
            "label": "当前世界状态",
            "description": "角色位置、已知信息、关系和当前冲突。",
            "entries_key": "facts",
            "default": {"facts": []},
        },
        "resource_ledger": {
            "label": "资源账本",
            "description": "物品、金钱、能力、伤势和其他可消耗资源。",
            "entries_key": "resources",
            "default": {"resources": []},
        },
        "pending_hooks": {
            "label": "未闭合伏笔",
            "description": "尚未回收的伏笔、承诺、谜团和冲突。",
            "entries_key": "hooks",
            "default": {"hooks": []},
        },
        "subplot_board": {
            "label": "支线进度板",
            "description": "各支线当前阶段、最近推进和停滞风险。",
            "entries_key": "subplots",
            "default": {"subplots": []},
        },
        "emotional_arcs": {
            "label": "情感弧线",
            "description": "主要角色的情绪变化、关系张力和成长节点。",
            "entries_key": "arcs",
            "default": {"arcs": []},
        },
        "character_matrix": {
            "label": "角色信息边界",
            "description": "角色之间的关系、见面记录和各自已知信息。",
            "entries_key": "relationships",
            "default": {"relationships": []},
        },
        "chapter_summaries": {
            "label": "章节事实索引",
            "description": "已通过审计的章节摘要、哈希和提交记录。",
            "entries_key": "chapters",
            "default": {"chapters": []},
        },
    }

    def __init__(self, file_service_instance=None):
        self.file_service = file_service_instance or file_service

    def _novel_path(self, novel_id: str) -> Path:
        return safe_resolve(self.file_service.novel_repo_path, novel_id, must_exist=True)

    def _truth_dir(self, novel_id: str) -> Path:
        return safe_resolve(self._novel_path(novel_id), "truth")

    def _definition(self, truth_key: str) -> Dict[str, Any]:
        definition = self.TRUTH_FILES.get(truth_key)
        if not definition:
            raise ValueError(f"未知事实文件: {truth_key}")
        return definition

    def _path(self, novel_id: str, truth_key: str) -> Path:
        self._definition(truth_key)
        return safe_resolve(self._truth_dir(novel_id), f"{truth_key}.json")

    def _default_payload(self, truth_key: str) -> Dict[str, Any]:
        payload = copy.deepcopy(self._definition(truth_key)["default"])
        payload["schema_version"] = 1
        payload["updated_at"] = ""
        return payload

    def _safe_int(self, value: Any, default: int = 0) -> int:
        try:
            return int(value)
        except (TypeError, ValueError):
            return default

    def initialize(self, novel_id: str) -> list[Dict[str, Any]]:
        truth_dir = self._truth_dir(novel_id)
        truth_dir.mkdir(parents=True, exist_ok=True)
        for truth_key in self.TRUTH_FILES:
            path = self._path(novel_id, truth_key)
            if not path.exists():
                payload = self._default_payload(truth_key)
                payload["updated_at"] = datetime.utcnow().isoformat()
                atomic_write_json(path, payload)
        return self.describe(novel_id)

    def read(self, novel_id: str, truth_key: str) -> Dict[str, Any]:
        path = self._path(novel_id, truth_key)
        if not path.exists():
            return self._default_payload(truth_key)
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise ValueError(f"事实文件无法读取: {truth_key}") from exc
        if not isinstance(payload, dict):
            raise ValueError(f"事实文件必须是 JSON 对象: {truth_key}")
        return payload

    def _save_history(self, novel_id: str, truth_key: str, payload: Dict[str, Any]) -> None:
        history_dir = safe_resolve(
            self._novel_path(novel_id),
            ".longform",
            "truth_history",
            truth_key,
        )
        history_dir.mkdir(parents=True, exist_ok=True)
        timestamp = datetime.utcnow().strftime("%Y%m%d%H%M%S%f")
        atomic_write_json(safe_resolve(history_dir, f"{timestamp}.json"), payload)

    def write(self, novel_id: str, truth_key: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        definition = self._definition(truth_key)
        if not isinstance(payload, dict):
            raise ValueError("事实文件内容必须是 JSON 对象")

        entries_key = definition["entries_key"]
        entries = payload.get(entries_key, [])
        if not isinstance(entries, list):
            raise ValueError(f"{entries_key} 必须是数组")

        path = self._path(novel_id, truth_key)
        path.parent.mkdir(parents=True, exist_ok=True)
        if path.exists():
            self._save_history(novel_id, truth_key, self.read(novel_id, truth_key))

        normalized = copy.deepcopy(payload)
        normalized["schema_version"] = self._safe_int(normalized.get("schema_version"), 1)
        normalized["updated_at"] = datetime.utcnow().isoformat()
        atomic_write_json(path, normalized)
        return normalized

    def describe(self, novel_id: str) -> list[Dict[str, Any]]:
        result = []
        for truth_key, definition in self.TRUTH_FILES.items():
            path = self._path(novel_id, truth_key)
            status = "missing"
            payload = self._default_payload(truth_key)
            error = ""
            if path.exists():
                try:
                    payload = self.read(novel_id, truth_key)
                    status = "ready"
                except ValueError as exc:
                    status = "invalid"
                    error = str(exc)

            entries = payload.get(definition["entries_key"], [])
            result.append(
                {
                    "key": truth_key,
                    "label": definition["label"],
                    "description": definition["description"],
                    "entries_key": definition["entries_key"],
                    "status": status,
                    "entry_count": len(entries) if isinstance(entries, list) else 0,
                    "updated_at": payload.get("updated_at", ""),
                    "path": str(path.relative_to(self.file_service.novel_repo_path)),
                    "data": payload,
                    "error": error,
                }
            )
        return result

    def collect_context(self, novel_id: str, per_file_limit: int = 1800) -> str:
        chunks = []
        for truth_file in self.describe(novel_id):
            if truth_file["status"] != "ready":
                continue
            rendered = json.dumps(truth_file["data"], ensure_ascii=False, indent=2)
            if len(rendered) > per_file_limit:
                rendered = rendered[:per_file_limit] + "\n...[事实文件已截断]"
            chunks.append(f"## {truth_file['label']}\n{rendered}")
        return "\n\n".join(chunks) or "暂无已初始化的事实文件。"

    def append_chapter_summary(
        self,
        novel_id: str,
        *,
        chapter_order: int,
        chapter_title: str,
        commit_id: str,
        content_hash: str,
        content_units: int,
        summary: str,
        created_at: str,
        novel_path: Path | None = None,
    ) -> str:
        truth_key = "chapter_summaries"
        resolved_novel_path = Path(novel_path).resolve() if novel_path else self._novel_path(novel_id)
        path = safe_resolve(resolved_novel_path, "truth", f"{truth_key}.json")
        if path.exists():
            try:
                payload = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError) as exc:
                raise ValueError(f"事实文件无法读取: {truth_key}") from exc
            if not isinstance(payload, dict):
                raise ValueError(f"事实文件必须是 JSON 对象: {truth_key}")
        else:
            payload = self._default_payload(truth_key)
        previous_payload = copy.deepcopy(payload)
        chapters = payload.get("chapters", [])
        if not isinstance(chapters, list):
            chapters = []

        entry = {
            "chapter_order": int(chapter_order),
            "chapter_title": chapter_title,
            "commit_id": commit_id,
            "content_sha256": content_hash,
            "content_units": int(content_units or 0),
            "summary": summary,
            "accepted_at": created_at,
        }
        chapters = [
            item
            for item in chapters
            if not isinstance(item, dict) or self._safe_int(item.get("chapter_order")) != int(chapter_order)
        ]
        chapters.append(entry)
        chapters.sort(key=lambda item: self._safe_int(item.get("chapter_order")) if isinstance(item, dict) else 0)
        payload["chapters"] = chapters
        if path.exists():
            history_dir = safe_resolve(resolved_novel_path, ".longform", "truth_history", truth_key)
            history_dir.mkdir(parents=True, exist_ok=True)
            timestamp = datetime.utcnow().strftime("%Y%m%d%H%M%S%f")
            atomic_write_json(safe_resolve(history_dir, f"{timestamp}.json"), previous_payload)
        path.parent.mkdir(parents=True, exist_ok=True)
        payload["schema_version"] = self._safe_int(payload.get("schema_version"), 1)
        payload["updated_at"] = datetime.utcnow().isoformat()
        atomic_write_json(path, payload)
        return str(path.relative_to(resolved_novel_path.parent))

    def _read_run_records(self, directory: Path) -> list[Dict[str, Any]]:
        if not directory.exists():
            return []
        records = []
        for path in directory.glob("*.json"):
            try:
                payload = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(payload, dict):
                    payload["_file_path"] = str(path.relative_to(self.file_service.novel_repo_path))
                    records.append(payload)
            except (OSError, json.JSONDecodeError):
                continue
        return sorted(records, key=lambda item: str(item.get("created_at", "")), reverse=True)

    def workspace(self, novel_id: str) -> Dict[str, Any]:
        novel_path = self._novel_path(novel_id)
        truth_files = self.describe(novel_id)
        contracts = self._read_run_records(safe_resolve(novel_path, ".longform", "contracts"))
        commits = self._read_run_records(safe_resolve(novel_path, ".longform", "commits"))

        accepted = sum(1 for item in commits if item.get("status") == "accepted")
        rejected = sum(1 for item in commits if item.get("status") == "rejected")
        blocking_issues = sum(
            len(item.get("review_result", {}).get("blocking_issues", []))
            for item in commits
            if isinstance(item.get("review_result"), dict)
        )
        ready_truth_files = sum(1 for item in truth_files if item["status"] == "ready")

        return {
            "truth_files": truth_files,
            "recent_contracts": contracts[:10],
            "recent_commits": commits[:10],
            "metrics": {
                "truth_files_ready": ready_truth_files,
                "truth_files_total": len(truth_files),
                "contracts_total": len(contracts),
                "commits_total": len(commits),
                "accepted_commits": accepted,
                "rejected_commits": rejected,
                "blocking_issues": blocking_issues,
                "acceptance_rate": round(accepted / len(commits), 4) if commits else None,
            },
        }


truth_state_service = TruthStateService()
