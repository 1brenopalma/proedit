import { useEffect, useMemo, useRef, useState } from "react";
import type { Caption, Overlay, Project, Segment, ZoomKeyframe } from "../types";

interface Props {
  project: Project;
  waveform: number[];
  currentTime: number;          // source time of the video element
  outputTime: number;           // computed output time (current playhead)
  onSeek: (srcT: number) => void;
  onUpdate: (updates: Partial<Project>) => void;
}

/**
 * Output-time edit timeline (CapCut/Premiere style).
 *
 * The X-axis is OUTPUT time — segments are laid out left-to-right in the order
 * they will appear in the export. Each segment block shows the slice of the
 * source waveform that the segment covers, so you can still see the audio
 * inside the clip.
 *
 * Tracks (top → bottom):
 *   - Ruler (output seconds)
 *   - Source preview (read-only): full source waveform with playhead in source
 *     time, helps you orient against the original
 *   - Video/segments: the editable clips. Drag body to reorder, drag edges to
 *     trim, click action buttons (split, disable, delete, duplicate)
 *   - Captions: blocks at remapped output positions
 *   - Overlays: blocks at remapped output positions
 *   - Zoom keyframes: diamond markers at remapped output positions
 *
 * State of the project is mutated through onUpdate({segments, captions, ...}).
 */
export function Timeline({ project, waveform, currentTime, outputTime, onSeek, onUpdate }: Props) {
  const [pxPerSec, setPxPerSec] = useState(50);
  const [trimDrag, setTrimDrag] = useState<null | { id: string; edge: "start" | "end"; startX: number; orig: number }>(null);
  const [reorderDrag, setReorderDrag] = useState<null | { id: string; index: number; startX: number; offsetX: number; lastDx: number }>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  const enabled = project.segments.filter(s => s.enabled);
  const totalOutputDur = useMemo(() => enabled.reduce((a, s) => a + (s.src_end - s.src_start), 0), [enabled]);
  const totalW = Math.max(200, Math.floor(totalOutputDur * pxPerSec));

  // segment.id → output start time (cumulative across enabled, in array order)
  const outputStartById = useMemo(() => {
    const m = new Map<string, number>();
    let acc = 0;
    for (const s of enabled) {
      m.set(s.id, acc);
      acc += s.src_end - s.src_start;
    }
    return m;
  }, [enabled]);

  // Auto-fit on duration change
  useEffect(() => {
    if (wrapRef.current && totalOutputDur > 0) {
      const w = wrapRef.current.clientWidth;
      setPxPerSec(prev => {
        const fit = Math.max(20, Math.min(160, w / totalOutputDur));
        // only auto-fit when initially wildly off
        return Math.abs(prev - fit) > 30 ? fit : prev;
      });
    }
  }, [totalOutputDur]);

  // Scroll-wheel zoom (vertical) + horizontal scroll (horizontal swipe / shift+wheel)
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    function onWheel(e: WheelEvent) {
      e.preventDefault();
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        // trackpad horizontal swipe → scroll timeline
        el!.scrollLeft += e.deltaX;
      } else {
        // vertical scroll → zoom around cursor
        const rect = el!.getBoundingClientRect();
        const cursorRatio = (e.clientX - rect.left + el!.scrollLeft) / el!.scrollWidth;
        const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
        setPxPerSec(prev => {
          const next = Math.max(8, Math.min(400, prev * factor));
          // Keep the content under the cursor stationary after zoom
          requestAnimationFrame(() => {
            if (el) el.scrollLeft = cursorRatio * el.scrollWidth - (e.clientX - rect.left);
          });
          return next;
        });
      }
    }
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // Trim drag handler
  useEffect(() => {
    if (!trimDrag) return;
    function move(e: MouseEvent) {
      const dt = (e.clientX - trimDrag!.startX) / pxPerSec;
      const segs = project.segments.map(s => {
        if (s.id !== trimDrag!.id) return s;
        if (trimDrag!.edge === "start") {
          return { ...s, src_start: Math.max(0, Math.min(s.src_end - 0.05, trimDrag!.orig + dt)) };
        }
        return { ...s, src_end: Math.max(s.src_start + 0.05, Math.min(project.duration, trimDrag!.orig + dt)) };
      });
      onUpdate({ segments: segs });
    }
    function up() { setTrimDrag(null); }
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    return () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
  }, [trimDrag, pxPerSec, project.segments, project.duration, onUpdate]);

  // Reorder drag handler (CapCut-style: drag a clip body horizontally past
  // neighbour midpoints to swap it forward/backward in the array)
  useEffect(() => {
    if (!reorderDrag) return;
    function move(e: MouseEvent) {
      const dx = e.clientX - reorderDrag!.startX;
      setReorderDrag(d => d && { ...d, lastDx: dx });
      // attempt to swap with neighbour
      const dir = dx - reorderDrag!.offsetX;
      if (Math.abs(dir) < 30) return; // dead zone
      const enabledArr = project.segments.filter(s => s.enabled);
      const idx = enabledArr.findIndex(s => s.id === reorderDrag!.id);
      if (idx < 0) return;
      const swapIdx = dir > 0 ? idx + 1 : idx - 1;
      if (swapIdx < 0 || swapIdx >= enabledArr.length) return;
      // perform swap in the FULL segments array
      const ids = [enabledArr[idx].id, enabledArr[swapIdx].id];
      const newSegs = [...project.segments];
      const a = newSegs.findIndex(s => s.id === ids[0]);
      const b = newSegs.findIndex(s => s.id === ids[1]);
      [newSegs[a], newSegs[b]] = [newSegs[b], newSegs[a]];
      onUpdate({ segments: newSegs });
      setReorderDrag(d => d && { ...d, startX: e.clientX, offsetX: 0, lastDx: 0 });
    }
    function up() { setReorderDrag(null); }
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    return () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
  }, [reorderDrag, project.segments, onUpdate]);

  function timeFromX(clientX: number): number {
    const rect = wrapRef.current!.getBoundingClientRect();
    const x = clientX - rect.left + (wrapRef.current!.scrollLeft);
    return Math.max(0, Math.min(totalOutputDur, x / pxPerSec));
  }

  function outputToSource(outT: number): number {
    let acc = 0;
    for (const s of enabled) {
      const dur = s.src_end - s.src_start;
      if (outT <= acc + dur) {
        return s.src_start + (outT - acc);
      }
      acc += dur;
    }
    return enabled.length ? enabled[enabled.length - 1].src_end : 0;
  }

  function clickRulerToSeek(e: React.MouseEvent) {
    const t = timeFromX(e.clientX);
    onSeek(outputToSource(t));
  }

  function deleteSegment(id: string) {
    onUpdate({ segments: project.segments.filter(s => s.id !== id) });
  }

  function disableSegment(id: string) {
    onUpdate({ segments: project.segments.map(s => s.id === id ? { ...s, enabled: !s.enabled } : s) });
  }

  function duplicateSegment(id: string) {
    const idx = project.segments.findIndex(s => s.id === id);
    if (idx < 0) return;
    const orig = project.segments[idx];
    const dup: Segment = { ...orig, id: Math.random().toString(36).slice(2, 10) };
    const segs = [...project.segments];
    segs.splice(idx + 1, 0, dup);
    onUpdate({ segments: segs });
  }

  function splitAtPlayhead(srcT: number) {
    // find the segment that contains srcT
    const idx = project.segments.findIndex(s => s.enabled && srcT > s.src_start + 0.05 && srcT < s.src_end - 0.05);
    if (idx < 0) return;
    const orig = project.segments[idx];
    const a: Segment = { ...orig, id: Math.random().toString(36).slice(2, 10), src_end: srcT };
    const b: Segment = { ...orig, id: Math.random().toString(36).slice(2, 10), src_start: srcT };
    const segs = [...project.segments];
    segs.splice(idx, 1, a, b);
    onUpdate({ segments: segs });
  }

  // ---- caption / overlay / zoom remap to output ----
  function captionToOutput(c: Caption): { start: number; end: number } | null {
    let acc = 0;
    for (const s of enabled) {
      const seg_dur = s.src_end - s.src_start;
      const ovl_s = Math.max(c.start, s.src_start);
      const ovl_e = Math.min(c.end, s.src_end);
      if (ovl_e > ovl_s) {
        return {
          start: acc + (ovl_s - s.src_start),
          end: acc + (ovl_e - s.src_start),
        };
      }
      acc += seg_dur;
    }
    return null;
  }

  function overlayToOutput(o: Overlay): { start: number; end: number } | null {
    const oe = o.src_end > 0 ? o.src_end : project.duration;
    let acc = 0;
    let best: { start: number; end: number } | null = null;
    for (const s of enabled) {
      const seg_dur = s.src_end - s.src_start;
      const ovl_s = Math.max(o.src_start, s.src_start);
      const ovl_e = Math.min(oe, s.src_end);
      if (ovl_e > ovl_s) {
        const piece = {
          start: acc + (ovl_s - s.src_start),
          end: acc + (ovl_e - s.src_start),
        };
        best = best ? { start: Math.min(best.start, piece.start), end: Math.max(best.end, piece.end) } : piece;
      }
      acc += seg_dur;
    }
    return best;
  }

  function zoomToOutput(z: ZoomKeyframe): number | null {
    let acc = 0;
    for (const s of enabled) {
      if (z.t >= s.src_start && z.t <= s.src_end) {
        return acc + (z.t - s.src_start);
      }
      acc += s.src_end - s.src_start;
    }
    return null;
  }

  return (
    <div className="timeline-wrap">
      <div className="timeline-toolbar">
        <button className="ghost icon" onClick={() => setPxPerSec(p => Math.max(8, p / 1.4))} title="Diminuir zoom">−</button>
        <button className="ghost icon" onClick={() => setPxPerSec(p => Math.min(400, p * 1.4))} title="Aumentar zoom">+</button>
        <div className="div" />
        <button className="ghost" onClick={() => splitAtPlayhead(currentTime)} title="Cortar take no playhead (S)">✂ Cortar</button>
        <span className="muted small">{pxPerSec.toFixed(0)} px/s · {enabled.length} takes · {totalOutputDur.toFixed(1)}s editado</span>
        <div className="grow" />
        <span className="muted small mono">⏱ {fmt(outputTime)} / {fmt(totalOutputDur)}</span>
      </div>

      <div className="timeline-body">
        <div className="track-labels">
          <div className="track-label sub-label">Ruler</div>
          <div className="track-label sub-label">Fonte</div>
          <div className="track-label">Vídeo</div>
          <div className="track-label">Legendas</div>
          <div className="track-label">Overlays</div>
          <div className="track-label">Zoom</div>
        </div>
        <div ref={wrapRef} className="timeline-scroll">
          <div className="timeline" style={{ width: totalW }}>
            {/* Ruler */}
            <div className="ruler" onClick={clickRulerToSeek}>
              {Array.from({ length: Math.ceil(totalOutputDur) + 1 }).map((_, i) => (
                <div key={i} className="tick" style={{ left: i * pxPerSec }}>
                  {(i % 5 === 0 || pxPerSec > 50) && <span className="tick-label">{i}s</span>}
                </div>
              ))}
            </div>

            {/* Source waveform (read-only, in source time mapped to output) */}
            <div className="track src-wave">
              {/* stitched: only the parts inside enabled segments, in array order */}
              <SourceWaveform
                project={project}
                enabled={enabled}
                waveform={waveform}
                pxPerSec={pxPerSec}
                outputStartById={outputStartById}
              />
            </div>

            {/* Segments */}
            <div className="track segments-track">
              {enabled.map(seg => {
                const outStart = outputStartById.get(seg.id) ?? 0;
                const dur = seg.src_end - seg.src_start;
                const isReordering = reorderDrag?.id === seg.id;
                return (
                  <div
                    key={seg.id}
                    className={`clip ${isReordering ? "drag" : ""}`}
                    style={{ left: outStart * pxPerSec, width: dur * pxPerSec }}
                  >
                    <div
                      className="handle left"
                      onMouseDown={e => { e.stopPropagation(); setTrimDrag({ id: seg.id, edge: "start", startX: e.clientX, orig: seg.src_start }); }}
                    />
                    <div
                      className="clip-body"
                      onMouseDown={e => { e.stopPropagation(); setReorderDrag({ id: seg.id, index: enabled.findIndex(s => s.id === seg.id), startX: e.clientX, offsetX: 0, lastDx: 0 }); }}
                      onDoubleClick={() => onSeek(seg.src_start + 0.001)}
                    >
                      <span className="clip-label">{seg.label}</span>
                      <span className="clip-dur mono">{dur.toFixed(2)}s</span>
                    </div>
                    <div className="clip-actions">
                      <button className="micro" onClick={e => { e.stopPropagation(); duplicateSegment(seg.id); }} title="Duplicar">⎘</button>
                      <button className="micro" onClick={e => { e.stopPropagation(); disableSegment(seg.id); }} title="Desativar">○</button>
                      <button className="micro danger" onClick={e => { e.stopPropagation(); deleteSegment(seg.id); }} title="Deletar">×</button>
                    </div>
                    <div
                      className="handle right"
                      onMouseDown={e => { e.stopPropagation(); setTrimDrag({ id: seg.id, edge: "end", startX: e.clientX, orig: seg.src_end }); }}
                    />
                  </div>
                );
              })}
              {/* disabled segments shown muted */}
              {project.segments.filter(s => !s.enabled).map((seg, i) => (
                <div key={seg.id} className="clip muted" style={{ left: 0, width: 100 + i * 12, top: 0, opacity: 0.0 }} />
              ))}
            </div>

            {/* Captions */}
            <div className="track captions-track">
              {project.captions.map((c, i) => {
                const r = captionToOutput(c);
                if (!r) return null;
                return (
                  <div key={i} className="caption-block" style={{ left: r.start * pxPerSec, width: Math.max(2, (r.end - r.start) * pxPerSec) }} title={c.text}>
                    {(r.end - r.start) * pxPerSec > 40 && <span>{c.text}</span>}
                  </div>
                );
              })}
            </div>

            {/* Overlays */}
            <div className="track overlays-track">
              {project.overlays.map(o => {
                const r = overlayToOutput(o);
                if (!r) return null;
                return (
                  <div key={o.id} className="overlay-block" style={{ left: r.start * pxPerSec, width: Math.max(2, (r.end - r.start) * pxPerSec) }} title="overlay">
                    🖼
                  </div>
                );
              })}
            </div>

            {/* Zoom keyframes */}
            <div className="track zooms-track">
              {project.zoom_keyframes.map((z, i) => {
                const t = zoomToOutput(z);
                if (t === null) return null;
                return (
                  <div
                    key={i}
                    className="zoom-key"
                    style={{ left: t * pxPerSec, top: 30 - (z.scale - 1) * 80 }}
                    title={`scale ${z.scale.toFixed(2)} @ src ${z.t.toFixed(2)}s`}
                  />
                );
              })}
            </div>

            {/* Playhead in OUTPUT time */}
            <div className="playhead" style={{ left: outputTime * pxPerSec }} />
          </div>
        </div>
      </div>
    </div>
  );
}

function SourceWaveform({ project, enabled, waveform, pxPerSec, outputStartById }: {
  project: Project; enabled: Segment[]; waveform: number[]; pxPerSec: number;
  outputStartById: Map<string, number>;
}) {
  if (!waveform.length || !enabled.length || project.duration <= 0) {
    return null;
  }
  const samplesPerSec = waveform.length / project.duration;
  return (
    <>
      {enabled.map(seg => {
        const outStart = outputStartById.get(seg.id) ?? 0;
        const dur = seg.src_end - seg.src_start;
        const startSample = Math.floor(seg.src_start * samplesPerSec);
        const endSample = Math.ceil(seg.src_end * samplesPerSec);
        const slice = waveform.slice(startSample, endSample);
        const segW = dur * pxPerSec;
        return (
          <svg key={seg.id} width={segW} height={42} preserveAspectRatio="none"
               style={{ position: "absolute", left: outStart * pxPerSec, top: 0 }}>
            {slice.map((v, i) => {
              const x = (i / slice.length) * segW;
              const h = v * 36;
              return <rect key={i} x={x} y={21 - h} width={Math.max(0.6, segW / slice.length - 0.4)} height={h * 2} fill="#5cf" opacity="0.7" />;
            })}
          </svg>
        );
      })}
    </>
  );
}

function fmt(s: number) {
  if (!isFinite(s)) return "0:00";
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  const cs = Math.floor((s - Math.floor(s)) * 10);
  return `${m}:${String(r).padStart(2, "0")}.${cs}`;
}
