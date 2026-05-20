"""Audio extraction utilities."""
from __future__ import annotations
import subprocess
from pathlib import Path
from ..ffmpeg_path import ffmpeg_exe


def extract_wav(src: str | Path, dst: str | Path, sr: int = 16000) -> Path:
    """Extract mono PCM-16 WAV at the given sample rate (whisper/silero default)."""
    dst = Path(dst)
    dst.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        ffmpeg_exe(), "-y", "-hide_banner", "-loglevel", "error",
        "-i", str(src),
        "-vn", "-ac", "1", "-ar", str(sr), "-c:a", "pcm_s16le",
        str(dst),
    ]
    subprocess.run(cmd, check=True)
    return dst


def extract_waveform_peaks(wav_path: str | Path, num_buckets: int = 2000) -> list[float]:
    """Downsample a WAV into peak amplitude buckets in [0,1] for the timeline.

    Avoids loading the whole audio at once for huge files.
    """
    import soundfile as sf
    import numpy as np

    info = sf.info(str(wav_path))
    total = info.frames
    if total <= 0 or num_buckets <= 0:
        return []
    bucket = max(1, total // num_buckets)
    peaks: list[float] = []
    with sf.SoundFile(str(wav_path)) as f:
        while True:
            data = f.read(bucket, dtype="float32", always_2d=False)
            if len(data) == 0:
                break
            if data.ndim > 1:
                data = data.mean(axis=1)
            peaks.append(float(np.max(np.abs(data))))
            if len(peaks) >= num_buckets:
                break
    # normalize to 0..1
    if peaks:
        m = max(peaks) or 1.0
        peaks = [p / m for p in peaks]
    return peaks
