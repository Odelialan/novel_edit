from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app.ai_context import get_current_user_with_ai_config
from app.models import APIResponse
from app.services.longform_service import longform_service
from app.services.truth_state_service import truth_state_service

router = APIRouter()


class ProjectBlueprintRequest(BaseModel):
    novel_id: str
    inspiration: str
    genre: Optional[str] = ""
    tags: Optional[str] = ""
    target_chapters: int = Field(default=100, ge=1, le=1000)
    target_word_count: int = Field(default=1000000, ge=1000)
    guidance: Optional[str] = ""
    max_tokens: int = Field(default=6000, ge=512, le=32000)


class ChapterDesignBatchRequest(BaseModel):
    novel_id: str
    start_chapter: int = Field(default=1, ge=1)
    end_chapter: int = Field(default=20, ge=1)
    target_chapters: int = Field(default=100, ge=1, le=1000)
    target_word_count: int = Field(default=1000000, ge=1000)
    per_chapter_words: int = Field(default=8000, ge=500)
    guidance: Optional[str] = ""
    max_tokens: int = Field(default=8000, ge=512, le=32000)


class ChapterPlanRequest(BaseModel):
    novel_id: str
    chapter_order: int = Field(ge=1)
    chapter_title: Optional[str] = ""
    chapter_brief: Optional[str] = ""
    target_words: int = Field(default=3000, ge=300)
    guidance: Optional[str] = ""
    max_tokens: int = Field(default=4000, ge=512, le=16000)


class ChapterDraftRequest(BaseModel):
    novel_id: str
    chapter_order: int = Field(ge=1)
    chapter_title: Optional[str] = ""
    chapter_brief: Optional[str] = ""
    current_content: Optional[str] = ""
    target_words: int = Field(default=3000, ge=300)
    guidance: Optional[str] = ""
    required_nodes: List[str] = Field(default_factory=list)
    forbidden_items: List[str] = Field(default_factory=list)
    character_redlines: List[str] = Field(default_factory=list)
    max_tokens: int = Field(default=8000, ge=512, le=32000)


class ChapterMemoryRequest(BaseModel):
    novel_id: str
    chapter_order: int = Field(ge=1)
    chapter_title: Optional[str] = ""
    chapter_content: str
    save: bool = True
    max_tokens: int = Field(default=3000, ge=512, le=12000)


class ConsistencyCheckRequest(BaseModel):
    novel_id: str
    chapter_content: str
    max_tokens: int = Field(default=4000, ge=512, le=16000)


class TruthFileUpdateRequest(BaseModel):
    data: Dict[str, Any]


def _ok(result_text: str, **extra):
    return APIResponse(ok=True, data={"result_text": result_text, **extra})


@router.get("/workspace/{novel_id}", response_model=APIResponse)
async def get_workspace(
    novel_id: str,
    current_user: dict = Depends(get_current_user_with_ai_config),
):
    try:
        return APIResponse(ok=True, data=truth_state_service.workspace(novel_id))
    except FileNotFoundError:
        return APIResponse(ok=False, error={"code": "404", "msg": "小说不存在"})
    except Exception as exc:
        return APIResponse(ok=False, error={"code": "500", "msg": f"读取长篇工作台失败: {exc}"})


@router.post("/workspace/{novel_id}/initialize", response_model=APIResponse)
async def initialize_workspace(
    novel_id: str,
    current_user: dict = Depends(get_current_user_with_ai_config),
):
    try:
        truth_state_service.initialize(novel_id)
        return APIResponse(ok=True, data=truth_state_service.workspace(novel_id))
    except FileNotFoundError:
        return APIResponse(ok=False, error={"code": "404", "msg": "小说不存在"})
    except Exception as exc:
        return APIResponse(ok=False, error={"code": "500", "msg": f"初始化事实文件失败: {exc}"})


@router.get("/truth/{novel_id}/{truth_key}", response_model=APIResponse)
async def get_truth_file(
    novel_id: str,
    truth_key: str,
    current_user: dict = Depends(get_current_user_with_ai_config),
):
    try:
        return APIResponse(ok=True, data={"truth_key": truth_key, "data": truth_state_service.read(novel_id, truth_key)})
    except ValueError as exc:
        return APIResponse(ok=False, error={"code": "400", "msg": str(exc)})
    except FileNotFoundError:
        return APIResponse(ok=False, error={"code": "404", "msg": "小说不存在"})
    except Exception as exc:
        return APIResponse(ok=False, error={"code": "500", "msg": f"读取事实文件失败: {exc}"})


@router.put("/truth/{novel_id}/{truth_key}", response_model=APIResponse)
async def update_truth_file(
    novel_id: str,
    truth_key: str,
    request: TruthFileUpdateRequest,
    current_user: dict = Depends(get_current_user_with_ai_config),
):
    try:
        data = truth_state_service.write(novel_id, truth_key, request.data)
        return APIResponse(ok=True, data={"truth_key": truth_key, "data": data})
    except ValueError as exc:
        return APIResponse(ok=False, error={"code": "400", "msg": str(exc)})
    except FileNotFoundError:
        return APIResponse(ok=False, error={"code": "404", "msg": "小说不存在"})
    except Exception as exc:
        return APIResponse(ok=False, error={"code": "500", "msg": f"保存事实文件失败: {exc}"})


@router.post("/project-blueprint", response_model=APIResponse)
async def project_blueprint(
    request: ProjectBlueprintRequest,
    current_user: dict = Depends(get_current_user_with_ai_config),
):
    try:
        result = await longform_service.complete(
            "project_blueprint",
            request.novel_id,
            {
                "INSPIRATION": request.inspiration,
                "GENRE": request.genre or "",
                "TAGS": request.tags or "",
                "TARGET_CHAPTERS": request.target_chapters,
                "TARGET_WORD_COUNT": request.target_word_count,
                "GUIDANCE": request.guidance or "",
            },
            request.max_tokens,
        )
        return _ok(result)
    except Exception as exc:
        return APIResponse(ok=False, error={"code": "500", "msg": f"生成项目蓝图失败: {exc}"})


@router.post("/chapter-design-batch", response_model=APIResponse)
async def chapter_design_batch(
    request: ChapterDesignBatchRequest,
    current_user: dict = Depends(get_current_user_with_ai_config),
):
    try:
        if request.end_chapter < request.start_chapter:
            return APIResponse(ok=False, error={"code": "400", "msg": "end_chapter 不能小于 start_chapter"})

        result = await longform_service.complete(
            "chapter_design_batch",
            request.novel_id,
            {
                "START_CHAPTER": request.start_chapter,
                "END_CHAPTER": request.end_chapter,
                "TARGET_CHAPTERS": request.target_chapters,
                "TARGET_WORD_COUNT": request.target_word_count,
                "PER_CHAPTER_WORDS": request.per_chapter_words,
                "GUIDANCE": request.guidance or "",
            },
            request.max_tokens,
        )
        return _ok(result)
    except Exception as exc:
        return APIResponse(ok=False, error={"code": "500", "msg": f"生成分章设计失败: {exc}"})


@router.post("/chapter-plan", response_model=APIResponse)
async def chapter_plan(
    request: ChapterPlanRequest,
    current_user: dict = Depends(get_current_user_with_ai_config),
):
    try:
        result = await longform_service.complete(
            "chapter_plan",
            request.novel_id,
            {
                "CHAPTER_ORDER": request.chapter_order,
                "CHAPTER_TITLE": request.chapter_title or f"第{request.chapter_order}章",
                "CHAPTER_BRIEF": request.chapter_brief or "",
                "TARGET_WORDS": request.target_words,
                "GUIDANCE": request.guidance or "",
            },
            request.max_tokens,
        )
        return _ok(result)
    except Exception as exc:
        return APIResponse(ok=False, error={"code": "500", "msg": f"生成章节计划失败: {exc}"})


@router.post("/chapter-draft", response_model=APIResponse)
async def chapter_draft(
    request: ChapterDraftRequest,
    current_user: dict = Depends(get_current_user_with_ai_config),
):
    try:
        result = await longform_service.complete_chapter_draft(
            request.novel_id,
            {
                "CHAPTER_ORDER": request.chapter_order,
                "CHAPTER_TITLE": request.chapter_title or f"第{request.chapter_order}章",
                "CHAPTER_BRIEF": request.chapter_brief or "",
                "CURRENT_CONTENT": request.current_content or "",
                "TARGET_WORDS": request.target_words,
                "GUIDANCE": request.guidance or "",
                "REQUIRED_NODES": request.required_nodes,
                "FORBIDDEN_ITEMS": request.forbidden_items,
                "CHARACTER_REDLINES": request.character_redlines,
            },
            request.max_tokens,
        )
        return _ok(
            result["result_text"],
            chapter_contract=result["chapter_contract"],
            chapter_commit=result["chapter_commit"],
        )
    except Exception as exc:
        return APIResponse(ok=False, error={"code": "500", "msg": f"生成章节正文失败: {exc}"})


@router.post("/chapter-memory", response_model=APIResponse)
async def chapter_memory(
    request: ChapterMemoryRequest,
    current_user: dict = Depends(get_current_user_with_ai_config),
):
    try:
        result = await longform_service.complete(
            "chapter_memory",
            request.novel_id,
            {
                "CHAPTER_ORDER": request.chapter_order,
                "CHAPTER_TITLE": request.chapter_title or f"第{request.chapter_order}章",
                "CHAPTER_CONTENT": request.chapter_content,
            },
            request.max_tokens,
        )
        file_path = None
        if request.save and result.strip():
            file_path = longform_service.save_memory(request.novel_id, request.chapter_order, result)
        return _ok(result, file_path=file_path)
    except Exception as exc:
        return APIResponse(ok=False, error={"code": "500", "msg": f"生成章节记忆失败: {exc}"})


@router.post("/consistency-check", response_model=APIResponse)
async def consistency_check(
    request: ConsistencyCheckRequest,
    current_user: dict = Depends(get_current_user_with_ai_config),
):
    try:
        result = await longform_service.complete(
            "consistency_check",
            request.novel_id,
            {"CHAPTER_CONTENT": request.chapter_content},
            request.max_tokens,
        )
        return _ok(result)
    except Exception as exc:
        return APIResponse(ok=False, error={"code": "500", "msg": f"一致性检查失败: {exc}"})
