"""Resolve a portable ffmpeg/ffprobe binary path.

Uses imageio-ffmpeg's bundled static build so users don't need a system ffmpeg.
ffprobe is not bundled by imageio-ffmpeg, so we fall back to running ffmpeg with
'-i' for probing when needed (we never call ffprobe directly).
"""
from __future__ import annotations
import imageio_ffmpeg


def ffmpeg_exe() -> str:
    return imageio_ffmpeg.get_ffmpeg_exe()
