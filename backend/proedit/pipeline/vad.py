"""Speech / pause detection using silero-vad.

Returns speech regions (start, end) in seconds. The renderer keeps these and
drops everything else (= the pauses). A small padding around speech avoids
chopping consonants.
"""
from __future__ import annotations
from pathlib import Path
import numpy as np


_model = None


def _load_model():
    global _model
    if _model is None:
        # silero_vad >=5 ships a Python API
        from silero_vad import load_silero_vad
        _model = load_silero_vad(onnx=False)
    return _model


def detect_speech(
    wav_path: str | Path,
    sr: int = 16000,
    min_speech_ms: int = 250,
    min_silence_ms: int = 350,
    speech_pad_ms: int = 80,
    threshold: float = 0.5,
) -> list[tuple[float, float]]:
    """Return list of (start_s, end_s) speech regions."""
    import soundfile as sf
    import torch
    from silero_vad import get_speech_timestamps

    model = _load_model()
    audio, file_sr = sf.read(str(wav_path), dtype="float32", always_2d=False)
    if audio.ndim > 1:
        audio = audio.mean(axis=1)
    if file_sr != sr:
        # silero expects 16k or 8k; resample if needed
        import torchaudio
        t = torch.from_numpy(audio).unsqueeze(0)
        t = torchaudio.functional.resample(t, file_sr, sr)
        audio = t.squeeze(0).numpy()

    tensor = torch.from_numpy(audio)
    ts = get_speech_timestamps(
        tensor,
        model,
        sampling_rate=sr,
        threshold=threshold,
        min_speech_duration_ms=min_speech_ms,
        min_silence_duration_ms=min_silence_ms,
        speech_pad_ms=speech_pad_ms,
        return_seconds=True,
    )
    return [(float(t["start"]), float(t["end"])) for t in ts]


def merge_close_regions(
    regions: list[tuple[float, float]],
    max_gap_s: float = 0.15,
) -> list[tuple[float, float]]:
    """Merge regions separated by less than max_gap_s — avoids ultra-tiny cuts."""
    if not regions:
        return []
    merged = [list(regions[0])]
    for s, e in regions[1:]:
        if s - merged[-1][1] <= max_gap_s:
            merged[-1][1] = e
        else:
            merged.append([s, e])
    return [(a, b) for a, b in merged]
