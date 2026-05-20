import { RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import type { Caption, Overlay, Project, Segment } from "../types";
import { activeSegment, segmentZoomCenter, zoomAtSourceTime } from "../lib/zoom";

interface Props {
  project: Project;
  videoRef: RefObject<HTMLVideoElement>;
  onTimeUpdate: (t: number) => void;
  onPatchCaption: (i: number, patch: Partial<Caption>) => void;
  onPatchOverlay: (id: string, patch: Partial<Overlay>) => void;
  onPatchSegment: (id: string, patch: Partial<Segment>) => void;
  onAddOverlayFile: (file: File) => void;
  onDeleteOverlay: (id: string) => void;
}

type DragState =
  | { kind: "cap"; i: number }
  | { kind: "ov-move"; id: string }
  | { kind: "ov-resize"; id: string; corner: "nw" | "ne" | "sw" | "se"; startW: number; startH: number; startCx: number; startCy: number; startX: number; startY: number; stageW: number; stageH: number }
  | { kind: "pan"; segId: string; startCx: number; startCy: number; startX: number; startY: number; scale: number; stageW: number; stageH: number };

/**
 * Pro-style interactive preview.
 *
 *   • The frame matches the source aspect.
 *   • The video is transformed by zoom (scale + translate to (cx, cy))
 *     computed from the SAME math as the export (lib/zoom.ts mirrors
 *     pipeline/zoom.py). What you see is what you get.
 *   • Drag the empty video area to pan the current take's framing — updates
 *     that segment's zoom_cx/zoom_cy override.
 *   • Drag overlays to move; drag any of the 4 corners to resize. Selected
 *     overlay shows a bounding box.
 *   • Drag a caption to position it. Per-caption cx/cy persists.
 *   • Drop image files anywhere on the preview to add them as overlays.
 */
export function Preview({
  project, videoRef, onTimeUpdate,
  onPatchCaption, onPatchOverlay, onPatchSegment,
  onAddOverlayFile, onDeleteOverlay,
}: Props) {
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [skipPauses, setSkipPauses] = useState(true);
  const [previewMode, setPreviewMode] = useState<"edited" | "original">("edited");
  const [showCaption, setShowCaption] = useState(true);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [selectedOverlay, setSelectedOverlay] = useState<string | null>(null);
  const [panning, setPanning] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  const dragRef = useRef<DragState | null>(null);

  // rAF tick — drives time updates and skip-pauses
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    let alive = true;
    const tick = () => {
      if (!alive) return;
      const cur = v.currentTime;
      setT(cur);
      onTimeUpdate(cur);
      if (previewMode === "edited" && skipPauses && !v.paused) {
        const inEnabled = project.segments.some(
          s => s.enabled && cur >= s.src_start - 0.005 && cur < s.src_end - 0.005
        );
        if (!inEnabled) {
          const next = project.segments
            .filter(s => s.enabled && s.src_start > cur - 0.005)
            .sort((a, b) => a.src_start - b.src_start)[0];
          if (next) v.currentTime = next.src_start + 0.001;
          else v.pause();
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      alive = false;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [project.segments, skipPauses, previewMode, onTimeUpdate, videoRef]);

  // Sync video element to UI state
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = volume;
    v.muted = muted;
    v.playbackRate = speed;
  }, [volume, muted, speed, videoRef]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onP = () => setPlaying(true);
    const onPa = () => setPlaying(false);
    v.addEventListener("play", onP);
    v.addEventListener("pause", onPa);
    return () => { v.removeEventListener("play", onP); v.removeEventListener("pause", onPa); };
  }, [videoRef]);

  // Compute zoom + active caption + overlay placements
  const zoom = useMemo(() => zoomAtSourceTime(project, t), [project, t]);
  const captionAt = useMemo(() => {
    // 60ms grace at boundaries — prevents flicker when t lands exactly on
    // caption.end or in tiny whisper-segment gaps between adjacent captions.
    const SLACK = 0.06;
    const idx = project.captions.findIndex(c => t >= c.start - SLACK && t <= c.end + SLACK);
    return idx >= 0 ? { idx, cap: project.captions[idx] } : null;
  }, [project.captions, t]);
  const activeWord = useMemo(() => {
    if (project.caption_mode !== "words" || !captionAt) return null;
    const words = captionAt.cap.words;
    if (!words.length) return null;
    // Exact match first
    const cur = words.find(w => t >= w.start && t <= w.end);
    if (cur) return cur;
    // During an inter-word gap: keep showing the most recently ended word so
    // the caption doesn't blank out during sub-200ms pauses between words.
    let last: typeof words[0] | null = null;
    for (const w of words) {
      if (w.end <= t) last = w;
    }
    return last;
  }, [project.caption_mode, captionAt, t]);
  const visibleOverlays = useMemo(() => project.overlays.filter(o => {
    const end = o.src_end > 0 ? o.src_end : project.duration;
    return t >= o.src_start && t <= end;
  }), [project.overlays, project.duration, t]);

  const transform = previewMode === "edited"
    ? `scale(${zoom.scale}) translate(${(0.5 - zoom.cx) * 100}%, ${(0.5 - zoom.cy) * 100}%)`
    : "none";

  // ---------- controls ----------
  const togglePlay = () => {
    const v = videoRef.current; if (!v) return;
    if (v.paused) v.play(); else v.pause();
  };
  const seek = (target: number) => {
    const v = videoRef.current; if (!v) return;
    v.currentTime = Math.max(0, Math.min(project.duration, target));
  };
  const stepTake = (dir: 1 | -1) => {
    const en = project.segments.filter(s => s.enabled).sort((a, b) => a.src_start - b.src_start);
    if (!en.length) return;
    if (dir > 0) {
      const next = en.find(s => s.src_start > t + 0.05);
      seek(next ? next.src_start + 0.001 : en[en.length - 1].src_start);
    } else {
      const prev = [...en].reverse().find(s => s.src_start < t - 0.05);
      seek(prev ? prev.src_start + 0.001 : en[0].src_start);
    }
  };
  const fullScreen = () => {
    const el = stageRef.current; if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen();
    else el.requestFullscreen?.();
  };

  const sourceDur = project.duration;
  const editedDur = project.segments.filter(s => s.enabled).reduce((a, s) => a + (s.src_end - s.src_start), 0);

  // ---------- pointer handlers ----------
  const onStagePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    const onCaption = target.closest(".overlay-caption");
    const onOverlay = target.closest(".overlay-image");
    const onResize = target.closest(".ov-handle");
    if (onCaption || onOverlay || onResize) return;
    // Empty area on the video → start panning the active segment's zoom center.
    const stage = stageRef.current; if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const seg = activeSegment(project, t);
    if (!seg) return;
    const center = segmentZoomCenter(seg, project.face_track);
    dragRef.current = {
      kind: "pan",
      segId: seg.id,
      startCx: center.cx,
      startCy: center.cy,
      startX: e.clientX, startY: e.clientY,
      scale: zoom.scale,
      stageW: rect.width, stageH: rect.height,
    };
    setSelectedOverlay(null);
    setPanning(true);
    (target as Element).setPointerCapture?.(e.pointerId);
  };

  const onStagePointerMove = useCallback((e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || !stageRef.current) return;
    const r = stageRef.current.getBoundingClientRect();
    if (drag.kind === "cap") {
      const cx = clamp01((e.clientX - r.left) / r.width);
      const cy = clamp01((e.clientY - r.top) / r.height);
      onPatchCaption(drag.i, { cx, cy });
    } else if (drag.kind === "ov-move") {
      const cx = clamp01((e.clientX - r.left) / r.width);
      const cy = clamp01((e.clientY - r.top) / r.height);
      onPatchOverlay(drag.id, { cx, cy });
    } else if (drag.kind === "ov-resize") {
      const dx = (e.clientX - drag.startX) / drag.stageW;
      const dy = (e.clientY - drag.startY) / drag.stageH;
      // anchor: opposite corner stays put
      const horizSign = drag.corner === "nw" || drag.corner === "sw" ? -1 : 1;
      const vertSign = drag.corner === "nw" || drag.corner === "ne" ? -1 : 1;
      const newW = Math.max(0.04, Math.min(2, drag.startW + horizSign * dx));
      const newH = Math.max(0.04, Math.min(2, drag.startH + vertSign * dy));
      const newCx = drag.startCx + horizSign * (newW - drag.startW) / 2;
      const newCy = drag.startCy + vertSign * (newH - drag.startH) / 2;
      onPatchOverlay(drag.id, { w: newW, h: newH, cx: newCx, cy: newCy });
    } else if (drag.kind === "pan") {
      // Pixel deltas → source cx/cy deltas. Larger zoom = smaller move per pixel.
      const dx = (e.clientX - drag.startX);
      const dy = (e.clientY - drag.startY);
      const newCx = clamp01(drag.startCx - dx / (drag.scale * drag.stageW));
      const newCy = clamp01(drag.startCy - dy / (drag.scale * drag.stageH));
      onPatchSegment(drag.segId, { zoom_cx: newCx, zoom_cy: newCy });
    }
  }, [onPatchCaption, onPatchOverlay, onPatchSegment]);

  const endDrag = () => {
    dragRef.current = null;
    setPanning(false);
  };

  // file drop for overlay
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault(); setDragOver(false);
    const f = Array.from(e.dataTransfer.files).find(f => f.type.startsWith("image/"));
    if (f) onAddOverlayFile(f);
  };
  const onDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer.types.includes("Files")) setDragOver(true);
  };

  // Show a small reset button when active segment has manual override
  const currentSeg = activeSegment(project, t);
  const hasOverride = currentSeg && currentSeg.zoom_cx != null && currentSeg.zoom_cy != null;

  return (
    <div className="preview">
      <div className="preview-wrap">
        <div
          ref={stageRef}
          className={`preview-stage ${dragOver ? "drag-over" : ""} ${panning ? "panning" : ""}`}
          style={{ aspectRatio: `${project.width || 16} / ${project.height || 9}` }}
          onPointerDown={onStagePointerDown}
          onPointerMove={onStagePointerMove}
          onPointerUp={endDrag}
          onPointerLeave={endDrag}
          onClick={() => setSelectedOverlay(null)}
          onDoubleClick={togglePlay}
          onDrop={onDrop}
          onDragOver={onDragOver}
          onDragLeave={() => setDragOver(false)}
        >
          <video
            ref={videoRef}
            src={api.sourceUrl(project.id)}
            className="preview-video"
            style={{ transform, transformOrigin: "center" }}
            playsInline
          />

          {/* Center crosshair while panning */}
          {panning && previewMode === "edited" && (
            <div className="zoom-center" style={{
              left: `${zoom.cx * 100}%`, top: `${zoom.cy * 100}%`,
              transform: "translate(-50%, -50%) scale(1)",
            }}>
              <div className="cross h" /><div className="cross v" />
            </div>
          )}

          {/* Caption overlay (draggable) */}
          {showCaption && captionAt && previewMode === "edited" && (
            <div
              className={`overlay-caption mode-${project.caption_mode}`}
              style={captionStyleCSS(project, captionAt.cap.cx, captionAt.cap.cy)}
              onPointerDown={e => {
                e.preventDefault(); e.stopPropagation();
                dragRef.current = { kind: "cap", i: captionAt.idx };
                (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
              }}
            >
              {project.caption_mode === "words" ? (activeWord?.text || " ") : captionAt.cap.text}
            </div>
          )}

          {/* Image overlays */}
          {previewMode === "edited" && visibleOverlays.map(ov => (
            <div
              key={ov.id}
              className={`overlay-image ${selectedOverlay === ov.id ? "selected" : ""}`}
              style={{
                left: `${ov.cx * 100}%`,
                top: `${ov.cy * 100}%`,
                width: `${ov.w * 100}%`,
                height: `${ov.h * 100}%`,
                transform: "translate(-50%, -50%)",
                opacity: ov.opacity,
              }}
              onPointerDown={e => {
                e.stopPropagation();
                setSelectedOverlay(ov.id);
                dragRef.current = { kind: "ov-move", id: ov.id };
                (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
              }}
              onClick={e => { e.stopPropagation(); setSelectedOverlay(ov.id); }}
            >
              <img src={api.overlayUrl(project.id, ov.id)} alt="" draggable={false} />
              {selectedOverlay === ov.id && (
                <>
                  <button className="ov-delete" onClick={e => { e.stopPropagation(); onDeleteOverlay(ov.id); }} title="Remover">×</button>
                  {(["nw", "ne", "sw", "se"] as const).map(corner => (
                    <div
                      key={corner}
                      className={`ov-handle ${corner}`}
                      onPointerDown={e => {
                        e.stopPropagation(); e.preventDefault();
                        const r = stageRef.current!.getBoundingClientRect();
                        dragRef.current = {
                          kind: "ov-resize", id: ov.id, corner,
                          startW: ov.w, startH: ov.h,
                          startCx: ov.cx, startCy: ov.cy,
                          startX: e.clientX, startY: e.clientY,
                          stageW: r.width, stageH: r.height,
                        };
                        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
                      }}
                    />
                  ))}
                </>
              )}
            </div>
          ))}

          {dragOver && <div className="drop-hint">solte a imagem para adicionar como overlay</div>}

          {hasOverride && (
            <button
              className="frame-reset"
              onClick={e => { e.stopPropagation(); onPatchSegment(currentSeg!.id, { zoom_cx: null, zoom_cy: null }); }}
              title="Resetar enquadramento (volta a seguir o rosto)"
            >↺ enquadramento</button>
          )}
        </div>
      </div>

      {/* Custom controls */}
      <div className="preview-controls-row">
        <div className="seg-mode">
          <button className={previewMode === "edited" ? "active" : ""} onClick={() => setPreviewMode("edited")}>Editado</button>
          <button className={previewMode === "original" ? "active" : ""} onClick={() => setPreviewMode("original")}>Original</button>
        </div>
        <div className="player-buttons">
          <button className="ghost icon" onClick={() => stepTake(-1)} title="Take anterior (Shift+←)">⏮</button>
          <button className="ghost icon" onClick={() => seek(t - 5)} title="-5s">−5s</button>
          <button className="primary icon big" onClick={togglePlay} title="Play/Pause (Space)">{playing ? "❚❚" : "▶"}</button>
          <button className="ghost icon" onClick={() => seek(t + 5)} title="+5s">+5s</button>
          <button className="ghost icon" onClick={() => stepTake(1)} title="Próximo take (Shift+→)">⏭</button>
        </div>
        <div className="time-display mono small">
          {fmt(t)} / {fmt(sourceDur)}
          {previewMode === "edited" && (
            <span className="muted"> · ed. {fmt(editedDur)} · {zoom.scale.toFixed(2)}×</span>
          )}
        </div>
        <div className="grow" />
        <div className="vol">
          <button className="ghost icon" onClick={() => setMuted(m => !m)}>{muted || volume === 0 ? "🔇" : "🔊"}</button>
          <input type="range" min={0} max={1} step={0.05} value={muted ? 0 : volume} onChange={e => { setVolume(Number(e.target.value)); setMuted(false); }} />
        </div>
        <select className="speed" value={speed} onChange={e => setSpeed(Number(e.target.value))}>
          <option value={0.5}>0.5×</option>
          <option value={1}>1×</option>
          <option value={1.5}>1.5×</option>
          <option value={2}>2×</option>
        </select>
        <button className="ghost icon" onClick={fullScreen} title="Tela cheia">⛶</button>
      </div>

      <div className="preview-options">
        <label className="check"><input type="checkbox" checked={skipPauses} disabled={previewMode === "original"} onChange={e => setSkipPauses(e.target.checked)} /> Pular pausas</label>
        <label className="check"><input type="checkbox" checked={showCaption} onChange={e => setShowCaption(e.target.checked)} /> Mostrar legenda</label>
        <span className="muted small">arraste o vídeo pra reenquadrar · arraste a legenda pra mover · solte uma imagem aqui</span>
      </div>

      <input
        className="source-scrub"
        type="range"
        min={0}
        max={sourceDur || 1}
        step={0.01}
        value={t}
        onChange={e => seek(Number(e.target.value))}
      />
    </div>
  );
}

function clamp01(x: number) { return Math.max(0, Math.min(1, x)); }

function captionStyleCSS(p: Project, capCx: number, capCy: number): React.CSSProperties {
  const cs = p.caption_style;
  const outH = p.height || 1920;
  const fontSizeCqh = (cs.font_size / outH) * 100;
  const padCqh = cs.bg_alpha > 0 ? fontSizeCqh * 0.18 : 0;
  const stroke = cs.outline_width > 0 ? `${cs.outline_width}px ${cs.outline_color}` : undefined;
  const shadow = cs.shadow_offset > 0 ? `${cs.shadow_offset}px ${cs.shadow_offset}px 0 ${cs.shadow_color}` : undefined;
  return {
    left: `${capCx * 100}%`,
    top: `${capCy * 100}%`,
    transform: "translate(-50%, -50%)",
    fontFamily: `${cs.font_family}, Arial, sans-serif`,
    fontSize: `${fontSizeCqh}cqh`,
    fontWeight: cs.bold ? 900 : 500,
    fontStyle: cs.italic ? "italic" : "normal",
    color: cs.color,
    background: cs.bg_alpha > 0 ? hexAlpha(cs.bg_color, cs.bg_alpha) : "transparent",
    padding: padCqh > 0 ? `${padCqh * 0.6}cqh ${padCqh}cqh` : "0",
    borderRadius: cs.bg_alpha > 0 ? "0.18em" : 0,
    letterSpacing: `${cs.letter_spacing / 50}em`,
    WebkitTextStroke: stroke,
    textShadow: shadow,
    cursor: "move",
    lineHeight: 1.05,
  };
}

function hexAlpha(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  const norm = h.length === 3 ? h.split("").map(c => c + c).join("") : h;
  const r = parseInt(norm.slice(0, 2), 16);
  const g = parseInt(norm.slice(2, 4), 16);
  const b = parseInt(norm.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function fmt(s: number) {
  if (!isFinite(s)) return "0:00";
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, "0")}`;
}
