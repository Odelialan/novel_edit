from fastapi import APIRouter, HTTPException, Depends, Query
from typing import List, Optional
from pydantic import BaseModel
import logging

from ..services.inspiration_library_service import InspirationLibraryService
from ..models import APIResponse
from ..auth import get_current_user

logger = logging.getLogger(__name__)

router = APIRouter()

# 初始化服务
inspiration_service = InspirationLibraryService()

class InspirationRequest(BaseModel):
    id: str
    title: str
    summary: str
    genre: str
    length: str
    heroine_role: str = ""
    hero_role: str = ""
    tags: List[str] = []
    plot_outline: str = ""
    world_building: str = ""
    created_at: str

class InspirationSearchRequest(BaseModel):
    keyword: str = ""
    genre: str = ""
    tags: List[str] = []

@router.post("/api/inspiration-library/save")
async def save_inspiration(
    inspiration: InspirationRequest,
    current_user: dict = Depends(get_current_user),
):
    """保存灵感到文件库"""
    try:
        inspiration_dict = inspiration.dict()
        success = inspiration_service.save_inspiration(inspiration_dict)

        if success:
            return APIResponse(
                ok=True,
                data={"message": "灵感保存成功", "id": inspiration.id}
            )
        else:
            raise HTTPException(status_code=500, detail="保存失败")

    except Exception as e:
        logger.error(f"保存灵感失败: {e}")
        raise HTTPException(status_code=500, detail=f"保存失败: {str(e)}")

@router.get("/api/inspiration-library/list")
async def list_inspirations(current_user: dict = Depends(get_current_user)):
    """获取所有灵感列表"""
    try:
        inspirations = inspiration_service.list_inspirations()
        return APIResponse(
            ok=True,
            data={"inspirations": inspirations, "count": len(inspirations)}
        )
    except Exception as e:
        logger.error(f"获取灵感列表失败: {e}")
        raise HTTPException(status_code=500, detail=f"获取列表失败: {str(e)}")

@router.get("/api/inspiration-library/{inspiration_id}")
async def get_inspiration(
    inspiration_id: str,
    current_user: dict = Depends(get_current_user),
):
    """获取指定灵感详情"""
    try:
        inspiration = inspiration_service.get_inspiration(inspiration_id)
        if inspiration:
            return APIResponse(
                ok=True,
                data={"inspiration": inspiration}
            )
        else:
            raise HTTPException(status_code=404, detail="灵感不存在")
    except Exception as e:
        logger.error(f"获取灵感失败: {e}")
        raise HTTPException(status_code=500, detail=f"获取灵感失败: {str(e)}")

@router.delete("/api/inspiration-library/{inspiration_id}")
async def delete_inspiration(
    inspiration_id: str,
    current_user: dict = Depends(get_current_user),
):
    """删除指定灵感"""
    try:
        success = inspiration_service.delete_inspiration(inspiration_id)
        if success:
            return APIResponse(
                ok=True,
                data={"message": "灵感删除成功"}
            )
        else:
            raise HTTPException(status_code=404, detail="灵感不存在")
    except Exception as e:
        logger.error(f"删除灵感失败: {e}")
        raise HTTPException(status_code=500, detail=f"删除失败: {str(e)}")

@router.post("/api/inspiration-library/search")
async def search_inspirations(
    search_request: InspirationSearchRequest,
    current_user: dict = Depends(get_current_user),
):
    """搜索灵感"""
    try:
        results = inspiration_service.search_inspirations(
            keyword=search_request.keyword,
            genre=search_request.genre,
            tags=search_request.tags
        )
        return APIResponse(
            ok=True,
            data={"inspirations": results, "count": len(results)}
        )
    except Exception as e:
        logger.error(f"搜索灵感失败: {e}")
        raise HTTPException(status_code=500, detail=f"搜索失败: {str(e)}")

@router.get("/api/inspiration-library/stats")
async def get_library_stats(current_user: dict = Depends(get_current_user)):
    """获取灵感库统计信息"""
    try:
        inspirations = inspiration_service.list_inspirations()

        # 统计信息
        stats = {
            "total_count": len(inspirations),
            "genres": {},
            "tags": {},
            "recent_count": 0
        }

        # 统计类型和标签
        for inspiration in inspirations:
            genre = inspiration.get('genre', '未知')
            stats['genres'][genre] = stats['genres'].get(genre, 0) + 1

            tags = inspiration.get('tags', [])
            for tag in tags:
                stats['tags'][tag] = stats['tags'].get(tag, 0) + 1

        return APIResponse(
            ok=True,
            data={"stats": stats}
        )
    except Exception as e:
        logger.error(f"获取统计信息失败: {e}")
        raise HTTPException(status_code=500, detail=f"获取统计失败: {str(e)}")
