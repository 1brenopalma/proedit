"""Zoom — single source of truth.

Both the renderer and the timeline visualization derive their zoom values from
this module. The previous approach stored a `zoom_keyframes` cache on the
project and used it for rendering, which got stale every time the user edited
segments (split, trim, reorder, delete). The result was push_in/pull_out/
alt_pop modes appearing not to "take" in the export even though the UI looked
right.

Now `zoom_mode + zoom_amount + segments + face_track + per-segment overrides`
are the inputs, and the keyframes are a derived view computed at the moment
they're needed. The renderer reads them directly, so it can never drift from
what the user picked.
"""
from __future__ import annotations
import math
from typing import Optional
import numpy as np

from ..models import Project, Segment


def _face_center(face_track: list[dict], t: float, max_gap_s: float = 1.5) -> Optional[tuple[float, float]]:
    if not face_track:
        return None
    track_t = np.array([p["t"] for p in face_track])
    idx = int(np.argmin(np.abs(track_t - t)))
    if abs(track_t[idx] - t) > max_gap_s:
        return None
    p = face_track[idx]
    return (float(p["cx"]), float(p["cy"]))


def segment_zoom_center(seg: Segment, face_track: list[dict]) -> tuple[float, float]:
    """Where the zoom is aimed for this segment. User override wins."""
    if seg.zoom_cx is not None and seg.zoom_cy is not None:
        return (float(seg.zoom_cx), float(seg.zoom_cy))
    face = _face_center(face_track, (seg.src_start + seg.src_end) / 2)
    return face if face else (0.5, 0.5)


def _length_factor(seg_dur: float) -> float:
    """Short takes get a smaller zoom amount so the speed stays comfortable."""
    return max(0.35, min(1.0, seg_dur / 4.0))


def _enabled_index(project: Project, seg: Segment) -> int:
    """Position of `seg` among ENABLED segments (in array order). Used for
    alt_pop alternation."""
    n = 0
    for s in project.segments:
        if s.id == seg.id:
            return n
        if s.enabled:
            n += 1
    return n


def segment_local_keyframes(project: Project, seg: Segment) -> list[tuple[float, float, float, float]]:
    """Return (t, scale, cx, cy) keyframes in segment-local time (start at 0).

    Always exactly 2 keyframes: the start state and the end state of the
    segment for the chosen mode. The renderer's smoothstep handles the
    interpolation in between.
    """
    cx, cy = segment_zoom_center(seg, project.face_track)
    dur = max(0.0, seg.src_end - seg.src_start)
    if dur <= 0:
        return [(0.0, 1.0, cx, cy)]

    mode = project.zoom_mode
    if mode == "off":
        return [(0.0, 1.0, cx, cy), (dur, 1.0, cx, cy)]

    delta = project.zoom_amount * _length_factor(dur)
    if mode == "push_in":
        return [(0.0, 1.0, cx, cy), (dur, 1.0 + delta, cx, cy)]
    if mode == "pull_out":
        return [(0.0, 1.0 + delta, cx, cy), (dur, 1.0, cx, cy)]
    if mode == "alt_pop":
        idx = _enabled_index(project, seg)
        s = (1.0 + project.zoom_amount) if (idx % 2 == 1) else 1.0
        return [(0.0, s, cx, cy), (dur, s, cx, cy)]
    # Unknown mode = no zoom
    return [(0.0, 1.0, cx, cy), (dur, 1.0, cx, cy)]


def zoom_at_source_time(project: Project, t: float) -> dict:
    """Sample the zoom (scale, cx, cy) at a given SOURCE time.

    Used by the API to feed the timeline visualization and for any preview
    that wants per-frame state. Returns identity if t is not inside any enabled
    segment.
    """
    seg = None
    for s in project.segments:
        if s.enabled and s.src_start <= t <= s.src_end:
            seg = s
            break
    if seg is None:
        return {"scale": 1.0, "cx": 0.5, "cy": 0.5}
    keys = segment_local_keyframes(project, seg)
    local = max(0.0, min(seg.src_end - seg.src_start, t - seg.src_start))
    # interpolate
    return _interp(keys, local)


def _interp(keys: list[tuple[float, float, float, float]], t: float) -> dict:
    if not keys:
        return {"scale": 1.0, "cx": 0.5, "cy": 0.5}
    if t <= keys[0][0]:
        _, s, cx, cy = keys[0]
        return {"scale": s, "cx": cx, "cy": cy}
    if t >= keys[-1][0]:
        _, s, cx, cy = keys[-1]
        return {"scale": s, "cx": cx, "cy": cy}
    for a, b in zip(keys, keys[1:]):
        if a[0] <= t <= b[0]:
            r = (t - a[0]) / max(1e-6, b[0] - a[0])
            r = 0.5 - 0.5 * math.cos(math.pi * r)
            return {
                "scale": a[1] + r * (b[1] - a[1]),
                "cx": a[2] + r * (b[2] - a[2]),
                "cy": a[3] + r * (b[3] - a[3]),
            }
    _, s, cx, cy = keys[-1]
    return {"scale": s, "cx": cx, "cy": cy}


def generate_zoom_keyframes(project: Project) -> list[dict]:
    """Source-time zoom keyframes for the timeline visualization.

    Two keyframes per enabled segment: start and end. We don't try to express
    the smoothstep interpolation as keyframes — it's still smoothstep at render
    time; this is just a coarse marker on the timeline.
    """
    out: list[dict] = []
    for seg in project.segments:
        if not seg.enabled:
            continue
        keys = segment_local_keyframes(project, seg)
        for (lt, s, cx, cy) in keys:
            out.append({"t": seg.src_start + lt, "scale": s, "cx": cx, "cy": cy})
    return out
