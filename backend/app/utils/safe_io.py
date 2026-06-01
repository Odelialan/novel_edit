import json
import os
import tempfile
from pathlib import Path
from typing import Any


class PathTraversalError(ValueError):
    """Raised when a resolved path escapes its allowed root."""


def safe_resolve(root: Path, *parts: str | Path, must_exist: bool = False) -> Path:
    root_path = Path(root).resolve()
    candidate = root_path

    for part in parts:
        part_path = Path(part)
        if part_path.is_absolute():
            raise PathTraversalError(f"absolute paths are not allowed: {part_path}")
        candidate = candidate / part_path

    resolved = candidate.resolve()
    try:
        resolved.relative_to(root_path)
    except ValueError as exc:
        raise PathTraversalError(f"path escapes root: {resolved}") from exc

    if must_exist and not resolved.exists():
        raise FileNotFoundError(str(resolved))
    return resolved


def atomic_write_text(path: Path, content: str, encoding: str = "utf-8") -> None:
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, temp_name = tempfile.mkstemp(
        prefix=f".{target.name}.",
        suffix=".tmp",
        dir=str(target.parent),
    )
    temp_path = Path(temp_name)
    try:
        with os.fdopen(fd, "w", encoding=encoding, newline="") as temp_file:
            temp_file.write(content)
            temp_file.flush()
            os.fsync(temp_file.fileno())
        os.replace(temp_path, target)
    finally:
        if temp_path.exists():
            temp_path.unlink()


def atomic_write_json(path: Path, payload: Any, *, indent: int = 2) -> None:
    content = json.dumps(payload, ensure_ascii=False, indent=indent) + "\n"
    atomic_write_text(path, content)
