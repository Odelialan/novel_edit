from fastapi import Depends

from app.auth import get_current_user
from app.services.ai_service import ai_service


async def get_current_user_with_ai_config(current_user: dict = Depends(get_current_user)):
    with ai_service.user_config(current_user.get("user_id")):
        yield current_user
