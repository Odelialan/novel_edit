import argparse
import json
import re
import shutil
from datetime import datetime
from pathlib import Path


OWNER_EMAIL = "lanhanyue1996@gmail.com"


def safe_user_folder(email: str) -> str:
    value = str(email or "").strip().lower()
    value = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", value)
    value = re.sub(r"\s+", "_", value).strip(" .")
    if value in {"", ".", ".."}:
        raise ValueError("email does not produce a valid folder name")
    return value[:160]


def assert_under(path: Path, root: Path) -> Path:
    resolved = path.resolve()
    resolved.relative_to(root.resolve())
    return resolved


def unique_target(path: Path) -> Path:
    if not path.exists():
        return path
    timestamp = datetime.utcnow().strftime("%Y%m%d_%H%M%S")
    candidate = path.with_name(f"{path.name}.migrated_{timestamp}")
    index = 1
    while candidate.exists():
        candidate = path.with_name(f"{path.name}.migrated_{timestamp}_{index}")
        index += 1
    return candidate


def move_path(source: Path, target_dir: Path, dry_run: bool, actions: list[str]) -> None:
    if not source.exists():
        return
    target = unique_target(target_dir / source.name)
    actions.append(f"MOVE {source} -> {target}")
    if dry_run:
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(source), str(target))


def move_model_config(repo_root: Path, user_root: Path, dry_run: bool, actions: list[str]) -> None:
    legacy_root = repo_root / "user_data"
    if not legacy_root.exists():
        return

    settings_dir = user_root / "settings"
    model_target = unique_target(settings_dir / "model-config.json")
    raw_candidates = [
        legacy_root / "admin" / "model-config.json",
        legacy_root / "model-config.json",
    ]
    raw_candidates.extend(sorted(legacy_root.glob("*/model-config.json")))
    seen = set()
    candidates = []
    for candidate in raw_candidates:
        key = str(candidate.resolve())
        if key in seen:
            continue
        seen.add(key)
        candidates.append(candidate)

    moved_config = False
    for source in candidates:
        if not source.exists() or not source.is_file():
            continue
        if moved_config:
            legacy_target = unique_target(settings_dir / "legacy_model_configs" / source.parent.name / source.name)
            actions.append(f"MOVE {source} -> {legacy_target}")
            if not dry_run:
                legacy_target.parent.mkdir(parents=True, exist_ok=True)
                shutil.move(str(source), str(legacy_target))
            continue

        actions.append(f"MOVE {source} -> {model_target}")
        if not dry_run:
            model_target.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(source), str(model_target))
        moved_config = True

    if not dry_run and legacy_root.exists():
        for directory in sorted((path for path in legacy_root.rglob("*") if path.is_dir()), reverse=True):
            try:
                directory.rmdir()
            except OSError:
                pass

    remaining = list(legacy_root.iterdir()) if legacy_root.exists() else []
    if remaining:
        legacy_target = unique_target(settings_dir / "legacy_user_data")
        actions.append(f"MOVE {legacy_root} -> {legacy_target}")
        if not dry_run:
            legacy_target.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(legacy_root), str(legacy_target))
    else:
        actions.append(f"REMOVE_DIR {legacy_root}")
        if not dry_run:
            shutil.rmtree(legacy_root)


def write_marker(user_repo: Path, email: str, dry_run: bool, actions: list[str]) -> None:
    marker = user_repo / ".user_repo_initialized"
    payload = {
        "user_id": "",
        "email": email,
        "user_folder": safe_user_folder(email),
        "initialized_at": datetime.utcnow().isoformat(),
        "is_admin": False,
        "legacy_data_owner_email": email,
        "migration": "destructive-root-to-user",
    }
    actions.append(f"WRITE {marker}")
    if not dry_run:
        marker.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def migrate(repo_root: Path, email: str, dry_run: bool = False) -> list[str]:
    repo_root = repo_root.resolve()
    if not repo_root.exists() or not repo_root.is_dir():
        raise FileNotFoundError(f"repo root not found: {repo_root}")

    user_folder = safe_user_folder(email)
    users_root = assert_under(repo_root / "users", repo_root)
    user_root = assert_under(users_root / user_folder, repo_root)
    user_repo = assert_under(user_root / "novel_repo", repo_root)
    user_settings = assert_under(user_root / "settings", repo_root)

    actions: list[str] = []
    if not dry_run:
        user_repo.mkdir(parents=True, exist_ok=True)
        user_settings.mkdir(parents=True, exist_ok=True)

    global_config = repo_root / "global_config.json"
    if global_config.exists():
        target_global_config = user_repo / "global_config.json"
        if not target_global_config.exists():
            actions.append(f"COPY {global_config} -> {target_global_config}")
            if not dry_run:
                target_global_config.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(global_config, target_global_config)

    for source in sorted(repo_root.iterdir(), key=lambda item: item.name.lower()):
        if source.name == "users":
            continue
        if source.name == "global_config.json":
            continue
        if source.name == "user_data":
            continue
        if source.name.startswith("."):
            continue

        should_move = (
            source.name in {
                "ai-inspiration",
                "ai_prompts",
                "deleted",
                "ai_character_prompts.json",
                "global_writing_goals.json",
            }
            or (source.is_dir() and re.match(r"^\d{3}_", source.name))
            or (source.is_file() and source.suffix.lower() == ".md")
        )
        if should_move:
            move_path(source, user_repo, dry_run, actions)

    move_model_config(repo_root, user_root, dry_run, actions)
    write_marker(user_repo, email, dry_run, actions)
    return actions


def main() -> None:
    parser = argparse.ArgumentParser(description="Move legacy root novel_repo data into a user-owned directory.")
    parser.add_argument("--repo-root", default="novel_repo")
    parser.add_argument("--email", default=OWNER_EMAIL)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    actions = migrate(Path(args.repo_root), args.email, args.dry_run)
    for action in actions:
        print(action)


if __name__ == "__main__":
    main()
