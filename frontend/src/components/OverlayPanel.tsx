import { useRef } from "react";
import { api } from "../api";
import type { Overlay, Project } from "../types";

interface Props {
  project: Project;
  currentTime: number;
  onJump: (t: number) => void;
  onUpdate: (overlays: Overlay[]) => void;
  onUpload: (file: File) => void;
  onDelete: (id: string) => void;
}

export function OverlayPanel({ project, currentTime, onJump, onUpdate, onUpload, onDelete }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);

  function patch(id: string, p: Partial<Overlay>) {
    onUpdate(project.overlays.map(o => o.id === id ? { ...o, ...p } : o));
  }
  function setNow(id: string, key: "src_start" | "src_end") {
    patch(id, { [key]: currentTime } as any);
  }

  return (
    <div className="overlay-panel">
      <div className="panel">
        <h4>Adicionar imagem</h4>
        <button onClick={() => fileRef.current?.click()}>Escolher arquivo…</button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={e => { const f = e.target.files?.[0]; if (f) onUpload(f); if (fileRef.current) fileRef.current.value = ""; }}
        />
        <div className="muted small">Ou arraste um PNG/JPG diretamente sobre o preview pra adicionar.</div>
      </div>

      <div className="panel scroll">
        <h4>Overlays ({project.overlays.length})</h4>
        {project.overlays.length === 0 && <div className="muted">Nenhum overlay ainda.</div>}
        <ul className="ov-list">
          {project.overlays.map(ov => (
            <li key={ov.id}>
              <div className="ov-row">
                <img src={api.overlayUrl(project.id, ov.id)} className="ov-thumb" alt="" />
                <div className="grow">
                  <div className="row tight">
                    <button className="ts" onClick={() => onJump(ov.src_start)}>{ov.src_start.toFixed(2)}s</button>
                    <span className="muted small">→</span>
                    <button className="ts" onClick={() => onJump(ov.src_end || project.duration)}>
                      {(ov.src_end || project.duration).toFixed(2)}s
                    </button>
                  </div>
                  <div className="row tight">
                    <button className="ghost small" onClick={() => setNow(ov.id, "src_start")}>início = agora</button>
                    <button className="ghost small" onClick={() => setNow(ov.id, "src_end")}>fim = agora</button>
                  </div>
                </div>
                <button className="ghost danger" onClick={() => onDelete(ov.id)}>×</button>
              </div>
              <div className="row tight">
                <label>opacidade</label>
                <input type="range" min={0} max={1} step={0.05} value={ov.opacity}
                  onChange={e => patch(ov.id, { opacity: Number(e.target.value) })} />
                <span className="muted small mono">{Math.round(ov.opacity * 100)}%</span>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
