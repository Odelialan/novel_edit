import json
import os
from pathlib import Path
from typing import List, Dict, Optional
from datetime import datetime
import logging

logger = logging.getLogger(__name__)

class InspirationLibraryService:
    def __init__(self, base_path: str = None):
        if base_path is None:
            # 使用与file_service相同的路径配置
            from ..config import settings
            self.fixed_base_path = None
        else:
            self.fixed_base_path = Path(base_path)
        self.base_path.mkdir(parents=True, exist_ok=True)

        # 初始化索引文件
        self._init_index()

    @property
    def base_path(self) -> Path:
        if self.fixed_base_path is not None:
            return self.fixed_base_path
        from app.services.file_service import file_service
        return file_service.novel_repo_path / "ai-inspiration"

    @property
    def index_file(self) -> Path:
        return self.base_path / "index.json"

    def _init_index(self):
        """初始化索引文件"""
        self.base_path.mkdir(parents=True, exist_ok=True)
        if not self.index_file.exists():
            self._save_index([])

    def _load_index(self) -> List[Dict]:
        """加载索引文件"""
        try:
            self._init_index()
            with open(self.index_file, 'r', encoding='utf-8') as f:
                return json.load(f)
        except Exception as e:
            logger.error(f"加载灵感库索引失败: {e}")
            return []

    def _save_index(self, index: List[Dict]):
        """保存索引文件"""
        try:
            self.base_path.mkdir(parents=True, exist_ok=True)
            with open(self.index_file, 'w', encoding='utf-8') as f:
                json.dump(index, f, ensure_ascii=False, indent=2)
        except Exception as e:
            logger.error(f"保存灵感库索引失败: {e}")

    def save_inspiration(self, inspiration: Dict) -> bool:
        """保存灵感到文件"""
        try:
            # 生成文件名
            self._init_index()
            timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
            filename = f"{timestamp}_{inspiration['id']}.json"
            file_path = self.base_path / filename

            # 保存灵感文件
            with open(file_path, 'w', encoding='utf-8') as f:
                json.dump(inspiration, f, ensure_ascii=False, indent=2)

            # 更新索引
            index = self._load_index()
            index.append({
                "id": inspiration['id'],
                "title": inspiration['title'],
                "filename": filename,
                "created_at": inspiration['created_at'],
                "genre": inspiration.get('genre', ''),
                "length": inspiration.get('length', ''),
                "tags": inspiration.get('tags', [])
            })
            self._save_index(index)

            logger.info(f"灵感已保存: {filename}")
            return True

        except Exception as e:
            logger.error(f"保存灵感失败: {e}")
            return False

    def get_inspiration(self, inspiration_id: str) -> Optional[Dict]:
        """获取指定灵感"""
        try:
            index = self._load_index()
            for item in index:
                if item['id'] == inspiration_id:
                    file_path = self.base_path / item['filename']
                    if file_path.exists():
                        with open(file_path, 'r', encoding='utf-8') as f:
                            return json.load(f)
            return None
        except Exception as e:
            logger.error(f"获取灵感失败: {e}")
            return None

    def list_inspirations(self) -> List[Dict]:
        """列出所有灵感"""
        try:
            index = self._load_index()
            # 按创建时间倒序排列
            return sorted(index, key=lambda x: x['created_at'], reverse=True)
        except Exception as e:
            logger.error(f"列出灵感失败: {e}")
            return []

    def delete_inspiration(self, inspiration_id: str) -> bool:
        """删除灵感"""
        try:
            index = self._load_index()
            for i, item in enumerate(index):
                if item['id'] == inspiration_id:
                    # 删除文件
                    file_path = self.base_path / item['filename']
                    if file_path.exists():
                        file_path.unlink()

                    # 从索引中移除
                    index.pop(i)
                    self._save_index(index)

                    logger.info(f"灵感已删除: {item['filename']}")
                    return True
            return False
        except Exception as e:
            logger.error(f"删除灵感失败: {e}")
            return False

    def search_inspirations(self, keyword: str = "", genre: str = "", tags: List[str] = None) -> List[Dict]:
        """搜索灵感"""
        try:
            inspirations = self.list_inspirations()
            results = []

            for inspiration in inspirations:
                # 关键词搜索
                if keyword and keyword.lower() not in inspiration['title'].lower():
                    continue

                # 类型搜索
                if genre and inspiration.get('genre', '') != genre:
                    continue

                # 标签搜索
                if tags:
                    inspiration_tags = inspiration.get('tags', [])
                    if not any(tag in inspiration_tags for tag in tags):
                        continue

                results.append(inspiration)

            return results
        except Exception as e:
            logger.error(f"搜索灵感失败: {e}")
            return []
