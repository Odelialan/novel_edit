from fastapi import APIRouter, Depends, HTTPException

from app.auth import get_current_user
from app.models import APIResponse
from app.services.model_config_service import model_config_service

router = APIRouter()


@router.get("/models", response_model=APIResponse)
async def get_model_config(current_user: dict = Depends(get_current_user)):
    user_id = current_user.get("user_id")
    return APIResponse(ok=True, data=model_config_service.public_settings(user_id))


@router.put("/models", response_model=APIResponse)
async def save_model_config(payload: dict, current_user: dict = Depends(get_current_user)):
    user_id = current_user.get("user_id")
    try:
        return APIResponse(ok=True, data=model_config_service.write_settings(user_id, payload))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"保存模型配置失败: {exc}") from exc


@router.patch("/models/active", response_model=APIResponse)
async def switch_active_model(payload: dict, current_user: dict = Depends(get_current_user)):
    user_id = current_user.get("user_id")
    active_profile_id = str(payload.get("activeProfileId") or "").strip()
    if not active_profile_id:
        raise HTTPException(status_code=400, detail="activeProfileId 不能为空")
    try:
        return APIResponse(ok=True, data=model_config_service.set_active_profile(user_id, active_profile_id))
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"切换模型失败: {exc}") from exc
