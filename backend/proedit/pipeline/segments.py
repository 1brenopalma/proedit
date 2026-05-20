"""Build editable segments from VAD speech regions, and word annotation."""
from __future__ import annotations
import uuid
from ..models import Segment, Caption, Word


def segments_from_speech(
    regions: list[tuple[float, float]],
    duration: float,
    padding_ms: int = 80,
) -> list[Segment]:
    """Each speech region becomes a kept Segment, padded slightly on both sides.

    Adjacent padded regions are merged.
    """
    if not regions:
        # nothing detected — keep entire clip as one segment
        return [Segment(id=uuid.uuid4().hex[:8], src_start=0.0, src_end=duration, label="take 1")]
    pad = padding_ms / 1000.0
    expanded: list[list[float]] = []
    for s, e in regions:
        s2 = max(0.0, s - pad)
        e2 = min(duration, e + pad)
        if expanded and s2 <= expanded[-1][1]:
            expanded[-1][1] = max(expanded[-1][1], e2)
        else:
            expanded.append([s2, e2])
    out: list[Segment] = []
    for i, (s, e) in enumerate(expanded):
        out.append(Segment(
            id=uuid.uuid4().hex[:8],
            src_start=s,
            src_end=e,
            label=f"take {i+1}",
        ))
    return out


def captions_from_whisper(
    whisper_segments: list[dict],
    filler_words: list[str],
    max_chars: int = 38,
) -> list[Caption]:
    """Build short caption lines from whisper word timings.

    Lines are split when they exceed max_chars or hit a sentence boundary, which
    is closer to TikTok-style captions than full sentences.
    """
    fillers = {f.strip().lower().rstrip(".,!?") for f in filler_words}
    captions: list[Caption] = []
    pending_words: list[Word] = []
    pending_text = ""

    def flush():
        nonlocal pending_words, pending_text
        if not pending_words:
            return
        captions.append(Caption(
            start=pending_words[0].start,
            end=pending_words[-1].end,
            text=pending_text.strip(),
            words=pending_words[:],
        ))
        pending_words = []
        pending_text = ""

    for seg in whisper_segments:
        for w in seg.get("words", []):
            text = (w.get("text") or "").strip()
            if not text:
                continue
            is_filler = text.lower().rstrip(".,!?") in fillers
            word = Word(start=w["start"], end=w["end"], text=text, filler=is_filler)
            candidate = (pending_text + " " + text).strip()
            if len(candidate) > max_chars and pending_words:
                flush()
                pending_text = text
                pending_words = [word]
            else:
                pending_text = candidate
                pending_words.append(word)
            # break on sentence punctuation
            if text.endswith((".", "!", "?")):
                flush()
        # break between whisper segments
        flush()
    flush()
    return captions
