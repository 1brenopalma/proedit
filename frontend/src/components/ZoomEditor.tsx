import type { Project, ZoomKeyframe, ZoomMode } from "../types";

interface Props {
  project: Project;
  currentTime: number;
  onJump: (t: number) => void;
  onUpdate: (zooms: ZoomKeyframe[]) => void;
  onRegen: (params: { mode?: ZoomMode; amount?: number }) => void;
  onPatchSettings: (s: Partial<Project>) => void;
}

const MODES: { id: ZoomMode; label: string; desc: string }[] = [
  { id: "off",       label: "Sem zoom",   desc: "Vídeo no enquadramento original em todos os takes." },
  { id: "alt_pop",   label: "Pop alternado", desc: "Takes alternam entre 100% e 100%+amount, sem animação. Cria ritmo." },
  { id: "push_in",   label: "Push in",    desc: "Cada take começa em 100% e fecha lentamente até 100%+amount." },
  { id: "pull_out",  label: "Pull out",   desc: "Cada take começa em 100%+amount e abre lentamente até 100%." },
];

export function ZoomEditor({ project, currentTime, onJump, onUpdate, onRegen, onPatchSettings }: Props) {
  function patch(i: number, p: Partial<ZoomKeyframe>) {
    onUpdate(project.zoom_keyframes.map((k, idx) => idx === i ? { ...k, ...p } : k));
  }
  function remove(i: number) {
    onUpdate(project.zoom_keyframes.filter((_, idx) => idx !== i));
  }
  function addAtCurrent() {
    const newKey: ZoomKeyframe = { t: currentTime, scale: 1.1, cx: 0.5, cy: 0.5 };
    onUpdate([...project.zoom_keyframes, newKey].sort((a, b) => a.t - b.t));
  }

  const currentMode = project.zoom_mode || "push_in";
  const currentAmount = project.zoom_amount ?? 0.20;

  return (
    <div className="zoom-editor">
      <div className="panel">
        <h4>Modo de zoom</h4>
        <div className="presets vert">
          {MODES.map(m => (
            <button
              key={m.id}
              className={`preset wide ${currentMode === m.id ? "active" : ""}`}
              onClick={() => { onPatchSettings({ zoom_mode: m.id }); onRegen({ mode: m.id, amount: currentAmount }); }}
            >
              <div className="strong">{m.label}</div>
              <div className="muted small">{m.desc}</div>
            </button>
          ))}
        </div>
        <div className="row">
          <label>Intensidade</label>
          <input
            type="range"
            min={0.05}
            max={0.50}
            step={0.01}
            value={currentAmount}
            onChange={e => onPatchSettings({ zoom_amount: Number(e.target.value) })}
            onMouseUp={() => onRegen({ mode: currentMode, amount: currentAmount })}
            onTouchEnd={() => onRegen({ mode: currentMode, amount: currentAmount })}
          />
          <span className="muted small mono">{(currentAmount * 100).toFixed(0)}%</span>
        </div>
        <button onClick={() => onRegen({ mode: currentMode, amount: currentAmount })}>Regenerar zooms</button>
        <div className="muted small">
          Takes mais curtos ganham menos zoom automaticamente pra não ficar acelerado demais.
          O centro do zoom segue o rosto detectado.
        </div>
      </div>

      <div className="panel scroll">
        <div className="row between">
          <h4>Keyframes ({project.zoom_keyframes.length})</h4>
          <button className="ghost" onClick={addAtCurrent}>+ no tempo atual</button>
        </div>
        <ul className="zoom-list">
          {project.zoom_keyframes.map((k, i) => (
            <li key={i}>
              <button className="ts" onClick={() => onJump(k.t)}>{k.t.toFixed(2)}s</button>
              <div className="row tight">
                <label>scale</label>
                <input type="number" step={0.01} value={k.scale.toFixed(2)} onChange={e => patch(i, { scale: Number(e.target.value) })} />
              </div>
              <div className="row tight">
                <label>cx</label>
                <input type="number" step={0.01} min={0} max={1} value={k.cx.toFixed(2)} onChange={e => patch(i, { cx: Number(e.target.value) })} />
                <label>cy</label>
                <input type="number" step={0.01} min={0} max={1} value={k.cy.toFixed(2)} onChange={e => patch(i, { cy: Number(e.target.value) })} />
                <button className="ghost danger" onClick={() => remove(i)}>×</button>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
