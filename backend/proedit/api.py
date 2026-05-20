"""FastAPI surface for ProEdit."""
from __future__ import annotations
import asyncio
import json
import shutil
import uuid
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, UploadFile, File, HTTPException, WebSocket, WebSocketDisconnect, Body
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .config import UPLOADS_DIR, EXPORTS_DIR, CACHE_DIR
from .models import Project, ExportOptions, Overlay
from . import projects as project_store
from . import jobs


app = FastAPI(title="ProEdit", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
async def _startup():
    jobs.set_loop(asyncio.get_running_loop())


@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/projects")
def list_projects():
    return [p.model_dump() for p in project_store.list_all()]


@app.post("/api/projects")
async def create_project(file: UploadFile = File(...)):
    pid = project_store.new_id()
    suffix = Path(file.filename or "video.mp4").suffix.lower() or ".mp4"
    dest = UPLOADS_DIR / f"{pid}{suffix}"
    with open(dest, "wb") as out:
        while chunk := await file.read(1024 * 1024):
            out.write(chunk)
    project = Project(
        id=pid,
        name=Path(file.filename or "Sem nome").stem,
        source_path=str(dest),
    )
    project_store.save(project)
    return project.model_dump()


@app.get("/api/projects/{pid}")
def get_project(pid: str):
    p = project_store.load(pid)
    if not p:
        raise HTTPException(404)
    return p.model_dump()


@app.delete("/api/projects/{pid}")
def delete_project(pid: str):
    p = project_store.load(pid)
    if not p:
        raise HTTPException(404)
    try:
        Path(p.source_path).unlink(missing_ok=True)
    except Exception:
        pass
    shutil.rmtree(CACHE_DIR / pid, ignore_errors=True)
    project_store.delete(pid)
    return {"ok": True}


class PatchProjectBody(BaseModel):
    name: Optional[str] = None
    pause_threshold_ms: Optional[int] = None
    padding_ms: Optional[int] = None
    silence_db: Optional[float] = None
    min_speech_ms: Optional[int] = None
    filler_words: Optional[list[str]] = None
    segments: Optional[list[dict]] = None
    captions: Optional[list[dict]] = None
    zoom_keyframes: Optional[list[dict]] = None
    zoom_mode: Optional[str] = None
    zoom_amount: Optional[float] = None
    overlays: Optional[list[dict]] = None
    caption_mode: Optional[str] = None
    caption_max_chars: Optional[int] = None
    caption_style: Optional[dict] = None
    export: Optional[dict] = None


@app.patch("/api/projects/{pid}")
def patch_project(pid: str, body: PatchProjectBody):
    p = project_store.load(pid)
    if not p:
        raise HTTPException(404)
    data = p.model_dump()
    body_dict = body.model_dump(exclude_unset=True)
    for k, v in body_dict.items():
        data[k] = v
    p2 = Project.model_validate(data)

    # Whenever a field that affects zoom changes, regenerate the cached
    # keyframes so the timeline visualization matches what the renderer will
    # actually produce. The renderer doesn't read these — it derives zoom on
    # the fly — but the UI uses them to draw markers.
    zoom_triggers = {"segments", "zoom_mode", "zoom_amount"}
    if zoom_triggers & set(body_dict.keys()):
        from .pipeline.zoom import generate_zoom_keyframes
        from .models import ZoomKeyframe
        p2.zoom_keyframes = [ZoomKeyframe(**k) for k in generate_zoom_keyframes(p2)]

    project_store.save(p2)
    return p2.model_dump()


@app.post("/api/projects/{pid}/analyze")
def analyze(pid: str):
    p = project_store.load(pid)
    if not p:
        raise HTTPException(404)
    if p.status == "analyzing":
        return p.model_dump()

    from .pipeline.analyze import analyze_project

    def _run():
        def cb(label: str, frac: float):
            current = project_store.load(pid)
            if current:
                current.progress = frac
                current.progress_label = label
                project_store.save(current)
            jobs.emit(pid, {"type": "progress", "label": label, "fraction": frac})
        try:
            current = project_store.load(pid) or p
            analyze_project(current, cb)
            jobs.emit(pid, {"type": "done"})
        except Exception as e:
            current = project_store.load(pid) or p
            current.status = "error"
            current.error = str(e)
            project_store.save(current)
            jobs.emit(pid, {"type": "error", "message": str(e)})

    p.status = "analyzing"
    p.progress = 0.0
    p.progress_label = "Iniciando"
    p.error = None
    project_store.save(p)
    jobs.submit(_run)
    return p.model_dump()


@app.post("/api/projects/{pid}/render")
def render(pid: str):
    p = project_store.load(pid)
    if not p:
        raise HTTPException(404)
    if p.status == "rendering":
        return p.model_dump()
    if not p.segments:
        raise HTTPException(400, "Projeto não foi analisado ainda")

    from .pipeline.render import render_project, RenderProgress

    def _run():
        def cb(rp: RenderProgress):
            current = project_store.load(pid)
            if current:
                current.progress = rp.fraction
                current.progress_label = rp.label
                project_store.save(current)
            jobs.emit(pid, {"type": "progress", "label": rp.label, "fraction": rp.fraction})
        try:
            current = project_store.load(pid) or p
            out_path = render_project(current, cb)
            current = project_store.load(pid) or current
            current.status = "ready"
            current.last_export_path = str(out_path)
            current.progress_label = "Export concluído"
            current.progress = 1.0
            project_store.save(current)
            jobs.emit(pid, {"type": "done", "export": str(out_path)})
        except Exception as e:
            current = project_store.load(pid) or p
            current.status = "error"
            current.error = str(e)
            project_store.save(current)
            jobs.emit(pid, {"type": "error", "message": str(e)})

    p.status = "rendering"
    p.progress = 0.0
    p.progress_label = "Iniciando export"
    p.error = None
    project_store.save(p)
    jobs.submit(_run)
    return p.model_dump()


@app.get("/api/projects/{pid}/waveform")
def waveform(pid: str):
    f = CACHE_DIR / pid / "waveform.json"
    if not f.exists():
        return {"peaks": []}
    return {"peaks": json.loads(f.read_text())}


@app.get("/api/projects/{pid}/source")
def source_video(pid: str):
    p = project_store.load(pid)
    if not p:
        raise HTTPException(404)
    return FileResponse(p.source_path)


@app.get("/api/projects/{pid}/export")
def download_export(pid: str):
    p = project_store.load(pid)
    if not p or not p.last_export_path:
        raise HTTPException(404)
    fp = Path(p.last_export_path)
    if not fp.exists():
        raise HTTPException(404)
    return FileResponse(fp, filename=f"{p.name}_proedit.mp4", media_type="video/mp4")


# Heuristic actions used by the frontend buttons
@app.post("/api/projects/{pid}/actions/remove_fillers")
def remove_fillers(pid: str):
    """Disable segments that consist mostly of filler words."""
    p = project_store.load(pid)
    if not p:
        raise HTTPException(404)
    fillers = {f.strip().lower().rstrip(".,!?") for f in p.filler_words}

    # Build segment -> caption words map
    for seg in p.segments:
        words = []
        for cap in p.captions:
            for w in cap.words:
                if w.start >= seg.src_start and w.end <= seg.src_end:
                    words.append(w)
        if not words:
            continue
        non_filler = [w for w in words if w.text.lower().rstrip(".,!?") not in fillers]
        # if more than 70% of words are fillers OR no non-filler word and seg < 1.2s, drop
        if not non_filler and (seg.src_end - seg.src_start) < 1.2:
            seg.enabled = False
        elif words and len(non_filler) / len(words) < 0.30:
            seg.enabled = False
    project_store.save(p)
    return p.model_dump()


@app.post("/api/projects/{pid}/actions/auto_zoom")
def regen_zoom(pid: str, body: dict = Body(default={})):
    """Set zoom_mode/zoom_amount and refresh the keyframe visualization.

    The renderer derives zoom from these settings on the fly, so this endpoint
    is just a convenience that clears any per-segment manual override and
    repopulates the timeline-visualization keyframes.
    """
    from .pipeline.zoom import generate_zoom_keyframes
    from .models import ZoomKeyframe

    p = project_store.load(pid)
    if not p:
        raise HTTPException(404)
    p.zoom_mode = body.get("mode", p.zoom_mode)
    p.zoom_amount = float(body.get("amount", p.zoom_amount))
    if bool(body.get("clear_overrides", False)):
        for s in p.segments:
            s.zoom_cx = None
            s.zoom_cy = None
    p.zoom_keyframes = [ZoomKeyframe(**k) for k in generate_zoom_keyframes(p)]
    project_store.save(p)
    return p.model_dump()


@app.post("/api/projects/{pid}/overlays")
async def add_overlay(pid: str, file: UploadFile = File(...)):
    """Upload an image and add it as an overlay starting at t=0 with default size."""
    p = project_store.load(pid)
    if not p:
        raise HTTPException(404)
    suffix = Path(file.filename or "image.png").suffix.lower() or ".png"
    if suffix not in {".png", ".jpg", ".jpeg", ".webp", ".gif"}:
        raise HTTPException(400, "Formato não suportado")
    ov_dir = UPLOADS_DIR / pid / "overlays"
    ov_dir.mkdir(parents=True, exist_ok=True)
    ov_id = uuid.uuid4().hex[:8]
    dst = ov_dir / f"{ov_id}{suffix}"
    with open(dst, "wb") as out:
        while chunk := await file.read(1024 * 1024):
            out.write(chunk)
    ov = Overlay(
        id=ov_id, type="image", src_path=str(dst),
        src_start=0.0, src_end=0.0,
        cx=0.5, cy=0.5, w=0.25, h=0.25,
    )
    p.overlays.append(ov)
    project_store.save(p)
    return p.model_dump()


@app.get("/api/projects/{pid}/overlays/{oid}/file")
def overlay_file(pid: str, oid: str):
    p = project_store.load(pid)
    if not p:
        raise HTTPException(404)
    for ov in p.overlays:
        if ov.id == oid:
            return FileResponse(ov.src_path)
    raise HTTPException(404)


@app.delete("/api/projects/{pid}/overlays/{oid}")
def delete_overlay(pid: str, oid: str):
    p = project_store.load(pid)
    if not p:
        raise HTTPException(404)
    p.overlays = [o for o in p.overlays if o.id != oid]
    project_store.save(p)
    return p.model_dump()


@app.websocket("/ws/projects/{pid}")
async def ws_project(ws: WebSocket, pid: str):
    await ws.accept()
    q = jobs.subscribe(pid)
    try:
        # send current state immediately
        p = project_store.load(pid)
        if p:
            await ws.send_json({"type": "state", "project": p.model_dump()})
        while True:
            event = await q.get()
            await ws.send_json(event)
    except WebSocketDisconnect:
        pass
    finally:
        jobs.unsubscribe(pid, q)


# Serve frontend build if present
_FRONTEND_DIST = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"
if _FRONTEND_DIST.exists():
    app.mount("/", StaticFiles(directory=str(_FRONTEND_DIST), html=True), name="frontend")
