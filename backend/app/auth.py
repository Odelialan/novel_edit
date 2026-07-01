from datetime import datetime, timedelta
from typing import Optional
from fastapi import HTTPException, status, Depends
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from passlib.context import CryptContext
from jose import JWTError, jwt

from app.config import settings
from app.models import UserInfo
from app.services.file_service import file_service
from app.services.user_store import SQLiteUserStore

# 密码加密上下文
pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")

# JWT 安全依赖
security = HTTPBearer()

class AuthService:
    def __init__(self):
        self.user_store = SQLiteUserStore(
            database_url=settings.DATABASE_URL,
            legacy_users_file=f"{settings.SECRETS_PATH}/users.json",
        )

    def verify_password(self, plain_password: str, hashed_password: str) -> bool:
        """验证密码"""
        return pwd_context.verify(plain_password, hashed_password)

    def get_password_hash(self, password: str) -> str:
        """获取密码哈希"""
        return pwd_context.hash(password)

    def is_setup_required(self) -> bool:
        """检查是否需要初始化设置"""
        return self.user_store.is_setup_required()

    def setup_user(self, email: str, password: str) -> bool:
        """初始化用户（仅在空仓库时允许）"""
        if not settings.ADMIN_SETUP_TOKEN:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="管理员初始化令牌未配置"
            )

        if not self.is_setup_required():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="用户已存在，无法重复初始化"
            )

        created = self.user_store.create_initial_admin(
            email=email,
            password_hash=self.get_password_hash(password),
        )
        if created:
            file_service.ensure_user_repo_structure("admin", email=email, is_admin=True)
        return created

    def verify_admin_setup_token(self, token: str) -> None:
        if not settings.ADMIN_SETUP_TOKEN:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="管理员初始化令牌未配置"
            )
        if token != settings.ADMIN_SETUP_TOKEN:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="管理员初始化令牌无效"
            )

    def register_user(self, email: str, password: str) -> bool:
        """注册普通用户（系统初始化完成后允许）"""
        if self.is_setup_required():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="系统尚未初始化，请先完成管理员初始化"
            )

        user_id = self.user_store.create_user(
            email=email,
            password_hash=self.get_password_hash(password),
            is_admin=False,
        )
        if not user_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="该邮箱已被注册"
            )
        file_service.ensure_user_repo_structure(user_id, email=email, is_admin=False)
        return True

    def authenticate_user(self, email: str, password: str) -> Optional[dict]:
        """认证用户"""
        user = self.user_store.get_user_by_email(email)
        if not user:
            return None

        if self.verify_password(password, user["password_hash"]):
            file_service.ensure_user_repo_structure(
                user["user_id"],
                email=user["email"],
                is_admin=bool(user["is_admin"]),
            )
            return {
                "user_id": user["user_id"],
                "email": user["email"],
                "created_at": user["created_at"],
                "is_admin": user["is_admin"],
                "nickname": user.get("nickname", ""),
                "avatar_url": user.get("avatar_url", ""),
                "bio": user.get("bio", ""),
            }
        return None

    def hydrate_token_payload(self, payload: dict) -> Optional[dict]:
        if not payload:
            return None

        user = None
        user_id = payload.get("user_id")
        if user_id:
            user = self.user_store.get_user_by_id(user_id)
        if not user and payload.get("email"):
            user = self.user_store.get_user_by_email(payload.get("email"))
        if not user:
            return None

        hydrated = payload.copy()
        hydrated.update({
            "user_id": user["user_id"],
            "email": user["email"],
            "created_at": user["created_at"],
            "is_admin": bool(user["is_admin"]),
            "nickname": user.get("nickname", ""),
            "avatar_url": user.get("avatar_url", ""),
            "bio": user.get("bio", ""),
        })
        return hydrated

    def grant_admin_by_email(self, email: str) -> bool:
        """授予用户管理员权限"""
        updated = self.user_store.set_admin_by_email(email=email, is_admin=True)
        if not updated:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="目标用户不存在"
            )
        return True

    def create_access_token(self, data: dict) -> str:
        """创建访问令牌"""
        to_encode = data.copy()
        expire = datetime.utcnow() + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
        to_encode.update({"exp": expire})
        encoded_jwt = jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)
        return encoded_jwt

    def verify_token(self, token: str) -> Optional[dict]:
        """验证令牌"""
        try:
            payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
            user_id: str = payload.get("user_id")
            if user_id is None:
                return None
            return payload
        except JWTError:
            return None

    def change_password(self, user_id: str, old_password: str, new_password: str) -> bool:
        """修改密码"""
        user = self.user_store.get_user_by_id(user_id)
        if not user:
            return False

        if not self.verify_password(old_password, user["password_hash"]):
            return False

        return self.user_store.update_password_hash(
            user_id=user_id,
            new_hash=self.get_password_hash(new_password),
        )

    def update_profile(self, user_id: str, nickname: str, avatar_url: str, bio: str) -> bool:
        """更新个人资料"""
        user = self.user_store.get_user_by_id(user_id)
        if not user:
            return False
        return self.user_store.update_profile(
            user_id=user_id,
            nickname=nickname,
            avatar_url=avatar_url,
            bio=bio,
        )

    def get_user_info(self, user_id: str) -> Optional[UserInfo]:
        """获取用户信息"""
        user = self.user_store.get_user_by_id(user_id)
        if not user:
            return None

        return UserInfo(
            user_id=user["user_id"],
            email=user["email"],
            created_at=datetime.fromisoformat(user["created_at"]),
            is_admin=bool(user["is_admin"]),
            nickname=user.get("nickname", ""),
            avatar_url=user.get("avatar_url", ""),
            bio=user.get("bio", ""),
        )

# 创建认证服务实例
auth_service = AuthService()

async def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(security)):
    """获取当前用户（依赖注入）"""
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="无效的认证凭据",
        headers={"WWW-Authenticate": "Bearer"},
    )

    token = credentials.credentials
    payload = auth_service.verify_token(token)
    if payload is None:
        raise credentials_exception
    payload = auth_service.hydrate_token_payload(payload)
    if payload is None:
        raise credentials_exception

    with file_service.user_scope(
        payload.get("user_id"),
        email=payload.get("email", ""),
        is_admin=bool(payload.get("is_admin", False)),
    ):
        yield payload

async def get_current_admin(current_user: dict = Depends(get_current_user)) -> dict:
    if not current_user.get("is_admin", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="需要管理员权限"
        )
    return current_user
