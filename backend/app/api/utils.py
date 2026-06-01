from fastapi import APIRouter, HTTPException, Depends
from app.auth import get_current_user
from app.services.ai_service import ai_service
from app.services.prompt_config_service import prompt_config_service
from app.services.prompt_library_service import prompt_library_service
from app.models import APIResponse
import logging

logger = logging.getLogger(__name__)

router = APIRouter()

@router.get("/prompts")
async def get_prompts(
    scope: str = "global",
    novel_id: str = None,
    type: str = None,
    subtype: str = None,
    current_user: dict = Depends(get_current_user)
):
    """获取提示词模板"""
    try:
        # 如果指定了type，返回单个提示词；subtype 未传时使用该分类默认提示词
        if type:
            try:
                if type == "expand":
                    prompt = await ai_service._load_expand_prompt(subtype or "sentence")
                elif type == "polish":
                    prompt = await ai_service._load_polish_prompt(subtype or "sentence")
                elif type == "summary":
                    prompt = await ai_service._load_summary_prompt(subtype or "chapter")
                elif type == "character":
                    prompt = await ai_service._load_character_prompt(subtype)
                elif type == "outline":
                    prompt = await ai_service._load_outline_prompt(subtype)
                elif type == "inspiration":
                    prompt = await ai_service._load_inspiration_prompt(subtype or "main_story")
                elif type == "world":
                    prompt = await ai_service._load_world_prompt(subtype or "random")
                elif type == "styles":
                    prompt = await ai_service._load_styles_prompt(subtype or "current")
                elif type == "longform":
                    prompt = prompt_library_service.get_prompt("longform", subtype or "chapter_draft")
                else:
                    raise HTTPException(status_code=400, detail=f"Unknown type: {type}")

                return APIResponse(
                    ok=True,
                    data={"prompt": prompt}
                )
            except Exception as e:
                logger.error(f"加载单个提示词失败: {str(e)}")
                raise HTTPException(status_code=500, detail=f"加载提示词失败: {str(e)}")

        prompts = {}

        if scope == "global":
            # 加载全局提示词
            try:
                expand_prompt = await ai_service._load_expand_prompt("sentence")
                expand_paragraph_prompt = await ai_service._load_expand_prompt("paragraph")
                polish_prompt = await ai_service._load_polish_prompt("sentence")
                polish_paragraph_prompt = await ai_service._load_polish_prompt("paragraph")
                summary_prompt = await ai_service._load_summary_prompt("chapter")
                full_summary_prompt = await ai_service._load_summary_prompt("full_novel")
                styles_prompt = await ai_service._load_styles_prompt()
                world_prompt = await ai_service._load_world_prompt("random")
                inspiration_prompt = await ai_service._load_inspiration_prompt("main_story")
                longform_prompts = prompt_library_service.get_category("longform")

                # 加载角色提示词
                character_prompts = {}
                try:
                    character_prompts["男主角"] = await ai_service._load_character_prompt("男主角")
                    character_prompts["女主角"] = await ai_service._load_character_prompt("女主角")
                    character_prompts["男二"] = await ai_service._load_character_prompt("男二")
                    character_prompts["女二"] = await ai_service._load_character_prompt("女二")
                    character_prompts["配角"] = await ai_service._load_character_prompt("配角")
                    character_prompts["反派"] = await ai_service._load_character_prompt("反派")
                except Exception as e:
                    logger.warning(f"加载角色提示词失败: {str(e)}")

                # 加载大纲提示词 - 直接加载原始结构并转换为扁平结构
                outline_prompts = {}
                try:
                    OUTLINE_PROMPTS = prompt_library_service.get_category("outline")

                    # 将嵌套结构转换为扁平结构
                    for prompt_type, prompt_data in OUTLINE_PROMPTS.items():
                        if isinstance(prompt_data, dict) and "random" in prompt_data:
                            outline_prompts[prompt_type] = prompt_data["random"]
                        elif isinstance(prompt_data, str):
                            outline_prompts[prompt_type] = prompt_data
                except Exception as e:
                    logger.warning(f"加载大纲提示词失败: {str(e)}")

                prompts = {
                    "expand": {
                        "sentence": expand_prompt,
                        "paragraph": expand_paragraph_prompt
                    },
                    "polish": {
                        "sentence": polish_prompt,
                        "paragraph": polish_paragraph_prompt
                    },
                    "summary": {
                        "chapter": summary_prompt
                    },
                    "full_summary": {
                        "full_novel": full_summary_prompt
                    },
                    "styles": {
                        "current": styles_prompt
                    },
                    "world": {
                        "random": world_prompt
                    },
                    "inspiration": {
                        "main_story": inspiration_prompt
                    },
                    "character": character_prompts,
                    "outline": outline_prompts,
                    "longform": longform_prompts
                }
            except Exception as e:
                logger.error(f"加载全局提示词失败: {str(e)}")
                raise HTTPException(status_code=500, detail=f"加载全局提示词失败: {str(e)}")

        elif scope == "novel" and novel_id:
            # 小说级提示词（暂时使用全局提示词）
            try:
                expand_prompt = await ai_service._load_expand_prompt("sentence")
                expand_paragraph_prompt = await ai_service._load_expand_prompt("paragraph")
                polish_prompt = await ai_service._load_polish_prompt("sentence")
                polish_paragraph_prompt = await ai_service._load_polish_prompt("paragraph")
                summary_prompt = await ai_service._load_summary_prompt("chapter")
                full_summary_prompt = await ai_service._load_summary_prompt("full_novel")
                styles_prompt = await ai_service._load_styles_prompt()
                world_prompt = await ai_service._load_world_prompt("random")
                inspiration_prompt = await ai_service._load_inspiration_prompt("main_story")
                longform_prompts = prompt_library_service.get_category("longform")

                # 加载角色提示词
                character_prompts = {}
                try:
                    character_prompts["男主角"] = await ai_service._load_character_prompt("男主角")
                    character_prompts["女主角"] = await ai_service._load_character_prompt("女主角")
                    character_prompts["男二"] = await ai_service._load_character_prompt("男二")
                    character_prompts["女二"] = await ai_service._load_character_prompt("女二")
                    character_prompts["配角"] = await ai_service._load_character_prompt("配角")
                    character_prompts["反派"] = await ai_service._load_character_prompt("反派")
                except Exception as e:
                    logger.warning(f"加载角色提示词失败: {str(e)}")

                # 加载大纲提示词 - 直接加载原始结构并转换为扁平结构
                outline_prompts = {}
                try:
                    OUTLINE_PROMPTS = prompt_library_service.get_category("outline")

                    # 将嵌套结构转换为扁平结构
                    for prompt_type, prompt_data in OUTLINE_PROMPTS.items():
                        if isinstance(prompt_data, dict) and "random" in prompt_data:
                            outline_prompts[prompt_type] = prompt_data["random"]
                        elif isinstance(prompt_data, str):
                            outline_prompts[prompt_type] = prompt_data
                except Exception as e:
                    logger.warning(f"加载大纲提示词失败: {str(e)}")

                prompts = {
                    "expand": {
                        "sentence": expand_prompt,
                        "paragraph": expand_paragraph_prompt
                    },
                    "polish": {
                        "sentence": polish_prompt,
                        "paragraph": polish_paragraph_prompt
                    },
                    "summary": {
                        "chapter": summary_prompt
                    },
                    "full_summary": {
                        "full_novel": full_summary_prompt
                    },
                    "styles": {
                        "current": styles_prompt
                    },
                    "world": {
                        "random": world_prompt
                    },
                    "inspiration": {
                        "main_story": inspiration_prompt
                    },
                    "character": character_prompts,
                    "outline": outline_prompts,
                    "longform": longform_prompts
                }
            except Exception as e:
                logger.error(f"加载小说提示词失败: {str(e)}")
                raise HTTPException(status_code=500, detail=f"加载小说提示词失败: {str(e)}")

        prompts = prompt_config_service.merged_prompts(prompts, scope, novel_id)

        return APIResponse(
            ok=True,
            data={"prompts": prompts}
        )

    except Exception as e:
        logger.error(f"获取提示词失败: {str(e)}")
        return APIResponse(
            ok=False,
            error={"code": "500", "msg": f"获取提示词失败: {str(e)}"}
        )



@router.post("/prompts")
async def save_prompts(
    payload: dict,
    scope: str = "global",
    novel_id: str = None,
    current_user: dict = Depends(get_current_user),
):
    try:
        effective_scope = str(payload.get("scope") or scope or "global") if isinstance(payload, dict) else scope
        effective_novel_id = payload.get("novel_id") if isinstance(payload, dict) and payload.get("novel_id") else novel_id
        overrides = prompt_config_service.write_overrides(effective_scope, effective_novel_id, payload)
        return APIResponse(ok=True, data={"prompts": overrides})
    except Exception as e:
        logger.error(f"Failed to save prompts: {str(e)}")
        return APIResponse(
            ok=False,
            error={"code": "500", "msg": f"Failed to save prompts: {str(e)}"},
        )


@router.delete("/prompts")
async def delete_prompts(
    scope: str = "global",
    novel_id: str = None,
    prompt_keys: str = "",
    type: str = None,
    current_user: dict = Depends(get_current_user),
):
    try:
        keys = [key.strip() for key in str(prompt_keys or "").split(",") if key.strip()]
        overrides = prompt_config_service.delete_prompt_keys(scope, novel_id, keys, category=type)
        return APIResponse(ok=True, data={"prompts": overrides})
    except Exception as e:
        logger.error(f"Failed to delete prompts: {str(e)}")
        return APIResponse(
            ok=False,
            error={"code": "500", "msg": f"Failed to delete prompts: {str(e)}"},
        )
