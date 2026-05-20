"""Project data model.

A Project is the editable state of a video session. It's persisted as JSON so
the frontend can fetch/patch it freely. Time values are seconds (float).
"""
from __future__ import annotations
from typing import Literal, Optional
from pydantic import BaseModel, Field

ZoomMode = Literal["off", "alt_pop", "push_in", "pull_out"]
CaptionMode = Literal["lines", "words"]


class Word(BaseModel):
    start: float
    end: float
    text: str
    # filler/disfluency flag — frontend can show these in red & batch-delete
    filler: bool = False


class Caption(BaseModel):
    """A subtitle line. Lines are derived from words but editable.

    Position is normalized [0..1] over the OUTPUT frame. Default cx=0.5,
    cy=0.85 puts the caption near the bottom-center. Users can drag in the
    preview to override.
    """
    start: float
    end: float
    text: str
    words: list[Word] = Field(default_factory=list)
    cx: float = 0.5
    cy: float = 0.85


class Segment(BaseModel):
    """A kept (non-pause) chunk of source media.

    The output is the ordered concatenation of all enabled segments. Each
    segment maps a source [src_start, src_end] window onto an output range.

    `zoom_cx, zoom_cy` are an OPTIONAL per-segment override of the zoom
    center. When set, the renderer uses these instead of the auto-detected
    face position. Set by dragging the video in the preview.
    """
    id: str
    src_start: float
    src_end: float
    enabled: bool = True
    label: str = ""
    zoom_cx: Optional[float] = None
    zoom_cy: Optional[float] = None


class ZoomKeyframe(BaseModel):
    """Zoom state expressed in source time.

    scale=1.0 means no zoom (full frame). cx/cy are the center of the zoom in
    normalized [0..1] coordinates over the source frame. Each pair of adjacent
    keyframes is interpolated with smoothstep at render time.
    """
    t: float
    scale: float = 1.0
    cx: float = 0.5
    cy: float = 0.5


class CaptionStyle(BaseModel):
    """Global caption look. ALL captions share this style — drag in preview
    only changes a caption's individual cx/cy override.

    Sizes are interpreted relative to the OUTPUT frame:
      font_size  — ASS Fontsize, scaled with PlayResY=output_h. Visible cap
                   height ≈ font_size × 0.7 pixels in the output video.
    Colors are #RRGGBB. Alpha is a separate float [0..1] where applicable.
    """
    font_family: str = "Arial Black"
    font_size: int = 86         # ~4.5% of 1920px tall video
    bold: bool = True
    italic: bool = False

    color: str = "#FFFFFF"      # text fill

    outline_color: str = "#000000"
    outline_width: float = 3.0  # 0 disables the stroke

    shadow_color: str = "#000000"
    shadow_offset: float = 2.0  # 0 disables the drop-shadow

    bg_color: str = "#000000"
    bg_alpha: float = 0.85      # 0 = transparent (no box), >0 = box at this alpha

    letter_spacing: float = 0.0  # ASS Spacing in pt
    cx: float = 0.5             # default position; per-caption override possible
    cy: float = 0.85


class Overlay(BaseModel):
    """Image overlay positioned in the OUTPUT frame.

    src_path is the absolute path to the uploaded image. cx/cy/w/h are
    normalized [0..1] relative to output dimensions. Time range is in source
    time (mapped through the segment cuts at render time, like captions).
    """
    id: str
    type: Literal["image"] = "image"
    src_path: str
    src_start: float = 0.0
    src_end: float = 0.0  # 0 means "until end of project"
    cx: float = 0.5
    cy: float = 0.5
    w: float = 0.25
    h: float = 0.25
    opacity: float = 1.0


class ExportOptions(BaseModel):
    aspect: Literal["16:9", "9:16", "1:1", "source"] = "source"
    resolution: int = 1080  # short side
    fps: int = 30
    burn_subs: bool = True
    sub_style: str = "tiktok"  # 'tiktok' | 'classic' | 'minimal'
    crf: int = 20
    preset: str = "medium"


class Project(BaseModel):
    id: str
    name: str
    source_path: str
    duration: float = 0.0
    width: int = 0
    height: int = 0
    fps: float = 30.0
    has_audio: bool = True
    status: Literal["new", "analyzing", "ready", "rendering", "error"] = "new"
    progress: float = 0.0
    progress_label: str = ""
    error: Optional[str] = None

    # analysis result
    segments: list[Segment] = Field(default_factory=list)
    captions: list[Caption] = Field(default_factory=list)
    zoom_keyframes: list[ZoomKeyframe] = Field(default_factory=list)
    zoom_mode: ZoomMode = "push_in"
    zoom_amount: float = 0.20  # peak zoom delta (e.g. 0.20 = up to 1.20x)
    face_track: list[dict] = Field(default_factory=list)  # raw [t,cx,cy,w,h]
    overlays: list[Overlay] = Field(default_factory=list)
    caption_mode: CaptionMode = "words"  # "words" = TikTok-style one-at-a-time
    caption_max_chars: int = 22  # used in "lines" mode for wrap
    caption_style: CaptionStyle = Field(default_factory=CaptionStyle)

    # user-editable analysis settings
    pause_threshold_ms: int = 200  # min silence duration (ms) to count as a pause
    padding_ms: int = 80           # padding around each kept speech region
    silence_db: float = -32.0      # any window with RMS <= this dB (vs peak) is "silent"
    min_speech_ms: int = 250       # drop speech bursts shorter than this
    filler_words: list[str] = Field(
        default_factory=lambda: ["é", "tipo", "hum", "uh", "ah", "então", "né"]
    )

    export: ExportOptions = Field(default_factory=ExportOptions)
    last_export_path: Optional[str] = None
