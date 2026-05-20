"""Face tracking → zoom keyframes.

Strategy: sample frames at low rate (e.g. 4 fps), run mediapipe face detection,
record (t, cx, cy, w, h) in normalized coords. Smooth the track and emit zoom
keyframes with subtle scale variations per take to mimic dynamic editing.
"""
from __future__ import annotations
from pathlib import Path
import math
import subprocess
import numpy as np
from ..ffmpeg_path import ffmpeg_exe


def sample_face_track(
    video_path: str | Path,
    duration: float,
    sample_fps: float = 4.0,
    width: int = 320,
) -> list[dict]:
    """Run face detection on downscaled frames piped from ffmpeg.

    Returns a list of {t, cx, cy, w, h} (cx, cy in [0,1], w,h in [0,1]).
    Frames with no detection are omitted; we interpolate later.
    """
    import cv2
    import mediapipe as mp

    if duration <= 0:
        return []

    # ask ffmpeg for downscaled BGR frames at sample_fps
    cmd = [
        ffmpeg_exe(), "-hide_banner", "-loglevel", "error",
        "-i", str(video_path),
        "-vf", f"fps={sample_fps},scale={width}:-2",
        "-f", "rawvideo", "-pix_fmt", "bgr24",
        "-",
    ]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    assert proc.stdout is not None

    # we need to know the exact height ffmpeg picked — read first frame size by
    # using fixed even height: scale=320:-2 keeps aspect, so probe via header.
    # Simpler: assume 16:9 fallback then auto-detect from data length per frame.
    # We trust ffmpeg to be consistent; we'll deduce H from first chunk we read.

    # ffmpeg won't give us H ahead of time, so we use a known approach: ask for
    # fixed dims via 'scale=W:H:force_original_aspect_ratio=decrease,pad'.
    # But that distorts cx/cy. Instead: re-launch with explicit -s after probing.
    proc.terminate()
    try: proc.wait(timeout=2)
    except Exception: pass

    # Probe dimensions cheaply by extracting one frame
    probe_cmd = [
        ffmpeg_exe(), "-hide_banner", "-loglevel", "error",
        "-i", str(video_path),
        "-vf", f"scale={width}:-2",
        "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "bgr24", "-",
    ]
    probe_data = subprocess.run(probe_cmd, capture_output=True).stdout
    if not probe_data:
        return []
    # bytes per frame = width * h * 3
    h_guess = len(probe_data) // (width * 3)
    if h_guess <= 0:
        return []

    cmd = [
        ffmpeg_exe(), "-hide_banner", "-loglevel", "error",
        "-i", str(video_path),
        "-vf", f"fps={sample_fps},scale={width}:{h_guess}",
        "-f", "rawvideo", "-pix_fmt", "bgr24", "-",
    ]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    assert proc.stdout is not None

    track: list[dict] = []
    frame_size = width * h_guess * 3
    detector = mp.solutions.face_detection.FaceDetection(
        model_selection=1, min_detection_confidence=0.5,
    )
    try:
        idx = 0
        while True:
            buf = proc.stdout.read(frame_size)
            if len(buf) < frame_size:
                break
            frame = np.frombuffer(buf, dtype=np.uint8).reshape(h_guess, width, 3)
            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            res = detector.process(rgb)
            t = idx / sample_fps
            if res.detections:
                # take the largest detection
                best = max(
                    res.detections,
                    key=lambda d: d.location_data.relative_bounding_box.width
                    * d.location_data.relative_bounding_box.height,
                )
                bb = best.location_data.relative_bounding_box
                cx = bb.xmin + bb.width / 2
                cy = bb.ymin + bb.height / 2
                track.append({
                    "t": float(t),
                    "cx": float(np.clip(cx, 0.0, 1.0)),
                    "cy": float(np.clip(cy, 0.0, 1.0)),
                    "w": float(np.clip(bb.width, 0.0, 1.0)),
                    "h": float(np.clip(bb.height, 0.0, 1.0)),
                })
            idx += 1
    finally:
        detector.close()
        try:
            proc.stdout.close()
            proc.wait(timeout=2)
        except Exception:
            proc.kill()
    return track


def smooth_track(track: list[dict], window: int = 7) -> list[dict]:
    if not track:
        return []
    n = len(track)
    arr = np.array([[p["cx"], p["cy"], p["w"], p["h"]] for p in track])
    if n < 3:
        return track
    k = max(1, window | 1)  # odd
    pad = k // 2
    padded = np.pad(arr, ((pad, pad), (0, 0)), mode="edge")
    kernel = np.ones(k) / k
    smoothed = np.stack(
        [np.convolve(padded[:, c], kernel, mode="valid") for c in range(4)],
        axis=1,
    )
    out = []
    for i, p in enumerate(track):
        out.append({
            "t": p["t"],
            "cx": float(smoothed[i, 0]),
            "cy": float(smoothed[i, 1]),
            "w": float(smoothed[i, 2]),
            "h": float(smoothed[i, 3]),
        })
    return out


def _face_lookup(track: list[dict]):
    track_t = np.array([p["t"] for p in track]) if track else np.array([])
    def at(t: float) -> tuple[float, float] | None:
        if track_t.size == 0:
            return None
        idx = int(np.argmin(np.abs(track_t - t)))
        if abs(track_t[idx] - t) > 1.5:
            return None
        p = track[idx]
        return (p["cx"], p["cy"])
    return at


def zooms_for_segments_mode(
    segments: list[dict],
    track: list[dict],
    mode: str = "push_in",
    amount: float = 0.20,
    enabled_only: bool = True,
) -> list[dict]:
    """Generate zoom keyframes for the chosen mode.

    Modes:
      - off:        no zoom, keyframes returned empty (or a single identity).
      - alt_pop:    alternating takes hold a static zoom (no animation). Even
                    takes are 100%, odd takes are 100% + amount. Snaps between
                    takes (no interpolation across cuts).
      - push_in:    start each take at 100%, slow zoom-in to 100% + amount over
                    the duration. Short takes get reduced amount so the zoom
                    speed stays comfortable.
      - pull_out:   inverse of push_in.

    The zoom center is the detected face position (sampled at the take's
    midpoint, falling back to 0.5/0.5 if no detection within 1.5s).
    """
    if not segments or mode == "off":
        return []
    face_at = _face_lookup(track)
    keys: list[dict] = []
    sorted_segs = sorted(segments, key=lambda s: s["src_start"])
    if enabled_only:
        sorted_segs = [s for s in sorted_segs if s.get("enabled", True)]

    for i, seg in enumerate(sorted_segs):
        s = seg["src_start"]
        e = seg["src_end"]
        if e - s < 0.05:
            continue
        face = face_at((s + e) / 2)
        cx, cy = face if face else (0.5, 0.5)
        dur = e - s
        # length factor scales the amount based on take duration.
        # short take → smaller amount so zoom speed stays comfortable.
        len_factor = max(0.35, min(1.0, dur / 4.0))
        delta = amount * len_factor

        if mode == "alt_pop":
            scale = 1.0 + amount if (i % 2 == 1) else 1.0
            # tiny offset from boundary so the playhead never sees a frame at
            # exactly the cut with the previous segment's value
            keys.append({"t": s + 0.001, "scale": scale, "cx": cx, "cy": cy})
            keys.append({"t": e - 0.001, "scale": scale, "cx": cx, "cy": cy})
        elif mode == "push_in":
            keys.append({"t": s, "scale": 1.0, "cx": cx, "cy": cy})
            keys.append({"t": e, "scale": 1.0 + delta, "cx": cx, "cy": cy})
        elif mode == "pull_out":
            keys.append({"t": s, "scale": 1.0 + delta, "cx": cx, "cy": cy})
            keys.append({"t": e, "scale": 1.0, "cx": cx, "cy": cy})
        else:  # unknown mode
            keys.append({"t": s, "scale": 1.0, "cx": cx, "cy": cy})
            keys.append({"t": e, "scale": 1.0, "cx": cx, "cy": cy})
    return keys


def zooms_for_segments(
    segments: list[dict],
    track: list[dict],
    base_scale: float = 1.0,
    pulse_scale: float = 1.12,
    pulse_in_s: float = 0.4,
) -> list[dict]:
    """Legacy pulse generator (kept for backward compat with the auto_zoom API).
    New code should use zooms_for_segments_mode.
    """
    if not segments:
        return []
    face_at = _face_lookup(track)
    keys: list[dict] = []
    for seg in segments:
        s = seg["src_start"]
        e = seg["src_end"]
        face = face_at((s + e) / 2)
        cx, cy = face if face else (0.5, 0.5)
        keys.append({"t": s, "scale": base_scale, "cx": cx, "cy": cy})
        peak_t = min(s + pulse_in_s, e - 0.05)
        if peak_t > s:
            keys.append({"t": peak_t, "scale": pulse_scale, "cx": cx, "cy": cy})
        keys.append({"t": e, "scale": pulse_scale, "cx": cx, "cy": cy})
    return keys
