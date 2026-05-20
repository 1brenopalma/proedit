"""Probe video metadata via ffmpeg stderr (no ffprobe dependency)."""
from __future__ import annotations
import re
import subprocess
from ..ffmpeg_path import ffmpeg_exe


_RE_DUR = re.compile(r"Duration:\s+(\d+):(\d+):(\d+\.\d+)")
_RE_VID = re.compile(r"Stream #\d+:\d+.*?: Video: .*?(\d{2,5})x(\d{2,5})")
_RE_FPS = re.compile(r"(\d+(?:\.\d+)?)\s*fps")
_RE_AUD = re.compile(r"Stream #\d+:\d+.*?: Audio:")


def probe(path: str) -> dict:
    proc = subprocess.run(
        [ffmpeg_exe(), "-hide_banner", "-i", path],
        capture_output=True, text=True, encoding="utf-8", errors="replace",
    )
    text = proc.stderr or ""
    out = {"duration": 0.0, "width": 0, "height": 0, "fps": 30.0, "has_audio": False}
    m = _RE_DUR.search(text)
    if m:
        h, mi, s = m.groups()
        out["duration"] = int(h) * 3600 + int(mi) * 60 + float(s)
    m = _RE_VID.search(text)
    if m:
        out["width"], out["height"] = int(m.group(1)), int(m.group(2))
        # fps appears on the same Video stream line
        line_start = text.rfind("\n", 0, m.start()) + 1
        line_end = text.find("\n", m.end())
        line = text[line_start:line_end if line_end > 0 else None]
        mfps = _RE_FPS.search(line)
        if mfps:
            try:
                out["fps"] = float(mfps.group(1))
            except ValueError:
                pass
    out["has_audio"] = bool(_RE_AUD.search(text))
    return out
