from pydantic import BaseModel, EmailStr, Field, field_validator
from typing import Optional, List, Dict, Any
from datetime import datetime

# 通用响应模型
class APIResponse(BaseModel):
    ok: bool
    data: Optional[Dict[str, Any]] = None
    error: Optional[Dict[str, str]] = None

# 认证相关模型
class UserSetup(BaseModel):
    password: str
    email: EmailStr

class AdminGrantRequest(BaseModel):
    email: EmailStr

class UserLogin(BaseModel):
    email: EmailStr
    password: str

class UserInfo(BaseModel):
    user_id: str
    email: str
    created_at: datetime
    is_admin: bool = False
    nickname: str = ""
    avatar_url: str = ""
    bio: str = ""

class UserProfileUpdate(BaseModel):
    nickname: Optional[str] = Field(default="", max_length=80)
    avatar_url: Optional[str] = Field(default="", max_length=500)
    bio: Optional[str] = Field(default="", max_length=500)

    @field_validator("nickname", "avatar_url", "bio", mode="before")
    @classmethod
    def normalize_optional_text(cls, value):
        if value is None:
            return ""
        return str(value).strip()

class ChangePassword(BaseModel):
    old_password: str
    new_password: str

class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"

# 小说相关模型
class NovelCreate(BaseModel):
    title: str
    slug: str
    meta: Optional[Dict[str, Any]] = {}

class NovelInfo(BaseModel):
    id: str
    title: str
    slug: str
    meta: Dict[str, Any]
    created_at: datetime
    updated_at: datetime

class NovelOverview(BaseModel):
    novel_info: NovelInfo
    characters_count: int
    chapters_count: int
    outlines_count: int

# 章节相关模型
class ChapterCreate(BaseModel):
    title: str
    order: int
    content: str
    file_format: Optional[str] = 'txt'  # 支持 'txt' 或 'md'

class ChapterUpdate(BaseModel):
    title: Optional[str] = None
    content: Optional[str] = None
    order: Optional[int] = None
    file_format: Optional[str] = None  # 支持 'txt' 或 'md'
    autosave: Optional[bool] = False

class ChapterInfo(BaseModel):
    id: str
    title: str
    order: int
    novel_id: str
    created_at: datetime
    updated_at: datetime
    file_path: str

# 角色相关模型
class CharacterCreate(BaseModel):
    name: str
    aliases: List[str] = []
    tags: List[str] = []
    importance: Optional[str] = None
    gender: Optional[str] = None
    age: Optional[int] = None
    appearance: Optional[str] = None
    personality: Optional[str] = None
    relationships: List[Dict[str, str]] = []
    notes: Optional[str] = None
    # 角色类型（如：女主角/男主角/女二/男二/女三/男三/配角）
    role_type: Optional[str] = None
    # 结构化设定（可选，包含：身份职业/家庭关系/早年经历/观念信仰/优点/缺点/成就/社会阶层/习惯嗜好等）
    profile: Optional[Dict[str, Any]] = None

    @field_validator("age", mode="before")
    @classmethod
    def normalize_age(cls, value):
        if value is None or value == "":
            return None
        if isinstance(value, str):
            digits = "".join(ch for ch in value if ch.isdigit())
            return int(digits) if digits else None
        return value

class CharacterInfo(BaseModel):
    id: str
    name: str
    aliases: List[str]
    tags: List[str] = []
    importance: Optional[str] = None
    gender: Optional[str]
    age: Optional[int]
    appearance: Optional[str]
    personality: Optional[str]
    relationships: List[Dict[str, str]]
    notes: Optional[str]
    novel_id: str
    created_at: datetime
    updated_at: datetime
    role_type: Optional[str] = None
    profile: Optional[Dict[str, Any]] = None

# AI相关模型
class AIExpandRequest(BaseModel):
    novel_id: str
    prompt_template: Optional[str] = None
    input_summary: str
    style: Optional[str] = "default"
    max_tokens: int = 1000
    other_input: Optional[str] = ""

class AIPolishRequest(BaseModel):
    text: str
    preserve_content: bool = True
    style: Optional[str] = "default"
    novel_id: Optional[str] = None
    mode: Optional[str] = "paragraph"
    other_input: Optional[str] = ""

    @field_validator("mode", mode="before")
    @classmethod
    def normalize_polish_mode(cls, value):
        if value is None or value == "":
            return "paragraph"

        normalized = str(value).strip().lower().replace("-", "_")
        aliases = {
            "sentence": "sentence",
            "paragraph": "paragraph",
            "full": "full_text",
            "fulltext": "full_text",
            "full_text": "full_text",
            "full_novel": "full_text",
            "chapter": "full_text",
            "document": "full_text",
        }
        if normalized not in aliases:
            raise ValueError("润色模式无效")
        return aliases[normalized]

class AISummarizeRequest(BaseModel):
    text: str
    max_sentences: int = 3
    summary_type: str = "chapter"
    novel_id: str = None
    chapter_number: int = None

class AIResponse(BaseModel):
    result_text: str

class AICharacterGenerateRequest(BaseModel):
    novel_id: str
    # 角色类型（影响提示词选择）
    role_type: Optional[str] = None
    # 已输入的部分字段（从表单传入，用于AI补全）
    seed: Dict[str, Any] = {}
    # 故事信息/标签/设定（可选，增强上下文）
    story_info: Optional[str] = None
    # 指定提示词key（可选，不传则按 role_type 选择默认）
    prompt_key: Optional[str] = None

# 同步相关模型
class SyncPushRequest(BaseModel):
    novel_id: str
    path: str
    content: str
    timestamp: str  # 改为字符串类型，支持ISO格式时间戳

class SyncPullResponse(BaseModel):
    novel_id: str
    files: Dict[str, Dict[str, Any]]  # path -> {etag, mtime, size}

class VersionInfo(BaseModel):
    version_id: str
    timestamp: datetime
    file_path: str

# 隧道相关模型
