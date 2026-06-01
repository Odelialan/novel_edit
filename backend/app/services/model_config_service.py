import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional

from app.config import settings
from app.services.file_service import file_service
from app.utils.safe_io import atomic_write_json, safe_resolve


ModelProfile = Dict[str, Any]


class ModelConfigService:
    def __init__(self):
        pass

    def _safe_user_id(self, user_id: str) -> str:
        safe = re.sub(r"[^a-zA-Z0-9_.-]+", "_", str(user_id or "").strip())
        return safe or "anonymous"

    def user_settings_root(self, user_id: str = "") -> Path:
        if file_service.active_user_folder:
            path = file_service.user_settings_path
        else:
            path = safe_resolve(file_service.user_root_path(user_id), "settings")
        path.mkdir(parents=True, exist_ok=True)
        return path

    def user_config_path(self, user_id: str = "") -> Path:
        return safe_resolve(self.user_settings_root(user_id), "model-config.json")

    def _default_profile(self) -> ModelProfile:
        provider = (settings.AI_PROVIDER or "custom").strip() or "custom"
        if provider == "gemini":
            model = "gemini-3-pro-preview"
            base_url = settings.GEMINI_BASE_URL or "https://generativelanguage.googleapis.com"
            api_format = "gemini"
        else:
            model = "gpt-5.5"
            base_url = settings.OPENAI_BASE_URL or "https://api.openai.com/v1"
            api_format = "openai-compatible"

        return {
            "id": "user-default",
            "name": "Default",
            "apiFormat": api_format,
            "provider": provider,
            "model": model,
            "baseUrl": base_url.rstrip("/"),
            "wireApi": "chat",
            "authScheme": "bearer",
            "reasoningEffort": "high",
            "disableResponseStorage": True,
            "apiKey": "",
            "createdAt": datetime.utcnow().isoformat(),
            "updatedAt": datetime.utcnow().isoformat(),
        }

    def _normalize_profile(
        self,
        profile: Optional[ModelProfile],
        existing_profile: Optional[ModelProfile] = None,
        credential_profile: Optional[ModelProfile] = None,
    ) -> ModelProfile:
        profile = profile or {}
        fallback = existing_profile or self._default_profile()

        raw_id = profile.get("id") or fallback.get("id") or f"model-{int(datetime.utcnow().timestamp())}"
        profile_id = re.sub(r"[^a-zA-Z0-9_.-]+", "-", str(raw_id)).strip("-") or "model"
        wire_api = profile.get("wireApi") if profile.get("wireApi") in {"responses", "chat", "anthropic"} else fallback.get("wireApi", "chat")
        auth_scheme = profile.get("authScheme") if profile.get("authScheme") in {"bearer", "x-api-key", "none"} else fallback.get("authScheme", "bearer")

        model = str(profile.get("model") or fallback.get("model") or "gpt-5.5").strip()
        raw_name = str(profile.get("name") or fallback.get("name") or "").strip()
        provider = str(profile.get("provider") or fallback.get("provider") or "custom").strip() or "custom"
        api_format = str(profile.get("apiFormat") or fallback.get("apiFormat") or "").strip()
        if api_format not in {"openai-compatible", "gemini"}:
            base_hint = str(profile.get("baseUrl") or fallback.get("baseUrl") or "").lower()
            api_format = "gemini" if provider.lower() == "gemini" or "generativelanguage.googleapis.com" in base_hint else "openai-compatible"
        base_url = str(profile.get("baseUrl") or fallback.get("baseUrl") or "").strip().rstrip("/")
        if api_format == "gemini" and not base_url:
            base_url = settings.GEMINI_BASE_URL or "https://generativelanguage.googleapis.com"

        if isinstance(profile.get("apiKey"), str) and profile.get("apiKey").strip():
            api_key = profile.get("apiKey").strip()
        elif credential_profile and credential_profile.get("apiKey"):
            api_key = credential_profile.get("apiKey")
        else:
            api_key = (existing_profile or {}).get("apiKey", "")

        created_at = (existing_profile or {}).get("createdAt") or datetime.utcnow().isoformat()

        return {
            "id": profile_id,
            "name": (raw_name if raw_name and raw_name != "Custom" else model or "Model")[:80],
            "apiFormat": api_format,
            "provider": provider[:60],
            "model": model,
            "baseUrl": base_url,
            "wireApi": wire_api,
            "authScheme": auth_scheme,
            "reasoningEffort": str(profile.get("reasoningEffort") or fallback.get("reasoningEffort") or "high").strip(),
            "disableResponseStorage": bool(profile.get("disableResponseStorage", fallback.get("disableResponseStorage", True))),
            "apiKey": api_key,
            "createdAt": created_at,
            "updatedAt": datetime.utcnow().isoformat(),
        }

    def read_settings(self, user_id: str) -> Dict[str, Any]:
        path = self.user_config_path(user_id)
        if not path.exists():
            profile = self._default_profile()
            return {"activeProfileId": profile["id"], "profiles": [profile]}

        try:
            record = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            profile = self._default_profile()
            return {"activeProfileId": profile["id"], "profiles": [profile]}

        raw_profiles = record.get("profiles") if isinstance(record, dict) else []
        profiles = [
            self._normalize_profile(profile)
            for profile in raw_profiles
            if isinstance(profile, dict)
        ]
        if not profiles:
            profiles = [self._default_profile()]

        active_profile_id = record.get("activeProfileId")
        if not any(profile["id"] == active_profile_id for profile in profiles):
            active_profile_id = profiles[0]["id"]

        return {"activeProfileId": active_profile_id, "profiles": profiles}

    def public_settings(self, user_id: str) -> Dict[str, Any]:
        settings_record = self.read_settings(user_id)
        return {
            "activeProfileId": settings_record["activeProfileId"],
            "profiles": [self._public_profile(profile) for profile in settings_record["profiles"]],
        }

    def write_settings(self, user_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        existing = self.read_settings(user_id)
        existing_by_id = {profile["id"]: profile for profile in existing["profiles"]}
        raw_profiles = payload.get("profiles") if isinstance(payload.get("profiles"), list) else existing["profiles"]

        profiles: List[ModelProfile] = []
        for raw_profile in raw_profiles:
            if not isinstance(raw_profile, dict):
                continue
            credential_profile = existing_by_id.get(raw_profile.get("copyApiKeyFromProfileId"))
            profiles.append(
                self._normalize_profile(
                    raw_profile,
                    existing_by_id.get(raw_profile.get("id")),
                    credential_profile,
                )
            )

        if not profiles:
            profiles = [self._default_profile()]

        requested_active = payload.get("activeProfileId")
        active_profile_id = requested_active if any(profile["id"] == requested_active for profile in profiles) else profiles[0]["id"]

        record = {
            "activeProfileId": active_profile_id,
            "profiles": profiles,
            "updatedAt": datetime.utcnow().isoformat(),
        }
        path = self.user_config_path(user_id)
        path.parent.mkdir(parents=True, exist_ok=True)
        atomic_write_json(path, record)
        return self.public_settings(user_id)

    def set_active_profile(self, user_id: str, active_profile_id: str) -> Dict[str, Any]:
        settings_record = self.read_settings(user_id)
        if not any(profile["id"] == active_profile_id for profile in settings_record["profiles"]):
            raise ValueError("模型配置不存在")
        settings_record["activeProfileId"] = active_profile_id
        return self.write_settings(user_id, settings_record)

    def active_profile(self, user_id: str) -> ModelProfile:
        settings_record = self.read_settings(user_id)
        active_profile_id = settings_record["activeProfileId"]
        return next(
            (profile for profile in settings_record["profiles"] if profile["id"] == active_profile_id),
            settings_record["profiles"][0],
        )

    def _public_profile(self, profile: ModelProfile) -> ModelProfile:
        public = {**profile}
        api_key = str(public.pop("apiKey", "") or "")
        public["apiKey"] = ""
        public["apiKeyMasked"] = self._mask_key(api_key)
        public["hasApiKey"] = bool(api_key)
        return public

    def _mask_key(self, key: str) -> Optional[str]:
        if not key:
            return None
        if len(key) <= 10:
            return "configured"
        return f"{key[:6]}...{key[-4:]}"


model_config_service = ModelConfigService()
