"""JSON-on-disk project store. Single-user, no DB needed for MVP."""
from __future__ import annotations
import json
import uuid
from pathlib import Path
from threading import Lock
from .config import PROJECTS_DIR
from .models import Project

_lock = Lock()


def _path(project_id: str) -> Path:
    return PROJECTS_DIR / f"{project_id}.json"


def new_id() -> str:
    return uuid.uuid4().hex[:12]


def save(project: Project) -> None:
    with _lock:
        _path(project.id).write_text(project.model_dump_json(indent=2), encoding="utf-8")


def load(project_id: str) -> Project | None:
    p = _path(project_id)
    if not p.exists():
        return None
    return Project.model_validate_json(p.read_text(encoding="utf-8"))


def list_all() -> list[Project]:
    out = []
    for p in sorted(PROJECTS_DIR.glob("*.json")):
        try:
            out.append(Project.model_validate_json(p.read_text(encoding="utf-8")))
        except Exception:
            continue
    return out


def delete(project_id: str) -> bool:
    p = _path(project_id)
    if p.exists():
        p.unlink()
        return True
    return False
