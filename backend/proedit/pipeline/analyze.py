"""Top-level analysis: from a freshly-uploaded video to a fully populated Project."""
from __future__ import annotations
import json
from pathlib import Path
from typing import Callable, Optional

from .. import projects as project_store
from ..config import CACHE_DIR
from ..models import Project, ZoomKeyframe
from .audio import extract_wav, extract_waveform_peaks
from .vad import detect_speech
from .silence import detect_speech_rms
from .transcribe import transcribe
from .faces import sample_face_track, smooth_track, zooms_for_segments, zooms_for_segments_mode
from .zoom import generate_zoom_keyframes
from .segments import segments_from_speech, captions_from_whisper
from .probe import probe


ProgressCB = Callable[[str, float], None]


def _step(cb: Optional[ProgressCB], label: str, frac: float):
    if cb:
        cb(label, frac)


def analyze_project(project: Project, on_progress: Optional[ProgressCB] = None) -> Project:
    """Run the full analysis pipeline on the project.source_path and persist results."""
    src = Path(project.source_path)
    cache_dir = CACHE_DIR / project.id
    cache_dir.mkdir(parents=True, exist_ok=True)

    project.status = "analyzing"
    project.progress = 0.0
    project.progress_label = "Lendo metadados"
    project_store.save(project)
    _step(on_progress, project.progress_label, 0.02)

    info = probe(str(src))
    project.duration = info["duration"]
    project.width = info["width"] or 1920
    project.height = info["height"] or 1080
    project.fps = info["fps"] or 30.0
    project.has_audio = info["has_audio"]
    project_store.save(project)

    if not project.has_audio:
        project.error = "Vídeo sem trilha de áudio — não é possível detectar pausas"
        project.status = "error"
        project_store.save(project)
        return project

    _step(on_progress, "Extraindo áudio", 0.05)
    wav = cache_dir / "audio.wav"
    extract_wav(src, wav)

    _step(on_progress, "Gerando waveform", 0.10)
    peaks = extract_waveform_peaks(wav, num_buckets=2400)
    (cache_dir / "waveform.json").write_text(json.dumps(peaks))

    _step(on_progress, "Detectando pausas (RMS)", 0.18)
    regions = detect_speech_rms(
        wav,
        silence_db=project.silence_db,
        min_silence_ms=project.pause_threshold_ms,
        min_speech_ms=project.min_speech_ms,
        speech_pad_ms=project.padding_ms,
    )
    project.segments = segments_from_speech(regions, project.duration, project.padding_ms)
    project_store.save(project)
    _step(on_progress, f"{len(project.segments)} takes detectados", 0.30)

    _step(on_progress, "Transcrevendo (Whisper)", 0.35)
    whisper_segs = transcribe(wav)
    project.captions = captions_from_whisper(whisper_segs, project.filler_words)
    project_store.save(project)
    _step(on_progress, "Legendas geradas", 0.70)

    _step(on_progress, "Detectando rosto para zooms", 0.75)
    track = sample_face_track(src, project.duration)
    track = smooth_track(track)
    project.face_track = track
    project.zoom_keyframes = [ZoomKeyframe(**k) for k in generate_zoom_keyframes(project)]
    project_store.save(project)
    _step(on_progress, "Zoom keyframes criados", 0.95)

    project.status = "ready"
    project.progress = 1.0
    project.progress_label = "Pronto"
    project_store.save(project)
    _step(on_progress, "Pronto", 1.0)
    return project
