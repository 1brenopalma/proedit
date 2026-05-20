"""Render pipeline.

The render is one ffmpeg invocation that:
  1. For each enabled segment, builds an independent filter chain that trims
     audio + video, applies a SEGMENT-LOCAL zoom (crop driven by smoothstep
     between the segment's own keyframes), reframes to the output aspect, and
     emits [v_i]/[a_i] streams already at the canonical output resolution.
  2. Concatenates [v_i][a_i] pairs with `concat`. Both streams are trimmed
     identically and timestamp-reset, so AV stays in sync no matter how many
     cuts there are.
  3. Layers any user image overlays via `overlay` with `enable=between(t,...)`
     intervals computed in OUTPUT time.
  4. Burns the ASS subtitles.

Why per-segment zoom (not one global expression):
  - One global `crop` expression covering the whole edited timeline gets
    deeply nested with N segments × M keyframes. ffmpeg's expression parser
    starts producing odd results above ~30 keyframes (smoothstep terms
    cancel, the if-chain starts evaluating to a constant). Per-segment is
    short, predictable, and the math stays sample-accurate at every cut.
"""
from __future__ import annotations
import math
import subprocess
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Optional

from ..ffmpeg_path import ffmpeg_exe
from ..models import Project, Segment, ZoomKeyframe, Overlay
from .zoom import segment_local_keyframes


@dataclass
class RenderProgress:
    label: str
    fraction: float


ProgressCB = Callable[[RenderProgress], None]


# ---------- aspect ----------

def _aspect_dims(aspect: str, source_w: int, source_h: int, short_side: int) -> tuple[int, int]:
    if aspect == "source" or not source_w or not source_h:
        ratio = source_w / source_h if source_h else 16 / 9
    elif aspect == "16:9":
        ratio = 16 / 9
    elif aspect == "9:16":
        ratio = 9 / 16
    elif aspect == "1:1":
        ratio = 1.0
    else:
        ratio = 16 / 9
    if ratio >= 1:
        h = short_side
        w = int(round(h * ratio))
    else:
        w = short_side
        h = int(round(w / ratio))
    w += w % 2
    h += h % 2
    return w, h


# ---------- zoom expression building ----------

def _build_local_expr(zooms: list, dim: str) -> str:
    """Piecewise smoothstep expression in segment-local t (after setpts reset).

    `zooms` is a list of (t, scale, cx, cy) tuples (the format produced by
    pipeline.zoom.segment_local_keyframes). With 2 keyframes per segment the
    expression stays trivial.
    """
    if not zooms:
        return {"scale": "1.0", "cx": "0.5", "cy": "0.5"}[dim]
    zs = sorted(zooms, key=lambda z: z[0])
    dim_idx = {"scale": 1, "cx": 2, "cy": 3}[dim]

    def val(z) -> float:
        return float(z[dim_idx])

    expr = f"{val(zs[0]):.6f}"
    for a, b in zip(zs, zs[1:]):
        if b[0] - a[0] < 1e-4:
            continue
        r = f"((t-{a[0]:.6f})/{(b[0] - a[0]):.6f})"
        smooth = f"(0.5-0.5*cos(PI*{r}))"
        seg_expr = f"({val(a):.6f}+{smooth}*({val(b):.6f}-{val(a):.6f}))"
        expr = f"if(between(t,{a[0]:.6f},{b[0]:.6f}),{seg_expr},{expr})"
    expr = f"if(gte(t,{zs[-1][0]:.6f}),{val(zs[-1]):.6f},{expr})"
    return expr


# ---------- overlays ----------

def _remap_overlays_to_output(
    overlays: list[Overlay], segments: list[Segment], total_dur: float
) -> list[tuple[Overlay, float, float]]:
    """For each overlay, return (overlay, out_start, out_end) intervals clipped
    to the cut output (an overlay may span several enabled segments)."""
    enabled = [s for s in segments if s.enabled]
    out: list[tuple[Overlay, float, float]] = []
    out_offset = 0.0
    for seg in enabled:
        seg_dur = max(0.0, seg.src_end - seg.src_start)
        for ov in overlays:
            ov_end = ov.src_end if ov.src_end > 0 else seg.src_end
            s = max(ov.src_start, seg.src_start)
            e = min(ov_end, seg.src_end)
            if e > s:
                out.append((ov, out_offset + (s - seg.src_start),
                                out_offset + (e - seg.src_start)))
        out_offset += seg_dur
    return out


# ---------- ffmpeg orchestration ----------

def _ffmpeg_run(cmd: list[str], total_dur: float, on_progress: Optional[ProgressCB], label: str):
    proc = subprocess.Popen(
        cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=True, encoding="utf-8", errors="replace", bufsize=1,
    )
    assert proc.stderr is not None
    last_frac = 0.0
    stderr_buf: list[str] = []
    while True:
        line = proc.stderr.readline()
        if not line:
            if proc.poll() is not None:
                break
            continue
        stderr_buf.append(line)
        if "time=" in line and total_dur > 0:
            try:
                ts = line.split("time=", 1)[1].split(" ", 1)[0]
                h, m, s = ts.split(":")
                t = int(h) * 3600 + int(m) * 60 + float(s)
                frac = max(0.0, min(1.0, t / total_dur))
                if frac > last_frac + 0.005 and on_progress:
                    on_progress(RenderProgress(label, frac))
                    last_frac = frac
            except Exception:
                pass
    rc = proc.wait()
    if rc != 0:
        full_err = "".join(stderr_buf)
        meaningful = [l for l in stderr_buf[-60:] if "time=" not in l]
        tail = "".join(meaningful)[-3000:] or full_err[-3000:]
        try:
            from ..config import CACHE_DIR
            err_log = CACHE_DIR / f"ffmpeg_error_{int(time.time())}.log"
            err_log.write_text("CMD: " + " ".join(cmd) + "\n\n" + full_err, encoding="utf-8")
        except Exception:
            pass
        raise RuntimeError(f"ffmpeg failed ({rc}): {tail}")
    if on_progress:
        on_progress(RenderProgress(label, 1.0))


def _esc_expr(s: str) -> str:
    """Escape comma/colon/semicolon for use inside a filter argument value."""
    return s.replace("\\", "\\\\").replace(",", r"\,").replace(":", r"\:").replace(";", r"\;")


# ---------- main ----------

def render_project(
    project: Project,
    on_progress: Optional[ProgressCB] = None,
) -> Path:
    from .subtitles import remap_to_output, remap_to_output_words, write_ass, _wrap_text
    from ..config import EXPORTS_DIR, CACHE_DIR

    src = project.source_path
    enabled = [s for s in project.segments if s.enabled]
    total_out_dur = sum(s.src_end - s.src_start for s in enabled)
    if total_out_dur <= 0:
        raise RuntimeError("Nenhum segmento habilitado")

    work = CACHE_DIR / f"render_{project.id}_{uuid.uuid4().hex[:6]}"
    work.mkdir(parents=True, exist_ok=True)

    out_w, out_h = _aspect_dims(
        project.export.aspect, project.width, project.height, project.export.resolution,
    )
    target = f"{out_w}:{out_h}"

    # ---- subtitles ASS ----
    if project.caption_mode == "words":
        sub_lines = remap_to_output_words(project.captions, project.segments)
    else:
        sub_lines = remap_to_output(project.captions, project.segments)
        # Wrap long lines so they never exceed the visible frame width.
        sub_lines = [
            (s, e, _wrap_text(t, project.caption_max_chars), cx, cy)
            for (s, e, t, cx, cy) in sub_lines
        ]
    ass_path = work / "subs.ass"
    write_ass(ass_path, sub_lines, out_w, out_h, project.caption_style)

    # ---- overlay placement ----
    overlay_intervals = _remap_overlays_to_output(
        project.overlays, project.segments, total_out_dur,
    )
    overlay_by_id: dict[str, Overlay] = {}
    overlay_times: dict[str, list[tuple[float, float]]] = {}
    for ov, s, e in overlay_intervals:
        overlay_by_id[ov.id] = ov
        overlay_times.setdefault(ov.id, []).append((s, e))

    # ---- per-segment chains ----
    # Zoom keyframes for each segment are derived directly from zoom_mode +
    # zoom_amount (and any per-segment override) — never from the project's
    # cached zoom_keyframes list. This guarantees the export reflects the
    # current settings even after segment edits.
    chunks: list[str] = []
    for i, seg in enumerate(enabled):
        local_zooms = segment_local_keyframes(project, seg)
        scale_expr = _build_local_expr(local_zooms, "scale")
        cx_expr = _build_local_expr(local_zooms, "cx")
        cy_expr = _build_local_expr(local_zooms, "cy")

        crop_w = f"(iw/({scale_expr}))"
        crop_h = f"(ih/({scale_expr}))"
        crop_x = f"max(0,min((iw*({cx_expr})-{crop_w}/2),(iw-{crop_w})))"
        crop_y = f"max(0,min((ih*({cy_expr})-{crop_h}/2),(ih-{crop_h})))"
        crop_w_e = _esc_expr(crop_w); crop_h_e = _esc_expr(crop_h)
        crop_x_e = _esc_expr(crop_x); crop_y_e = _esc_expr(crop_y)

        chunks.append(
            f"[0:v]trim=start={seg.src_start:.4f}:end={seg.src_end:.4f},"
            f"setpts=PTS-STARTPTS,"
            f"crop=w={crop_w_e}:h={crop_h_e}:x={crop_x_e}:y={crop_y_e}:exact=1,"
            f"scale={target}:force_original_aspect_ratio=increase:flags=lanczos,"
            f"crop={target},setsar=1[v{i}]"
        )
        if project.has_audio:
            chunks.append(
                f"[0:a]atrim=start={seg.src_start:.4f}:end={seg.src_end:.4f},"
                f"asetpts=PTS-STARTPTS[a{i}]"
            )

    # ---- concat ----
    n = len(enabled)
    if project.has_audio:
        concat_in = "".join(f"[v{i}][a{i}]" for i in range(n))
        chunks.append(f"{concat_in}concat=n={n}:v=1:a=1[cv][ca]")
    else:
        concat_in = "".join(f"[v{i}]" for i in range(n))
        chunks.append(f"{concat_in}concat=n={n}:v=1:a=0[cv]")

    # ---- overlays ----
    last_video_label = "cv"
    overlay_inputs: list[str] = []
    overlay_id_to_input_idx: dict[str, int] = {}
    for idx, (ov_id, ov) in enumerate(overlay_by_id.items()):
        overlay_inputs.append(ov.src_path)
        overlay_id_to_input_idx[ov_id] = 1 + idx

    for i, (ov_id, ov) in enumerate(overlay_by_id.items()):
        in_idx = overlay_id_to_input_idx[ov_id]
        ow = max(2, int(round(ov.w * out_w)))
        ow = ow if ow % 2 == 0 else ow + 1
        oh = max(2, int(round(ov.h * out_h)))
        oh = oh if oh % 2 == 0 else oh + 1
        ox = int(round(ov.cx * out_w - ow / 2))
        oy = int(round(ov.cy * out_h - oh / 2))
        chunks.append(f"[{in_idx}:v]scale={ow}:{oh}[ovl{i}]")
        intervals = overlay_times.get(ov_id, [])
        if not intervals:
            continue
        cond = "+".join(f"between(t,{s:.3f},{e:.3f})" for s, e in intervals)
        cond_e = _esc_expr(cond)
        out_label = f"ovr{i}"
        chunks.append(
            f"[{last_video_label}][ovl{i}]overlay=x={ox}:y={oy}:enable='{cond_e}'[{out_label}]"
        )
        last_video_label = out_label

    # ---- subtitles ----
    if project.export.burn_subs and sub_lines:
        ass_arg = str(ass_path).replace("\\", "/").replace(":", r"\:")
        chunks.append(f"[{last_video_label}]subtitles='{ass_arg}'[outv]")
    else:
        chunks.append(f"[{last_video_label}]copy[outv]")

    graph = ";\n".join(chunks)
    script_path = work / "filter.txt"
    script_path.write_text(graph, encoding="utf-8")

    out_name = f"{project.id}_{uuid.uuid4().hex[:6]}.mp4"
    out_path = EXPORTS_DIR / out_name

    cmd: list[str] = [
        ffmpeg_exe(), "-y", "-hide_banner", "-loglevel", "error", "-stats",
        "-i", src,
    ]
    for ov_path in overlay_inputs:
        cmd += ["-i", ov_path]
    cmd += [
        "-filter_complex_script", str(script_path),
        "-map", "[outv]",
    ]
    if project.has_audio:
        cmd += ["-map", "[ca]", "-c:a", "aac", "-b:a", "192k"]
    cmd += [
        "-c:v", "libx264", "-preset", project.export.preset,
        "-crf", str(project.export.crf),
        "-pix_fmt", "yuv420p",
        "-r", str(project.export.fps),
        "-movflags", "+faststart",
        str(out_path),
    ]

    if on_progress:
        on_progress(RenderProgress("Renderizando", 0.0))
    _ffmpeg_run(cmd, total_out_dur, on_progress, "Renderizando")
    return out_path
