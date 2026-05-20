"""Subtitle generation for the OUTPUT timeline.

Captions are stored against source time. After segment cuts, we remap caption
times to output time and write an ASS file (richer styling than SRT). The
ASS style is built dynamically from the project's CaptionStyle so the preview
and the export use the same numbers.
"""
from __future__ import annotations
from pathlib import Path
from ..models import Caption, CaptionStyle, Segment


def _hex_to_ass_color(hex_rgb: str, alpha: float = 1.0) -> str:
    """Convert #RRGGBB + alpha [0..1] to ASS &HAABBGGRR.

    ASS uses inverted alpha (00=opaque, FF=transparent) and BGR order.
    """
    h = (hex_rgb or "#000000").lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    if len(h) != 6:
        h = "000000"
    rr, gg, bb = h[0:2], h[2:4], h[4:6]
    aa = max(0, min(255, int(round((1.0 - max(0.0, min(1.0, alpha))) * 255))))
    return f"&H{aa:02X}{bb}{gg}{rr}"


def build_style_line(style: CaptionStyle) -> str:
    """Build the single 'Style: Default,...' line of an ASS file."""
    has_box = style.bg_alpha > 0.001
    border_style = 3 if has_box else 1  # 3 = opaque box, 1 = outline+shadow
    primary = _hex_to_ass_color(style.color, 1.0)
    secondary = primary
    outline = _hex_to_ass_color(style.outline_color, 1.0)
    if has_box:
        # BackColour is the box fill
        back = _hex_to_ass_color(style.bg_color, style.bg_alpha)
    else:
        # BackColour is the drop-shadow color when BorderStyle=1
        back = _hex_to_ass_color(style.shadow_color, 0.7)
    bold = -1 if style.bold else 0
    italic = -1 if style.italic else 0
    fields = [
        "Style: Default",
        style.font_family or "Arial",
        str(int(style.font_size)),
        primary, secondary, outline, back,
        str(bold), str(italic), "0", "0",
        "100", "100",                # ScaleX, ScaleY
        f"{style.letter_spacing:.2f}",  # Spacing
        "0",                          # Angle
        str(border_style),
        f"{style.outline_width:.2f}",
        f"{style.shadow_offset:.2f}",
        "2",                          # Alignment (bottom-center; we override per-line via \pos)
        "40", "40", "140",            # MarginL, MarginR, MarginV
        "1",                          # Encoding (1=default)
    ]
    return ",".join(fields)


def remap_to_output_words(
    captions: list[Caption], segments: list[Segment]
) -> list[tuple[float, float, str, float, float]]:
    """One ASS line per word — TikTok/CapCut karaokê style.

    Each Whisper word's start/end is mapped through the cuts. The caption's
    cx/cy is reused for every word that belongs to it, so the user only needs
    to position the line as a whole (in the preview drag-handle).

    Falls back to nothing if a caption has no word-level timing (older state).
    """
    enabled = [s for s in segments if s.enabled]
    out: list[tuple[float, float, str, float, float]] = []
    out_offset = 0.0
    for seg in enabled:
        seg_dur = max(0.0, seg.src_end - seg.src_start)
        for cap in captions:
            if not cap.words:
                continue
            for w in cap.words:
                ws = max(w.start, seg.src_start)
                we = min(w.end, seg.src_end)
                if we <= ws:
                    continue
                out.append((
                    out_offset + (ws - seg.src_start),
                    out_offset + (we - seg.src_start),
                    w.text.strip(),
                    cap.cx, cap.cy,
                ))
        out_offset += seg_dur
    return sorted(out, key=lambda x: x[0])


def _wrap_text(text: str, max_chars: int) -> str:
    """Insert \\N at word boundaries so no line is wider than ~max_chars.

    ASS uses \\N for a hard line break. We don't break inside a word.
    """
    if not text or len(text) <= max_chars:
        return text
    words = text.split()
    out_lines: list[str] = []
    cur = ""
    for w in words:
        candidate = (cur + " " + w).strip()
        if len(candidate) > max_chars and cur:
            out_lines.append(cur)
            cur = w
        else:
            cur = candidate
    if cur:
        out_lines.append(cur)
    return "\\N".join(out_lines)


def remap_to_output(
    captions: list[Caption], segments: list[Segment]
) -> list[tuple[float, float, str, float, float]]:
    """Remap captions from source time to output time.

    Returns tuples (out_start, out_end, text, cx, cy) where cx/cy are normalized
    [0..1] over the output frame. A caption is dropped entirely if it falls
    outside any enabled segment; otherwise it's clipped to the segment
    intersection (and may be split across multiple segments — each kept piece
    yields a tuple with the same text and position).
    """
    enabled = [s for s in segments if s.enabled]
    out: list[tuple[float, float, str, float, float]] = []
    out_offset = 0.0
    for seg in enabled:
        seg_dur = max(0.0, seg.src_end - seg.src_start)
        for cap in captions:
            s = max(cap.start, seg.src_start)
            e = min(cap.end, seg.src_end)
            if e <= s:
                continue
            os_ = out_offset + (s - seg.src_start)
            oe_ = out_offset + (e - seg.src_start)
            out.append((os_, oe_, cap.text, cap.cx, cap.cy))
        out_offset += seg_dur
    return sorted(out, key=lambda x: x[0])


def _ass_time(t: float) -> str:
    if t < 0:
        t = 0
    h = int(t // 3600)
    m = int((t % 3600) // 60)
    s = t % 60
    return f"{h:d}:{m:02d}:{s:05.2f}"


def write_ass(
    path: str | Path,
    lines: list[tuple[float, float, str, float, float]],
    width: int,
    height: int,
    style: CaptionStyle | str = "tiktok",
) -> Path:
    """Write an ASS file. Each line tuple is (start, end, text, cx, cy)
    where cx/cy are normalized [0..1] over the output frame and become an
    inline `{\\pos(x,y)}` override.

    `style` is now a CaptionStyle. Strings are accepted for backward compat
    and silently mapped to a default CaptionStyle.
    """
    if isinstance(style, str):
        style = CaptionStyle()
    style_line = build_style_line(style)
    header = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {width}
PlayResY: {height}
ScaledBorderAndShadow: yes
WrapStyle: 2

[V4+ Styles]
Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding
{style_line}

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    body = []
    for tup in lines:
        if len(tup) == 5:
            s, e, text, cx, cy = tup
        else:  # backward compat
            s, e, text = tup[:3]
            cx, cy = 0.5, 0.85
        text = (text or "").replace("\n", "\\N").replace("{", "(").replace("}", ")")
        px = int(round(cx * width))
        py = int(round(cy * height))
        # \an5 anchors text on its center, then \pos sets that center.
        # \q2 = no automatic wrap (we already pre-wrapped with \N).
        prefix = "{\\an5\\q2\\pos(" + str(px) + "," + str(py) + ")}"
        body.append(
            f"Dialogue: 0,{_ass_time(s)},{_ass_time(e)},Default,,0,0,0,,{prefix}{text}"
        )
    p = Path(path)
    p.write_text(header + "\n".join(body) + "\n", encoding="utf-8")
    return p
