import { useMemo, useState } from "react";
import type { Caption, Project } from "../types";

interface Props {
  project: Project;
  currentTime: number;
  onJump: (t: number) => void;
  onUpdate: (captions: Caption[]) => void;
  onRemoveFillers: () => void;
  onPatchSettings: (s: Partial<Project>) => void;
  onReanalyze: () => void;
}

type Preset = { label: string; pause_threshold_ms: number; silence_db: number; min_speech_ms: number };
const PRESETS: Preset[] = [
  { label: "Suave",      pause_threshold_ms: 400, silence_db: -38, min_speech_ms: 350 },
  { label: "Médio",      pause_threshold_ms: 250, silence_db: -32, min_speech_ms: 250 },
  { label: "Agressivo",  pause_threshold_ms: 150, silence_db: -28, min_speech_ms: 180 },
  { label: "Implacável", pause_threshold_ms: 100, silence_db: -24, min_speech_ms: 120 },
];

export function SubtitleEditor({ project, currentTime, onJump, onUpdate, onRemoveFillers, onPatchSettings, onReanalyze }: Props) {
  const [fillerInput, setFillerInput] = useState(project.filler_words.join(", "));

  const activeIdx = useMemo(() => {
    const SLACK = 0.06;
    return project.captions.findIndex(c => currentTime >= c.start - SLACK && currentTime <= c.end + SLACK);
  }, [project.captions, currentTime]);

  function patchCaption(i: number, patch: Partial<Caption>) {
    const next = project.captions.map((c, idx) => idx === i ? { ...c, ...patch } : c);
    onUpdate(next);
  }

  function deleteCaption(i: number) {
    onUpdate(project.captions.filter((_, idx) => idx !== i));
  }

  function applyFillers() {
    const parts = fillerInput.split(",").map(s => s.trim()).filter(Boolean);
    onPatchSettings({ filler_words: parts });
  }

  return (
    <div className="sub-editor">
      <div className="panel">
        <h4>Detecção de pausas (volume)</h4>
        <div className="presets">
          {PRESETS.map(p => {
            const active = project.pause_threshold_ms === p.pause_threshold_ms
              && Math.abs(project.silence_db - p.silence_db) < 0.1
              && project.min_speech_ms === p.min_speech_ms;
            return (
              <button
                key={p.label}
                className={`preset ${active ? "active" : ""}`}
                onClick={() => onPatchSettings({
                  pause_threshold_ms: p.pause_threshold_ms,
                  silence_db: p.silence_db,
                  min_speech_ms: p.min_speech_ms,
                })}
              >{p.label}</button>
            );
          })}
        </div>
        <div className="row">
          <label>Limite de silêncio</label>
          <input
            type="range"
            min={-50}
            max={-15}
            step={1}
            value={project.silence_db}
            onChange={e => onPatchSettings({ silence_db: Number(e.target.value) })}
          />
          <span className="muted small mono">{project.silence_db.toFixed(0)} dB</span>
        </div>
        <div className="row">
          <label>Pausa mínima (ms)</label>
          <input
            type="range"
            min={50}
            max={800}
            step={25}
            value={project.pause_threshold_ms}
            onChange={e => onPatchSettings({ pause_threshold_ms: Number(e.target.value) })}
          />
          <span className="muted small mono">{project.pause_threshold_ms}</span>
        </div>
        <div className="row">
          <label>Fala mínima (ms)</label>
          <input
            type="range"
            min={50}
            max={600}
            step={25}
            value={project.min_speech_ms}
            onChange={e => onPatchSettings({ min_speech_ms: Number(e.target.value) })}
          />
          <span className="muted small mono">{project.min_speech_ms}</span>
        </div>
        <div className="row">
          <label>Padding (ms)</label>
          <input
            type="range"
            min={0}
            max={300}
            step={10}
            value={project.padding_ms}
            onChange={e => onPatchSettings({ padding_ms: Number(e.target.value) })}
          />
          <span className="muted small mono">{project.padding_ms}</span>
        </div>
        <button className="primary" onClick={onReanalyze}>Reanalisar com esses valores</button>
        <div className="muted small">
          O detector marca como pausa qualquer trecho com volume abaixo do limite por mais que a pausa mínima.
          Mais agressivo = mais cortes (e mais "pulos" no resultado).
        </div>
      </div>

      <div className="panel">
        <h4>Estilo de exibição</h4>
        <div className="seg-mode wide">
          <button
            className={project.caption_mode === "words" ? "active" : ""}
            onClick={() => onPatchSettings({ caption_mode: "words" })}
            title="Mostra uma palavra por vez, sincronizada com a fala"
          >Palavra por palavra</button>
          <button
            className={project.caption_mode === "lines" ? "active" : ""}
            onClick={() => onPatchSettings({ caption_mode: "lines" })}
            title="Mostra a frase inteira durante todo o intervalo"
          >Frase completa</button>
        </div>
        {project.caption_mode === "lines" && (
          <div className="row" style={{ marginTop: 8 }}>
            <label>Largura máx. (chars)</label>
            <input
              type="range" min={12} max={40} step={1}
              value={project.caption_max_chars}
              onChange={e => onPatchSettings({ caption_max_chars: Number(e.target.value) })}
            />
            <span className="muted small mono">{project.caption_max_chars}</span>
          </div>
        )}
        <div className="muted small">
          Palavra por palavra usa o timing do Whisper (recomendado pra Reels/Shorts).
        </div>
      </div>

      <div className="panel">
        <h4>Muletas (fillers)</h4>
        <textarea
          value={fillerInput}
          onChange={e => setFillerInput(e.target.value)}
          onBlur={applyFillers}
          rows={2}
        />
        <button onClick={onRemoveFillers}>Desativar takes que são só muletas</button>
        <div className="muted small">Marca takes em vermelho na timeline. Você pode reativar manualmente.</div>
      </div>

      <div className="panel scroll">
        <h4>Legendas ({project.captions.length})</h4>
        {project.captions.length === 0 && <div className="muted">Nenhuma legenda — gere com Reanalisar.</div>}
        <ul className="caption-list">
          {project.captions.map((c, i) => (
            <li key={i} className={i === activeIdx ? "active" : ""}>
              <button className="ts" onClick={() => onJump(c.start)}>{c.start.toFixed(2)}s</button>
              <textarea
                value={c.text}
                onChange={e => patchCaption(i, { text: e.target.value })}
                rows={2}
              />
              <div className="row tight">
                <input type="number" step={0.05} value={c.start.toFixed(2)} onChange={e => patchCaption(i, { start: Number(e.target.value) })} />
                <input type="number" step={0.05} value={c.end.toFixed(2)} onChange={e => patchCaption(i, { end: Number(e.target.value) })} />
                <button className="ghost danger" onClick={() => deleteCaption(i)}>×</button>
              </div>
              {c.words.some(w => w.filler) && (
                <div className="filler-tags">
                  {c.words.filter(w => w.filler).map((w, j) => <span key={j} className="filler">{w.text}</span>)}
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
