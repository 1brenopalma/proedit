from pathlib import Path
import os

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("PROEDIT_DATA", ROOT / "data"))
UPLOADS_DIR = DATA_DIR / "uploads"
PROJECTS_DIR = DATA_DIR / "projects"
EXPORTS_DIR = DATA_DIR / "exports"
CACHE_DIR = DATA_DIR / "cache"

for d in (UPLOADS_DIR, PROJECTS_DIR, EXPORTS_DIR, CACHE_DIR):
    d.mkdir(parents=True, exist_ok=True)

WHISPER_MODEL = os.environ.get("PROEDIT_WHISPER_MODEL", "large-v3")
WHISPER_DEVICE = os.environ.get("PROEDIT_WHISPER_DEVICE", "cuda")
WHISPER_COMPUTE = os.environ.get("PROEDIT_WHISPER_COMPUTE", "float16")
WHISPER_LANG = os.environ.get("PROEDIT_WHISPER_LANG", "pt")  # set empty to autodetect

DEFAULT_PAUSE_THRESHOLD_MS = 200
DEFAULT_PADDING_MS = 80
DEFAULT_SILENCE_DB = -32.0
