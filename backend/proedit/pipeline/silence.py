"""RMS-based silence detection.

Why this exists in addition to silero-vad: silero is great at "is this speech?"
for big regions, but it's tuned to keep speech together — it merges micro-pauses
(breaths, lip-smacks, transitions between words). Influencer content typically
has many of these, and the user wants them cut.

This module detects silence purely from audio volume (RMS in dB), so the user's
intuition from looking at the waveform maps 1:1 to what gets cut.

The pipeline:
1. Compute RMS in short windows (default 20ms)
2. Convert to dB (relative to peak so the threshold is content-agnostic)
3. Find runs where dB <= silence_db for at least min_silence_ms → those are pauses
4. Speech = everything else, with min_speech_ms enforced (drop tiny blips)
5. Optionally constrain by silero VAD (don't cut over non-speech audio like music)
"""
from __future__ import annotations
from pathlib import Path
import numpy as np


def compute_rms_db(
    wav_path: str | Path,
    window_ms: int = 20,
) -> tuple[np.ndarray, int]:
    """Return (db_per_window, window_samples) where db is normalized to peak=0dB."""
    import soundfile as sf

    audio, sr = sf.read(str(wav_path), dtype="float32", always_2d=False)
    if audio.ndim > 1:
        audio = audio.mean(axis=1)
    win = max(1, int(sr * window_ms / 1000))
    n = len(audio) // win
    if n == 0:
        return np.array([]), win
    trimmed = audio[: n * win].reshape(n, win)
    rms = np.sqrt(np.mean(trimmed * trimmed, axis=1) + 1e-12)
    peak = float(np.max(np.abs(audio))) or 1e-9
    db = 20.0 * np.log10(rms / peak + 1e-9)
    # store sample-rate via window samples — caller can derive seconds per window
    return db, win


def detect_speech_rms(
    wav_path: str | Path,
    silence_db: float = -32.0,
    min_silence_ms: int = 200,
    min_speech_ms: int = 250,
    speech_pad_ms: int = 80,
    window_ms: int = 20,
) -> list[tuple[float, float]]:
    """Detect speech regions by inverting silence runs.

    Args:
        silence_db: a window is "silent" if its RMS is <= this many dB below peak.
        min_silence_ms: silence runs shorter than this are NOT counted as pauses
            (they stay merged into the surrounding speech). This is the main
            "aggressivity" knob — lower = cuts more pauses.
        min_speech_ms: drop speech bursts shorter than this (avoids tiny clicks
            being treated as a take).
        speech_pad_ms: pad each speech region by this on both sides.
    """
    import soundfile as sf

    info = sf.info(str(wav_path))
    sr = info.samplerate
    db, win = compute_rms_db(wav_path, window_ms)
    if db.size == 0:
        return []
    sec_per_win = win / sr

    # Boolean: True = silent window
    silent = db <= silence_db
    # Find runs of silence
    # We want speech = NOT silent for at least min_speech_ms,
    # with silence of at least min_silence_ms separating speech regions.
    min_sil_w = max(1, int(min_silence_ms / (sec_per_win * 1000)))
    min_sp_w = max(1, int(min_speech_ms / (sec_per_win * 1000)))

    # Step 1: dilate silent regions — only count runs of silent of length >= min_sil_w
    n = silent.size
    speech_mask = np.zeros(n, dtype=bool)
    i = 0
    while i < n:
        if silent[i]:
            # measure run of silence
            j = i
            while j < n and silent[j]:
                j += 1
            run_len = j - i
            if run_len >= min_sil_w:
                # genuine pause — keep speech_mask False here
                pass
            else:
                # too short to count as a pause; treat as speech
                speech_mask[i:j] = True
            i = j
        else:
            speech_mask[i] = True
            i += 1

    # Step 2: drop short speech bursts (<min_sp_w consecutive speech windows)
    out: list[tuple[float, float]] = []
    i = 0
    while i < n:
        if speech_mask[i]:
            j = i
            while j < n and speech_mask[j]:
                j += 1
            if (j - i) >= min_sp_w:
                start_s = i * sec_per_win
                end_s = j * sec_per_win
                out.append((start_s, end_s))
            i = j
        else:
            i += 1

    # Step 3: pad and merge overlaps
    pad = speech_pad_ms / 1000.0
    if not out:
        return []
    padded: list[list[float]] = []
    for s, e in out:
        s2 = max(0.0, s - pad)
        e2 = e + pad
        if padded and s2 <= padded[-1][1]:
            padded[-1][1] = max(padded[-1][1], e2)
        else:
            padded.append([s2, e2])
    return [(a, b) for a, b in padded]
