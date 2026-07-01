import copy
import hashlib
import importlib.util
import logging
import sys
import types
from pathlib import Path
from typing import Any, Dict, Optional

from app.services.file_service import LEGACY_DATA_OWNER_EMAIL, file_service
from app.utils.safe_io import PathTraversalError, safe_resolve

logger = logging.getLogger(__name__)


PromptTree = Dict[str, Any]


DEFAULT_PROMPTS: PromptTree = {
    "expand": {
        "sentence": (
            "请在不改变原意和既有事实的前提下，把下列句子扩写成一段可直接放入小说正文的文字。\n"
            "原文：{ORIGINAL_TEXT}\n"
            "风格：{STYLE}\n"
            "补充要求：{OTHER_INPUT}"
        ),
        "paragraph": (
            "请在不改变原有剧情、人物动机和结果的前提下，把下列片段扩写成更完整的小说正文。\n"
            "原文：{ORIGINAL_TEXT}\n"
            "风格：{STYLE}\n"
            "补充要求：{OTHER_INPUT}"
        ),
    },
    "polish": {
        "sentence": "请润色下列文字，保留事实、人物关系和剧情走向，只提升表达质量：\n{ORIGINAL_TEXT}",
        "paragraph": "请润色下列段落，保留原有信息和节奏，减少生硬表达：\n{ORIGINAL_TEXT}",
    },
    "summary": {
        "chapter": "请总结以下章节内容，保留主要事件、人物变化和后续伏笔：\n{TEXT}",
        "full_novel": "请基于已提供资料生成全文概要，保留主线、人物关系、世界观和关键转折。",
    },
    "full_summary": {
        "full_novel": "请基于已提供资料生成全文概要，保留主线、人物关系、世界观和关键转折。",
    },
    "styles": {
        "current": "保持叙事清晰、情绪克制、节奏稳定，避免空泛总结和自我解释。",
    },
    "world": {
        "random": "请根据当前小说资料生成可落地的世界观设定，避免与既有内容冲突。",
    },
    "inspiration": {
        "main_story": "请根据用户输入生成一个可继续扩展的小说灵感，包含核心冲突、主角目标和主要看点。",
    },
    "character": {
        "男主角": "请根据小说类型、大纲、剧情和已有角色设定，生成男主角设计方案。\n{NOVEL_TYPE}\n{OUTLINE_CONTENT}\n{PLOT_POINTS}\n{CHARACTER_DESIGN}",
        "女主角": "请根据小说类型、大纲、剧情和已有角色设定，生成女主角设计方案。\n{NOVEL_TYPE}\n{OUTLINE_CONTENT}\n{PLOT_POINTS}\n{CHARACTER_DESIGN}",
        "男二": "请生成男二角色设计，要求动机清晰、功能明确，并能推动主线。",
        "女二": "请生成女二角色设计，要求动机清晰、功能明确，并能推动主线。",
        "配角": "请生成配角设计，说明其关系、作用和可推动的剧情点。",
        "反派": "请生成反派设计，说明目标、手段、弱点和与主角的核心冲突。",
    },
    "outline": {
        "main_plot": {
            "random": "请根据当前小说资料生成主线大纲，包含开端、发展、转折、高潮和结尾。",
        },
    },
    "longform": {
        "project_blueprint": "请把灵感整理成长篇小说项目蓝图，包含卖点、世界观、主线、人物弧光和篇幅规划。",
        "chapter_design_batch": "请为指定章节范围生成分章设计，保证章节编号连续，并承接已有资料。",
        "chapter_plan": "请为当前章节生成可执行写作计划，包含目标、冲突、场景节拍和结尾钩子。",
        "chapter_draft": "请根据章节计划和项目资料生成当前章节正文，只输出可直接放入章节文件的正文。",
        "chapter_memory": "请从当前章节中提取后续写作必须继承的结构化记忆。",
    },
}


class PromptLibraryService:
    def get_all_prompts(self) -> PromptTree:
        module = self._load_prompts_module() or self._load_owner_prompts_module()
        all_prompts = getattr(module, "ALL_PROMPTS", None) if module else None
        if isinstance(all_prompts, dict):
            return copy.deepcopy(all_prompts)
        return copy.deepcopy(DEFAULT_PROMPTS)

    def get_category(self, category: str) -> Any:
        return copy.deepcopy(self.get_all_prompts().get(category, {}))

    def get_prompt(self, category: str, prompt_type: Optional[str] = None) -> Any:
        module = self._load_prompts_module() or self._load_owner_prompts_module()
        if module and hasattr(module, "get_prompt"):
            try:
                return module.get_prompt(category, prompt_type)
            except Exception:
                logger.warning("Failed to load prompt %s/%s from user module", category, prompt_type, exc_info=True)

        return self._get_prompt_from_tree(DEFAULT_PROMPTS, category, prompt_type)

    def _get_prompt_from_tree(self, tree: PromptTree, category: str, prompt_type: Optional[str]) -> Any:
        category_value = tree.get(category)
        if category_value is None and category == "summary" and prompt_type == "full_novel":
            category_value = tree.get("full_summary")
        if prompt_type is None:
            return copy.deepcopy(category_value)
        if isinstance(category_value, dict):
            value = category_value.get(prompt_type)
            if isinstance(value, dict) and "random" in value:
                return value["random"]
            return copy.deepcopy(value)
        return copy.deepcopy(category_value)

    def _load_prompts_module(self):
        try:
            prompt_file = safe_resolve(file_service.novel_repo_path, "ai_prompts", "prompts.py")
        except PathTraversalError:
            return None
        if not prompt_file.exists() or not prompt_file.is_file():
            return None
        return self._load_package_module(prompt_file)

    def _load_owner_prompts_module(self):
        try:
            owner_repo_path = file_service.user_repo_path(email=LEGACY_DATA_OWNER_EMAIL)
            prompt_file = safe_resolve(owner_repo_path, "ai_prompts", "prompts.py")
        except PathTraversalError:
            return None
        if not prompt_file.exists() or not prompt_file.is_file():
            return None
        return self._load_package_module(prompt_file)

    def _load_package_module(self, prompt_file: Path):
        prompt_dir = prompt_file.parent.resolve()
        digest = hashlib.sha1(str(prompt_dir).encode("utf-8")).hexdigest()[:16]
        package_name = f"_user_ai_prompts_{digest}"
        module_name = f"{package_name}.prompts"

        for name in list(sys.modules):
            if name == package_name or name.startswith(f"{package_name}."):
                del sys.modules[name]

        package = types.ModuleType(package_name)
        package.__path__ = [str(prompt_dir)]
        package.__package__ = package_name
        sys.modules[package_name] = package

        try:
            spec = importlib.util.spec_from_file_location(module_name, prompt_file)
            if spec is None or spec.loader is None:
                return None
            module = importlib.util.module_from_spec(spec)
            sys.modules[module_name] = module
            spec.loader.exec_module(module)
            return module
        except Exception:
            logger.warning("Failed to load user prompt module from %s", prompt_file, exc_info=True)
            return None


prompt_library_service = PromptLibraryService()
