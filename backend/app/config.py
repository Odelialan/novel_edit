import os
import json
from dotenv import load_dotenv
from typing import Optional

load_dotenv()

DEFAULT_ALLOWED_ORIGINS = [
    "http://localhost:3000",
    "http://localhost:3001",
    "http://127.0.0.1:3000",
    "http://127.0.0.1:3001",
]


def parse_csv_env(name: str, default: list[str]) -> list[str]:
    raw = os.getenv(name)
    if raw is None:
        return default
    return [item.strip() for item in raw.split(",") if item.strip()]


def parse_bool_env(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


class Settings:
    # 基础配置
    APP_NAME = "Novel Writing Platform"
    VERSION = "3.1.0"
    DEBUG = os.getenv("DEBUG", "False").lower() == "true"

    # 服务器配置
    HOST = os.getenv("HOST", "0.0.0.0")
    PORT = int(os.getenv("PORT", "8000"))

    # 安全配置
    SECRET_KEY = os.getenv("SECRET_KEY", "")
    ADMIN_SETUP_TOKEN = os.getenv("ADMIN_SETUP_TOKEN", "")
    ALGORITHM = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES = 60 * 24 * 7  # 7 days

    # 文件存储配置（默认定位到项目根下的 novel_repo）
    # 获取项目根目录的绝对路径
    PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    _RAW_NOVEL_REPO_PATH = os.getenv("NOVEL_REPO_PATH")
    NOVEL_REPO_PATH = _RAW_NOVEL_REPO_PATH or os.path.join(PROJECT_ROOT, "novel_repo")
    if not os.path.isabs(NOVEL_REPO_PATH):
        NOVEL_REPO_PATH = os.path.abspath(os.path.join(PROJECT_ROOT, NOVEL_REPO_PATH))
    SECRETS_PATH = os.getenv("SECRETS_PATH", "./secrets")
    LOGS_PATH = os.getenv("LOGS_PATH", "./logs")
    MAX_VERSIONS = int(os.getenv("MAX_VERSIONS", "100"))
    CHAPTER_FILE_WATCHER_ENABLED = parse_bool_env("CHAPTER_FILE_WATCHER_ENABLED", True)
    CHAPTER_FILE_WATCHER_POLL_INTERVAL = float(os.getenv("CHAPTER_FILE_WATCHER_POLL_INTERVAL", "1"))
    CHAPTER_FILE_WATCHER_DEBOUNCE_SECONDS = float(os.getenv("CHAPTER_FILE_WATCHER_DEBOUNCE_SECONDS", "2"))

    # AI 配置
    AI_PROVIDER = os.getenv("AI_PROVIDER", "gemini")  # openai|gemini
    OPENAI_API_KEY: Optional[str] = os.getenv("OPENAI_API_KEY")
    OPENAI_BASE_URL: Optional[str] = os.getenv("OPENAI_BASE_URL")
    GEMINI_API_KEY: Optional[str] = os.getenv("GEMINI_API_KEY")
    GEMINI_BASE_URL: Optional[str] = os.getenv("GEMINI_BASE_URL", "https://generativelanguage.googleapis.com")


    # 数据库配置
    DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./novel_platform.db")

    # CORS配置
    ALLOWED_ORIGINS = parse_csv_env("ALLOWED_ORIGINS", DEFAULT_ALLOWED_ORIGINS)

    def __init__(self):
        default_secret = "your-secret-key-change-in-production"
        if not self.SECRET_KEY:
            if self.DEBUG:
                self.SECRET_KEY = "dev-secret-key-change-before-deploy"
            else:
                raise RuntimeError("SECRET_KEY must be set when DEBUG=false")
        elif self.SECRET_KEY == default_secret and not self.DEBUG:
            raise RuntimeError("SECRET_KEY must not use the example value when DEBUG=false")

        # 确保必要目录存在
        for path in [self.NOVEL_REPO_PATH, self.SECRETS_PATH, self.LOGS_PATH]:
            os.makedirs(path, exist_ok=True)

        # 从 JSON 文件加载 AI 密钥（若存在）
        try:
            ai_keys_path = os.path.join(self.SECRETS_PATH, "ai_keys.json")
            if os.path.exists(ai_keys_path):
                with open(ai_keys_path, "r", encoding="utf-8") as f:
                    data = json.load(f)
                # 若环境变量未设置，则采用文件中的值
                if not self.OPENAI_API_KEY:
                    self.OPENAI_API_KEY = data.get("OPENAI_API_KEY")
                if not self.OPENAI_BASE_URL:
                    self.OPENAI_BASE_URL = data.get("OPENAI_BASE_URL")
                if not self.GEMINI_API_KEY:
                    self.GEMINI_API_KEY = data.get("GEMINI_API_KEY")
                if not self.GEMINI_BASE_URL:
                    self.GEMINI_BASE_URL = data.get("GEMINI_BASE_URL")
        except Exception:
            # 出错时静默继续，使用环境变量
            pass

        # 若未显式指定且已提供 Gemini Key，则默认启用 gemini
        if (self.AI_PROVIDER is None or self.AI_PROVIDER == "mock") and self.GEMINI_API_KEY:
            self.AI_PROVIDER = "gemini"

settings = Settings()
