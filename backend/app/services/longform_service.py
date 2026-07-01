import hashlib
import json
import logging
import re
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, Iterable, Optional

from app.services.ai_service import ai_service
from app.services.file_service import file_service
from app.services.prompt_config_service import prompt_config_service
from app.services.prompt_library_service import prompt_library_service
from app.services.truth_state_service import truth_state_service
from app.utils.safe_io import atomic_write_json, atomic_write_text, safe_resolve

logger = logging.getLogger(__name__)


class LongformService:
    """Long-form generation orchestration inspired by word-flower's pipeline."""

    TEXT_LIMITS = {
        "novel_info": 1800,
        "outline": 9000,
        "characters": 6000,
        "recent_chapters": 7000,
        "summaries": 7000,
        "memories": 7000,
        "truth": 9000,
        "current_content": 5000,
    }

    DEFAULT_CONTEXT_BUDGET = 28000
    CONTEXT_PRIORITY_BUDGETS = [
        ("NOVEL_INFO", 1800),
        ("TRUTH_CONTEXT", 5000),
        ("OUTLINE_CONTEXT", 5500),
        ("CHARACTER_CONTEXT", 4000),
        ("RECENT_CHAPTERS", 5500),
        ("SUMMARY_CONTEXT", 3000),
        ("MEMORY_CONTEXT", 2200),
    ]

    def _novel_path(self, novel_id: str) -> Path:
        return safe_resolve(file_service.novel_repo_path, novel_id, must_exist=True)

    def _truncate(self, text: str, limit: int) -> str:
        text = (text or "").strip()
        if len(text) <= limit:
            return text
        return text[:limit] + f"\n...[已截断，原始长度 {len(text)} 字符]"

    def _truncate_for_budget(self, text: str, limit: int) -> str:
        text = (text or "").strip()
        if limit <= 0:
            return ""
        if len(text) <= limit:
            return text

        marker = f"\n...[已按上下文预算截断，原始长度 {len(text)} 字符]"
        if limit <= len(marker):
            return text[:limit]
        return text[: limit - len(marker)] + marker

    def _read_text(self, path: Path, limit: Optional[int] = None) -> str:
        try:
            content = path.read_text(encoding="utf-8").strip()
            return self._truncate(content, limit) if limit else content
        except Exception as exc:
            logger.warning("读取文件失败 %s: %s", path, exc)
            return ""

    def _load_prompt(self, prompt_type: str) -> str:
        try:
            override = prompt_config_service.get_prompt("longform", prompt_type)
            if isinstance(override, str):
                return override

            prompt = prompt_library_service.get_prompt("longform", prompt_type)
            if isinstance(prompt, str):
                return prompt
            raise ValueError(f"Unknown longform prompt: {prompt_type}")
        except Exception as exc:
            raise ValueError(f"长篇提示词不存在或加载失败: {prompt_type}") from exc

    def _replace(self, template: str, values: Dict[str, Any]) -> str:
        prompt = template
        for key, value in values.items():
            if isinstance(value, (dict, list)):
                rendered = json.dumps(value, ensure_ascii=False, indent=2)
            else:
                rendered = "" if value is None else str(value)
            prompt = prompt.replace("{" + key + "}", rendered)
        return re.sub(r"\{[A-Z_][A-Z0-9_]*\}", "", prompt)

    def _extract_order(self, path: Path) -> int:
        match = re.match(r"^(\d+)", path.stem)
        if match:
            return int(match.group(1))
        match = re.search(r"chapter[_-]?(\d+)", path.stem, flags=re.IGNORECASE)
        if match:
            return int(match.group(1))
        return 999999

    def _iter_text_files(self, directory: Path) -> Iterable[Path]:
        if not directory.exists():
            return []
        files = [
            path
            for path in directory.iterdir()
            if path.is_file() and path.suffix.lower() in {".md", ".txt"}
        ]
        return sorted(files, key=lambda path: (self._extract_order(path), path.name))

    def _collect_novel_info(self, novel_path: Path) -> str:
        config_file = novel_path / "novel_config.json"
        if not config_file.exists():
            return "未找到 novel_config.json。"
        try:
            config = json.loads(config_file.read_text(encoding="utf-8"))
            meta = config.get("meta", {})
            fields = {
                "标题": meta.get("title") or config.get("title") or novel_path.name,
                "类型": meta.get("genre", ""),
                "简介": meta.get("description", ""),
                "目标篇幅": meta.get("target_length", ""),
                "目标章节": meta.get("target_chapters", ""),
                "目标字数": meta.get("target_word_count", ""),
                "标签": meta.get("tags", []),
                "写作风格": meta.get("writing_style", ""),
                "视角": meta.get("pov", ""),
                "节奏": meta.get("pacing", ""),
            }
            return self._truncate(json.dumps(fields, ensure_ascii=False, indent=2), self.TEXT_LIMITS["novel_info"])
        except Exception as exc:
            logger.warning("读取小说配置失败 %s: %s", config_file, exc)
            return "小说配置读取失败。"

    def _collect_outlines(self, novel_path: Path) -> str:
        chunks = []
        for path in self._iter_text_files(novel_path / "outlines"):
            content = self._read_text(path, 1800)
            if content:
                chunks.append(f"### {path.stem}\n{content}")
        return self._truncate("\n\n".join(chunks), self.TEXT_LIMITS["outline"]) or "暂无大纲。"

    def _collect_characters(self, novel_path: Path) -> str:
        characters_dir = novel_path / "characters"
        if not characters_dir.exists():
            return "暂无角色设定。"

        chunks = []
        for path in sorted(characters_dir.glob("*.json"), key=lambda item: item.name):
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
            except Exception as exc:
                logger.warning("读取角色文件失败 %s: %s", path, exc)
                continue

            if isinstance(data, list):
                items = data
            else:
                items = [data]

            for item in items:
                if not isinstance(item, dict):
                    continue
                profile = item.get("profile") or {}
                chunks.append(
                    "\n".join(
                        [
                            f"### {item.get('name', '未命名角色')}（{item.get('role_type', '角色')}）",
                            f"性别/年龄：{item.get('gender', '')} / {item.get('age', '')}",
                            f"外貌：{item.get('appearance', '')}",
                            f"性格：{item.get('personality', '')}",
                            f"档案：{json.dumps(profile, ensure_ascii=False)}",
                            f"备注：{item.get('notes', '')}",
                        ]
                    )
                )
        return self._truncate("\n\n".join(chunks), self.TEXT_LIMITS["characters"]) or "暂无角色设定。"

    def _collect_recent_chapters(self, novel_path: Path, current_order: Optional[int]) -> str:
        chapter_files = list(self._iter_text_files(novel_path / "chapters"))
        if current_order is not None:
            chapter_files = [path for path in chapter_files if self._extract_order(path) < current_order]
        chapter_files = chapter_files[-5:]

        chunks = []
        for path in chapter_files:
            content = self._read_text(path, 1400)
            if content:
                chunks.append(f"### {path.stem}\n{content}")
        return self._truncate("\n\n".join(chunks), self.TEXT_LIMITS["recent_chapters"]) or "暂无最近章节。"

    def _collect_summaries(self, novel_path: Path) -> str:
        chunks = []
        for path in self._iter_text_files(novel_path / "summaries"):
            content = self._read_text(path, 900)
            if content:
                chunks.append(f"### {path.stem}\n{content}")
        return self._truncate("\n\n".join(chunks), self.TEXT_LIMITS["summaries"]) or "暂无章节概要。"

    def _collect_memories(self, novel_path: Path) -> str:
        memories_dir = novel_path / "memories"
        if not memories_dir.exists():
            return "暂无结构化记忆。"
        files = [
            path
            for path in memories_dir.iterdir()
            if path.is_file() and path.suffix.lower() in {".json", ".md", ".txt"}
        ]
        files.sort(key=lambda path: (self._extract_order(path), path.name))
        chunks = []
        for path in files[-12:]:
            content = self._read_text(path, 900)
            if content:
                chunks.append(f"### {path.stem}\n{content}")
        return self._truncate("\n\n".join(chunks), self.TEXT_LIMITS["memories"]) or "暂无结构化记忆。"

    def _collect_truth(self, novel_id: str) -> str:
        return self._truncate(
            truth_state_service.collect_context(novel_id),
            self.TEXT_LIMITS["truth"],
        )

    def _apply_context_budget(
        self,
        context: Dict[str, str],
        total_budget: int = DEFAULT_CONTEXT_BUDGET,
    ) -> Dict[str, str]:
        remaining = max(0, int(total_budget or 0))
        budgeted: Dict[str, str] = {}
        meta: Dict[str, Dict[str, Any]] = {}

        for key, section_limit in self.CONTEXT_PRIORITY_BUDGETS:
            raw_value = context.get(key, "")
            limit = min(section_limit, remaining)
            value = self._truncate_for_budget(raw_value, limit)
            budgeted[key] = value
            meta[key] = {
                "priority": len(meta) + 1,
                "limit": limit,
                "original_length": len(raw_value),
                "stored_length": len(value),
                "truncated": len(raw_value) > limit,
            }
            remaining -= len(value)

        for key, value in context.items():
            if key not in budgeted:
                budgeted[key] = value

        budgeted["CONTEXT_BUDGET_META"] = json.dumps(
            {
                "total_budget": total_budget,
                "remaining": remaining,
                "sections": meta,
            },
            ensure_ascii=False,
        )
        return budgeted

    def build_context(
        self,
        novel_id: str,
        current_order: Optional[int] = None,
        total_budget: int = DEFAULT_CONTEXT_BUDGET,
    ) -> Dict[str, str]:
        novel_path = self._novel_path(novel_id)
        context = {
            "NOVEL_INFO": self._collect_novel_info(novel_path),
            "TRUTH_CONTEXT": self._collect_truth(novel_id),
            "OUTLINE_CONTEXT": self._collect_outlines(novel_path),
            "CHARACTER_CONTEXT": self._collect_characters(novel_path),
            "RECENT_CHAPTERS": self._collect_recent_chapters(novel_path, current_order),
            "SUMMARY_CONTEXT": self._collect_summaries(novel_path),
            "MEMORY_CONTEXT": self._collect_memories(novel_path),
        }
        return self._apply_context_budget(context, total_budget=total_budget)

    def _clean_list(self, value: Any) -> list[str]:
        if value is None:
            return []
        if isinstance(value, str):
            candidates = value.splitlines()
        elif isinstance(value, list):
            candidates = value
        else:
            candidates = [value]

        result: list[str] = []
        seen = set()
        for item in candidates:
            text = str(item or "").strip()
            if not text:
                continue
            text = re.sub(r"^\s*[-*+>\d.、）)]+", "", text).strip()
            if text and text not in seen:
                seen.add(text)
                result.append(text[:300])
        return result

    def _extract_contract_directives(self, *texts: str) -> Dict[str, list[str]]:
        mapping = {
            "required_nodes": ("必写:", "必写：", "必须包含:", "必须包含：", "required:", "must:"),
            "forbidden_items": ("禁写:", "禁写：", "禁止:", "禁止：", "forbid:", "forbidden:"),
            "character_redlines": ("角色红线:", "角色红线：", "红线:", "红线：", "redline:", "character redline:"),
        }
        result = {key: [] for key in mapping}
        for text in texts:
            for raw_line in str(text or "").splitlines():
                line = re.sub(r"^\s*[-*+>\d.、）)]+", "", raw_line).strip()
                lower = line.lower()
                for key, prefixes in mapping.items():
                    for prefix in prefixes:
                        if lower.startswith(prefix.lower()):
                            result[key].append(line[len(prefix):].strip(" :：-"))
        return {key: self._clean_list(value) for key, value in result.items()}

    def _content_units(self, text: str) -> int:
        text = text or ""
        cjk_units = len(re.findall(r"[\u4e00-\u9fff]", text))
        latin_words = len(re.findall(r"[A-Za-z0-9]+(?:[-_'][A-Za-z0-9]+)*", text))
        return cjk_units + latin_words

    def build_chapter_contract(self, novel_id: str, values: Dict[str, Any]) -> Dict[str, Any]:
        directives = self._extract_contract_directives(
            values.get("CHAPTER_BRIEF", ""),
            values.get("GUIDANCE", ""),
        )
        chapter_order = int(values.get("CHAPTER_ORDER") or 0)
        target_words = int(values.get("TARGET_WORDS") or 0)
        minimum_content_units = max(150, int(target_words * 0.45)) if target_words else 0
        now = datetime.utcnow().isoformat()
        contract_id = f"contract-{datetime.utcnow().strftime('%Y%m%d%H%M%S%f')}-{uuid.uuid4().hex[:8]}"

        return {
            "contract_id": contract_id,
            "novel_id": novel_id,
            "created_at": now,
            "chapter": {
                "order": chapter_order,
                "title": str(values.get("CHAPTER_TITLE") or f"Chapter {chapter_order}").strip(),
                "target_words": target_words,
                "minimum_content_units": minimum_content_units,
            },
            "inputs": {
                "chapter_brief": self._truncate(str(values.get("CHAPTER_BRIEF") or ""), 3000),
                "guidance": self._truncate(str(values.get("GUIDANCE") or ""), 1500),
                "current_content_units": self._content_units(str(values.get("CURRENT_CONTENT") or "")),
            },
            "acceptance": {
                "required_nodes": self._clean_list(values.get("REQUIRED_NODES")) + directives["required_nodes"],
                "forbidden_items": self._clean_list(values.get("FORBIDDEN_ITEMS")) + directives["forbidden_items"],
                "character_redlines": self._clean_list(values.get("CHARACTER_REDLINES")) + directives["character_redlines"],
                "unresolved_markers": ["TODO", "TBD", "XXX", "待补", "待定", "未命名"],
            },
        }

    def save_chapter_contract(self, novel_id: str, contract: Dict[str, Any]) -> Dict[str, Any]:
        novel_path = self._novel_path(novel_id)
        contracts_dir = safe_resolve(novel_path, ".longform", "contracts")
        contracts_dir.mkdir(parents=True, exist_ok=True)
        order = int(contract.get("chapter", {}).get("order") or 0)
        file_name = f"{order:03d}_{contract['contract_id']}.json"
        path = safe_resolve(contracts_dir, file_name)
        atomic_write_json(path, contract)
        return {**contract, "file_path": str(path.relative_to(file_service.novel_repo_path))}

    def create_chapter_contract(self, novel_id: str, values: Dict[str, Any]) -> Dict[str, Any]:
        contract = self.build_chapter_contract(novel_id, values)
        return self.save_chapter_contract(novel_id, contract)

    def review_chapter_draft(self, contract: Dict[str, Any], draft_text: str) -> Dict[str, Any]:
        acceptance = contract.get("acceptance", {})
        draft_text = draft_text or ""
        lower_text = draft_text.lower()
        content_units = self._content_units(draft_text)

        required_nodes = self._clean_list(acceptance.get("required_nodes"))
        forbidden_items = self._clean_list(acceptance.get("forbidden_items"))
        unresolved_markers = self._clean_list(acceptance.get("unresolved_markers"))

        missing_required = [node for node in required_nodes if node not in draft_text]
        forbidden_hits = [item for item in forbidden_items if item and item in draft_text]
        unresolved_hits = [
            marker
            for marker in unresolved_markers
            if marker and (marker in draft_text or marker.lower() in lower_text)
        ]

        minimum_units = int(contract.get("chapter", {}).get("minimum_content_units") or 0)
        blocking_issues = []
        if missing_required:
            blocking_issues.append({"type": "missing_required_nodes", "items": missing_required})
        if forbidden_hits:
            blocking_issues.append({"type": "forbidden_items_present", "items": forbidden_hits})
        if unresolved_hits:
            blocking_issues.append({"type": "unresolved_markers_present", "items": unresolved_hits})
        if minimum_units and content_units < minimum_units:
            blocking_issues.append(
                {
                    "type": "below_minimum_content_units",
                    "actual": content_units,
                    "minimum": minimum_units,
                }
            )

        return {
            "status": "rejected" if blocking_issues else "accepted",
            "content_units": content_units,
            "blocking_issues": blocking_issues,
            "manual_review": {
                "character_redlines": self._clean_list(acceptance.get("character_redlines")),
            },
        }

    def _project_accepted_commit(
        self,
        novel_id: str,
        contract: Dict[str, Any],
        commit_id: str,
        draft_text: str,
        fulfillment_result: Dict[str, Any],
        created_at: str,
    ) -> Dict[str, list[dict]]:
        if fulfillment_result.get("status") != "accepted":
            return {"accepted_events": [], "state_deltas": []}

        novel_path = self._novel_path(novel_id)
        chapter = contract.get("chapter", {})
        order = int(chapter.get("order") or 0)
        title = str(chapter.get("title") or f"Chapter {order}").strip()
        content_hash = hashlib.sha256((draft_text or "").encode("utf-8")).hexdigest()
        summary_preview = self._truncate(draft_text, 900)

        summaries_dir = safe_resolve(novel_path, "summaries")
        summaries_dir.mkdir(exist_ok=True)
        summary_path = safe_resolve(summaries_dir, f"{order:03d}_longform_projection_summary.md")
        summary_content = "\n".join(
            [
                f"# 第{order}章 {title} 长篇投影概要",
                "",
                f"- commit_id: {commit_id}",
                f"- contract_id: {contract.get('contract_id')}",
                f"- content_sha256: {content_hash}",
                f"- content_units: {fulfillment_result.get('content_units', 0)}",
                f"- projected_at: {created_at}",
                "",
                summary_preview,
                "",
            ]
        )
        atomic_write_text(summary_path, summary_content)

        memories_dir = safe_resolve(novel_path, "memories")
        memories_dir.mkdir(exist_ok=True)
        memory_path = safe_resolve(memories_dir, f"{order:03d}_longform_projection_memory.json")
        memory_payload = {
            "kind": "longform_projection",
            "commit_id": commit_id,
            "contract_id": contract.get("contract_id"),
            "chapter": chapter,
            "created_at": created_at,
            "content_sha256": content_hash,
            "content_units": fulfillment_result.get("content_units", 0),
            "summary": summary_preview,
            "manual_review": fulfillment_result.get("manual_review", {}),
        }
        atomic_write_json(memory_path, memory_payload)

        summary_rel = str(summary_path.relative_to(file_service.novel_repo_path))
        memory_rel = str(memory_path.relative_to(file_service.novel_repo_path))
        truth_summary_rel = truth_state_service.append_chapter_summary(
            novel_id,
            chapter_order=order,
            chapter_title=title,
            commit_id=commit_id,
            content_hash=content_hash,
            content_units=fulfillment_result.get("content_units", 0),
            summary=summary_preview,
            created_at=created_at,
            novel_path=novel_path,
        )
        accepted_events = [
            {
                "type": "chapter_draft_accepted",
                "chapter_order": order,
                "chapter_title": title,
                "commit_id": commit_id,
                "content_sha256": content_hash,
            }
        ]
        state_deltas = [
            {"target": "summaries", "operation": "upsert", "path": summary_rel},
            {"target": "memories", "operation": "upsert", "path": memory_rel},
            {"target": "truth.chapter_summaries", "operation": "upsert", "path": truth_summary_rel},
        ]
        return {"accepted_events": accepted_events, "state_deltas": state_deltas}

    def save_chapter_commit(
        self,
        novel_id: str,
        contract: Dict[str, Any],
        draft_text: str,
        fulfillment_result: Dict[str, Any],
    ) -> Dict[str, Any]:
        novel_path = self._novel_path(novel_id)
        commits_dir = safe_resolve(novel_path, ".longform", "commits")
        commits_dir.mkdir(parents=True, exist_ok=True)

        now = datetime.utcnow().isoformat()
        order = int(contract.get("chapter", {}).get("order") or 0)
        status = fulfillment_result.get("status", "rejected")
        commit_id = f"commit-{datetime.utcnow().strftime('%Y%m%d%H%M%S%f')}-{uuid.uuid4().hex[:8]}"
        draft_text = draft_text or ""
        projection = self._project_accepted_commit(
            novel_id,
            contract,
            commit_id,
            draft_text,
            fulfillment_result,
            now,
        )
        commit = {
            "commit_id": commit_id,
            "contract_id": contract.get("contract_id"),
            "novel_id": novel_id,
            "chapter": contract.get("chapter", {}),
            "status": status,
            "created_at": now,
            "review_result": fulfillment_result,
            "fulfillment_result": fulfillment_result,
            "accepted_events": projection["accepted_events"],
            "state_deltas": projection["state_deltas"],
            "output": {
                "content_sha256": hashlib.sha256(draft_text.encode("utf-8")).hexdigest(),
                "content_units": fulfillment_result.get("content_units", 0),
                "preview": self._truncate(draft_text, 500),
            },
        }
        path = safe_resolve(commits_dir, f"{order:03d}_{commit_id}_{status}.json")
        atomic_write_json(path, commit)
        return {**commit, "file_path": str(path.relative_to(file_service.novel_repo_path))}

    async def complete_chapter_draft(self, novel_id: str, values: Dict[str, Any], max_tokens: int) -> Dict[str, Any]:
        contract = self.create_chapter_contract(novel_id, values)
        contract_prompt = json.dumps(contract, ensure_ascii=False, indent=2)
        result = await self.complete(
            "chapter_draft",
            novel_id,
            {**values, "CHAPTER_CONTRACT": contract_prompt},
            max_tokens,
        )
        fulfillment = self.review_chapter_draft(contract, result)
        commit = self.save_chapter_commit(novel_id, contract, result, fulfillment)
        return {
            "result_text": result,
            "chapter_contract": contract,
            "chapter_commit": commit,
        }

    async def complete(self, prompt_type: str, novel_id: str, values: Dict[str, Any], max_tokens: int) -> str:
        current_order = values.get("CHAPTER_ORDER")
        try:
            current_order = int(current_order) if current_order is not None else None
        except Exception:
            current_order = None

        template = self._load_prompt(prompt_type)
        context = self.build_context(novel_id, current_order=current_order)
        prompt = self._replace(template, {**context, **values})
        if "{TRUTH_CONTEXT}" not in template:
            prompt = f"# 长期事实状态\n{context['TRUTH_CONTEXT']}\n\n{prompt}"
        if values.get("CHAPTER_CONTRACT") and "{CHAPTER_CONTRACT}" not in template:
            prompt = f"{prompt}\n\n# 写前合同\n{values['CHAPTER_CONTRACT']}"

        if ai_service.provider == "openai":
            return await ai_service._openai_expand_enhanced(prompt, {}, "longform", max_tokens)
        if ai_service.provider == "gemini":
            result = await ai_service._gemini_generate(prompt, max_tokens)
            return result or ""
        return "请配置有效的AI提供者（openai或gemini）"

    def save_memory(self, novel_id: str, chapter_order: int, content: str) -> str:
        novel_path = self._novel_path(novel_id)
        memories_dir = safe_resolve(novel_path, "memories")
        memories_dir.mkdir(exist_ok=True)
        cleaned = content.strip()
        try:
            payload = json.loads(cleaned)
        except json.JSONDecodeError:
            path = safe_resolve(memories_dir, f"{int(chapter_order):03d}_chapter_memory.md")
            atomic_write_text(path, cleaned + "\n")
        else:
            path = safe_resolve(memories_dir, f"{int(chapter_order):03d}_chapter_memory.json")
            atomic_write_json(path, payload)
        return str(path.relative_to(file_service.novel_repo_path))


longform_service = LongformService()
