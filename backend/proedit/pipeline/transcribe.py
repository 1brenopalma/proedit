"""faster-whisper transcription with word-level timestamps."""
from __future__ import annotations
from pathlib import Path
from threading import Lock
from .. import config


_model = None
_model_lock = Lock()


def _load_model():
    global _model
    with _model_lock:
        if _model is None:
            from faster_whisper import WhisperModel
            try:
                _model = WhisperModel(
                    config.WHISPER_MODEL,
                    device=config.WHISPER_DEVICE,
                    compute_type=config.WHISPER_COMPUTE,
                )
            except Exception:
                # CUDA libs missing? fall back to CPU int8
                _model = WhisperModel(
                    config.WHISPER_MODEL,
                    device="cpu",
                    compute_type="int8",
                )
        return _model


def transcribe(wav_path: str | Path, language: str | None = None) -> list[dict]:
    """Return Whisper segments with word-level timing.

    Each segment: {start, end, text, words: [{start, end, text}]}
    """
    model = _load_model()
    lang = language or (config.WHISPER_LANG or None)
    segments, _info = model.transcribe(
        str(wav_path),
        language=lang,
        word_timestamps=True,
        vad_filter=False,  # we run VAD separately
        beam_size=5,
    )
    out = []
    for s in segments:
        words = []
        if s.words:
            for w in s.words:
                if w.start is None or w.end is None:
                    continue
                words.append({
                    "start": float(w.start),
                    "end": float(w.end),
                    "text": w.word,
                })
        out.append({
            "start": float(s.start),
            "end": float(s.end),
            "text": s.text.strip(),
            "words": words,
        })
    return out
