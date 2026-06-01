import copy
import json
from pathlib import Path
from typing import Any, Dict, Optional

from app.services.file_service import file_service
from app.utils.safe_io import atomic_write_json, safe_resolve


PromptTree = Dict[str, Any]


class PromptConfigService:
    def _path(self, scope: str = "global", novel_id: Optional[str] = None) -> Path:
        normalized_scope = (scope or "global").strip().lower()
        if normalized_scope == "novel":
            if not novel_id:
                raise ValueError("novel_id is required for novel prompt scope")
            novel_path = safe_resolve(file_service.novel_repo_path, novel_id, must_exist=True)
            return safe_resolve(novel_path, "ai_prompt_overrides.json")
        return safe_resolve(file_service.novel_repo_path, "ai_prompt_overrides.json")

    def read_overrides(self, scope: str = "global", novel_id: Optional[str] = None) -> PromptTree:
        try:
            path = self._path(scope, novel_id)
        except Exception:
            return {}
        if not path.exists():
            return {}
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    def write_overrides(self, scope: str, novel_id: Optional[str], payload: Dict[str, Any]) -> PromptTree:
        incoming = self._extract_prompt_payload(payload)
        existing = self.read_overrides(scope, novel_id)
        merged = self._deep_merge(existing, incoming)
        path = self._path(scope, novel_id)
        path.parent.mkdir(parents=True, exist_ok=True)
        atomic_write_json(path, merged)
        return merged

    def delete_prompt_keys(
        self,
        scope: str,
        novel_id: Optional[str],
        prompt_keys: list[str],
        category: Optional[str] = None,
    ) -> PromptTree:
        existing = self.read_overrides(scope, novel_id)
        targets = [key for key in prompt_keys if key]
        if not targets:
            return existing

        if category:
            self._delete_keys(existing.get(category), targets)
        else:
            self._delete_keys(existing, targets)

        path = self._path(scope, novel_id)
        path.parent.mkdir(parents=True, exist_ok=True)
        atomic_write_json(path, existing)
        return existing

    def merged_prompts(
        self,
        defaults: PromptTree,
        scope: str = "global",
        novel_id: Optional[str] = None,
    ) -> PromptTree:
        merged = copy.deepcopy(defaults or {})
        merged = self._deep_merge(merged, self.read_overrides("global"))
        if (scope or "").strip().lower() == "novel" and novel_id:
            merged = self._deep_merge(merged, self.read_overrides("novel", novel_id))
        return merged

    def get_prompt(
        self,
        category: str,
        prompt_type: Optional[str] = None,
        novel_id: Optional[str] = None,
    ) -> Optional[Any]:
        merged = self.merged_prompts({}, "novel" if novel_id else "global", novel_id)
        value = self._get_nested_prompt(merged, category, prompt_type)
        if value is not None:
            return value

        if category == "summary" and prompt_type == "full_novel":
            return self._get_nested_prompt(merged, "full_summary", "full_novel")
        return None

    def _extract_prompt_payload(self, payload: Dict[str, Any]) -> PromptTree:
        if not isinstance(payload, dict):
            return {}
        raw = payload.get("prompts") if isinstance(payload.get("prompts"), dict) else payload
        return {
            key: value
            for key, value in raw.items()
            if key not in {"scope", "novel_id", "prompt_keys"}
        }

    def _deep_merge(self, base: PromptTree, override: PromptTree) -> PromptTree:
        result = copy.deepcopy(base or {})
        for key, value in (override or {}).items():
            if isinstance(value, dict) and isinstance(result.get(key), dict):
                result[key] = self._deep_merge(result[key], value)
            else:
                result[key] = copy.deepcopy(value)
        return result

    def _get_nested_prompt(self, tree: PromptTree, category: str, prompt_type: Optional[str]) -> Optional[Any]:
        category_value = tree.get(category)
        if category_value is None:
            return None
        if prompt_type is None:
            return category_value
        if not isinstance(category_value, dict):
            return category_value if prompt_type in {"default", ""} else None

        value = category_value.get(prompt_type)
        if isinstance(value, dict) and "random" in value:
            return value.get("random")
        return value

    def _delete_keys(self, node: Any, prompt_keys: list[str]) -> None:
        if not isinstance(node, dict):
            return
        for key in prompt_keys:
            node.pop(key, None)
        for value in list(node.values()):
            self._delete_keys(value, prompt_keys)


prompt_config_service = PromptConfigService()
