import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import type { Project, ProgressEvent } from "../types";
import { Preview } from "./Preview";
import { Timeline } from "./Timeline";
import { SubtitleEditor } from "./SubtitleEditor";
import { ZoomEditor } from "./ZoomEditor";
import { ExportPanel } from "./ExportPanel";
import { OverlayPanel } from "./OverlayPanel";
import { CaptionStylePanel } from "./CaptionStylePanel";

// Fields whose value changes are reversible by undo. We snapshot only these
// to avoid pushing transient progress / status updates into the undo stack.
const UNDOABLE_FIELDS = [
  "name", "segments", "captions", "zoom_keyframes", "zoom_mode", "zoom_amount",
  "overlays", "caption_mode", "caption_max_chars",
  "pause_threshold_ms", "padding_ms", "silence_db", "min_speech_ms",
  "filler_words", "export",
] as const;

type UndoSnap = Pick<Project, typeof UNDOABLE_FIELDS[number]>;

function snapshotOf(p: Project): UndoSnap {
  const out: any = {};
  for (const k of UNDOABLE_FIELDS) out[k] = (p as any)[k];
  return out;
}

export function Editor({ projectId, onBack }: { projectId: string; onBack: () => void }) {
  const [project, setProject] = useState<Project | null>(null);
  const [waveform, setWaveform] = useState<number[]>([]);
  const [currentTime, setCurrentTime] = useState(0);
  const [tab, setTab] = useState<"subs" | "style" | "zoom" | "overlays" | "export">("subs");
  const videoRef = useRef<HTMLVideoElement>(null);
  const [busy, setBusy] = useState(false);

  // Undo / redo stacks. We snapshot only editable fields and coalesce rapid
  // bursts (e.g. drag-trim) into a single undo entry by skipping pushes that
  // happen within 500ms of the last one.
  const undoStack = useRef<UndoSnap[]>([]);
  const redoStack = useRef<UndoSnap[]>([]);
  const lastUndoAt = useRef(0);
  const restoringRef = useRef(false);
  const [undoTick, setUndoTick] = useState(0); // bump to re-render toolbar

  function pushUndo(p: Project) {
    if (restoringRef.current) return;
    const now = Date.now();
    if (now - lastUndoAt.current < 500 && undoStack.current.length > 0) {
      // Within burst — keep the existing "before" state, ignore this push.
      return;
    }
    undoStack.current.push(snapshotOf(p));
    if (undoStack.current.length > 100) undoStack.current.shift();
    redoStack.current = [];
    lastUndoAt.current = now;
    setUndoTick(x => x + 1);
  }

  // Load project + open WS
  useEffect(() => {
    let alive = true;
    api.get(projectId).then(p => alive && setProject(p));
    const ws = api.openWS(projectId);
    ws.onmessage = ev => {
      const data: ProgressEvent = JSON.parse(ev.data);
      if (!alive) return;
      if (data.type === "state" && data.project) setProject(data.project);
      if (data.type === "progress") {
        setProject(p => p && ({ ...p, progress: data.fraction ?? p.progress, progress_label: data.label ?? p.progress_label }));
      }
      if (data.type === "done") {
        api.get(projectId).then(p => alive && setProject(p));
      }
      if (data.type === "error") {
        api.get(projectId).then(p => alive && setProject(p));
      }
    };
    return () => { alive = false; ws.close(); };
  }, [projectId]);

  // Load waveform when project becomes ready
  useEffect(() => {
    if (project?.status === "ready" || (project && project.segments.length > 0)) {
      api.waveform(projectId).then(w => setWaveform(w.peaks));
    }
  }, [projectId, project?.status]);

  // Compute output time from currentTime (source) using array order of enabled segments.
  const outputTime = useMemo(() => {
    if (!project) return 0;
    let acc = 0;
    for (const s of project.segments) {
      if (!s.enabled) continue;
      if (currentTime >= s.src_start && currentTime <= s.src_end) {
        return acc + (currentTime - s.src_start);
      }
      acc += s.src_end - s.src_start;
    }
    return acc;
  }, [project, currentTime]);

  // Keyboard shortcuts. Ctrl+Z and Ctrl+Y/Ctrl+Shift+Z work even when an
  // input/textarea has focus (typical text-editor behavior).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const v = videoRef.current;
      const tgt = e.target as HTMLElement;
      const inField = tgt && (tgt.tagName === "INPUT" || tgt.tagName === "TEXTAREA" || tgt.isContentEditable);
      const mod = e.ctrlKey || e.metaKey;
      if (mod && (e.key === "z" || e.key === "Z")) {
        if (e.shiftKey) {
          e.preventDefault(); redo();
        } else {
          e.preventDefault(); undo();
        }
        return;
      }
      if (mod && (e.key === "y" || e.key === "Y")) {
        e.preventDefault(); redo();
        return;
      }
      if (inField || !v) return;
      if (e.key === " ") {
        e.preventDefault();
        if (v.paused) v.play(); else v.pause();
      } else if (e.key === "ArrowLeft") {
        v.currentTime = Math.max(0, v.currentTime - (e.shiftKey ? 1 : 0.1));
      } else if (e.key === "ArrowRight") {
        v.currentTime = Math.min(v.duration || 0, v.currentTime + (e.shiftKey ? 1 : 0.1));
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project]);

  if (!project) return <div className="loading">Carregando…</div>;

  const isAnalyzing = project.status === "analyzing";
  const isRendering = project.status === "rendering";

  async function patch(body: Partial<Project>) {
    if (project) pushUndo(project);
    const p = await api.patch(projectId, body);
    setProject(p);
  }

  async function undo() {
    if (!project || undoStack.current.length === 0) return;
    const prev = undoStack.current.pop()!;
    redoStack.current.push(snapshotOf(project));
    restoringRef.current = true;
    setProject({ ...project, ...prev });
    try {
      const updated = await api.patch(projectId, prev as Partial<Project>);
      setProject(updated);
    } finally {
      restoringRef.current = false;
      setUndoTick(x => x + 1);
    }
  }

  async function redo() {
    if (!project || redoStack.current.length === 0) return;
    const next = redoStack.current.pop()!;
    undoStack.current.push(snapshotOf(project));
    restoringRef.current = true;
    setProject({ ...project, ...next });
    try {
      const updated = await api.patch(projectId, next as Partial<Project>);
      setProject(updated);
    } finally {
      restoringRef.current = false;
      setUndoTick(x => x + 1);
    }
  }

  async function reanalyze() {
    setBusy(true);
    try {
      const p = await api.analyze(projectId);
      setProject(p);
    } finally { setBusy(false); }
  }

  async function exportNow() {
    setBusy(true);
    try {
      const p = await api.render(projectId);
      setProject(p);
    } finally { setBusy(false); }
  }

  return (
    <div className="editor">
      <div className="editor-toolbar">
        <button className="ghost" onClick={onBack}>← Projetos</button>
        <input
          className="name-input"
          value={project.name}
          onChange={e => setProject({ ...project, name: e.target.value })}
          onBlur={() => patch({ name: project.name })}
        />
        <div className="toolbar-spacer" />
        <button
          className="ghost icon"
          onClick={undo}
          disabled={undoStack.current.length === 0}
          title="Desfazer (Ctrl+Z)"
        >↶</button>
        <button
          className="ghost icon"
          onClick={redo}
          disabled={redoStack.current.length === 0}
          title="Refazer (Ctrl+Y / Ctrl+Shift+Z)"
        >↷</button>
        <span className="muted small mono" title="undo / redo">
          {undoStack.current.length}↶ {redoStack.current.length}↷
        </span>
        <div className="status-pill">
          {isAnalyzing && `🔍 ${project.progress_label} ${Math.round(project.progress*100)}%`}
          {isRendering && `🎬 ${project.progress_label} ${Math.round(project.progress*100)}%`}
          {project.status === "ready" && `✓ ${project.segments.filter(s=>s.enabled).length}/${project.segments.length} takes`}
          {project.status === "error" && `⚠ ${project.error}`}
        </div>
        <button onClick={reanalyze} disabled={busy || isAnalyzing || isRendering}>Reanalisar</button>
        <button className="primary" onClick={exportNow} disabled={busy || isAnalyzing || isRendering || project.segments.length === 0}>
          Exportar
        </button>
      </div>

      {(isAnalyzing || isRendering) && (
        <div className="progress big"><div className="bar" style={{ width: `${project.progress * 100}%` }} /></div>
      )}

      <div className="editor-body">
        <div className="left-col">
          <Preview
            project={project}
            videoRef={videoRef}
            onTimeUpdate={setCurrentTime}
            onPatchCaption={(i, p) => {
              const next = project.captions.map((c, idx) => idx === i ? { ...c, ...p } : c);
              setProject({ ...project, captions: next });
              patch({ captions: next });
            }}
            onPatchOverlay={(id, p) => {
              const next = project.overlays.map(o => o.id === id ? { ...o, ...p } : o);
              setProject({ ...project, overlays: next });
              patch({ overlays: next });
            }}
            onPatchSegment={(id, p) => {
              const next = project.segments.map(s => s.id === id ? { ...s, ...p } : s);
              setProject({ ...project, segments: next });
              patch({ segments: next });
            }}
            onAddOverlayFile={async f => {
              const updated = await api.uploadOverlay(projectId, f);
              setProject(updated);
            }}
            onDeleteOverlay={async id => {
              const updated = await api.deleteOverlay(projectId, id);
              setProject(updated);
            }}
          />
          <Timeline
            project={project}
            waveform={waveform}
            currentTime={currentTime}
            outputTime={outputTime}
            onSeek={(t) => { if (videoRef.current) videoRef.current.currentTime = t; }}
            onUpdate={(updates) => { setProject({ ...project, ...updates } as Project); patch(updates); }}
          />
        </div>
        <div className="right-col">
          <div className="tabs">
            <button className={tab === "subs" ? "active" : ""} onClick={() => setTab("subs")}>Legendas</button>
            <button className={tab === "style" ? "active" : ""} onClick={() => setTab("style")}>Estilo</button>
            <button className={tab === "zoom" ? "active" : ""} onClick={() => setTab("zoom")}>Zoom</button>
            <button className={tab === "overlays" ? "active" : ""} onClick={() => setTab("overlays")}>Overlays</button>
            <button className={tab === "export" ? "active" : ""} onClick={() => setTab("export")}>Export</button>
          </div>
          <div className="tab-body">
            {tab === "subs" && (
              <SubtitleEditor
                project={project}
                currentTime={currentTime}
                onJump={(t) => { if (videoRef.current) videoRef.current.currentTime = t; }}
                onUpdate={(captions) => patch({ captions })}
                onRemoveFillers={async () => { setBusy(true); try { setProject(await api.removeFillers(projectId)); } finally { setBusy(false); } }}
                onPatchSettings={(s) => patch(s)}
                onReanalyze={reanalyze}
              />
            )}
            {tab === "zoom" && (
              <ZoomEditor
                project={project}
                currentTime={currentTime}
                onJump={(t) => { if (videoRef.current) videoRef.current.currentTime = t; }}
                onUpdate={(zoom_keyframes) => patch({ zoom_keyframes })}
                onRegen={async (params) => { setBusy(true); try { setProject(await api.autoZoom(projectId, params)); } finally { setBusy(false); } }}
                onPatchSettings={(s) => patch(s)}
              />
            )}
            {tab === "style" && (
              <CaptionStylePanel
                project={project}
                onPatch={(p) => patch({ caption_style: { ...project.caption_style, ...p } })}
                onResetCaptionPositions={() => {
                  const cs = project.caption_style;
                  const next = project.captions.map(c => ({ ...c, cx: cs.cx, cy: cs.cy }));
                  patch({ captions: next });
                }}
              />
            )}
            {tab === "overlays" && (
              <OverlayPanel
                project={project}
                currentTime={currentTime}
                onJump={(t) => { if (videoRef.current) videoRef.current.currentTime = t; }}
                onUpdate={(overlays) => patch({ overlays })}
                onUpload={async f => { const updated = await api.uploadOverlay(projectId, f); setProject(updated); }}
                onDelete={async id => { const updated = await api.deleteOverlay(projectId, id); setProject(updated); }}
              />
            )}
            {tab === "export" && (
              <ExportPanel
                project={project}
                onUpdate={(exp) => patch({ export: { ...project.export, ...exp } })}
                onExport={exportNow}
                busy={busy || isRendering}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
