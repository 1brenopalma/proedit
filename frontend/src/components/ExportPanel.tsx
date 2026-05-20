import type { ExportOptions, Project } from "../types";
import { api } from "../api";

interface Props {
  project: Project;
  onUpdate: (e: Partial<ExportOptions>) => void;
  onExport: () => void;
  busy: boolean;
}

export function ExportPanel({ project, onUpdate, onExport, busy }: Props) {
  const e = project.export;
  const enabled = project.segments.filter(s => s.enabled);
  const outDur = enabled.reduce((acc, s) => acc + (s.src_end - s.src_start), 0);
  const saved = project.duration > 0 ? (1 - outDur / project.duration) * 100 : 0;

  return (
    <div className="export-panel">
      <div className="panel">
        <h4>Formato</h4>
        <div className="row">
          <label>Aspecto</label>
          <select value={e.aspect} onChange={ev => onUpdate({ aspect: ev.target.value as any })}>
            <option value="source">Original</option>
            <option value="16:9">16:9 (YouTube)</option>
            <option value="9:16">9:16 (Reels/Shorts/TikTok)</option>
            <option value="1:1">1:1 (Instagram feed)</option>
          </select>
        </div>
        <div className="row">
          <label>Resolução (lado curto)</label>
          <select value={e.resolution} onChange={ev => onUpdate({ resolution: Number(ev.target.value) })}>
            <option value={720}>720p</option>
            <option value={1080}>1080p</option>
            <option value={1440}>1440p</option>
          </select>
        </div>
        <div className="row">
          <label>FPS</label>
          <select value={e.fps} onChange={ev => onUpdate({ fps: Number(ev.target.value) })}>
            <option value={24}>24</option>
            <option value={30}>30</option>
            <option value={60}>60</option>
          </select>
        </div>
      </div>

      <div className="panel">
        <h4>Legendas queimadas</h4>
        <label className="check">
          <input type="checkbox" checked={e.burn_subs} onChange={ev => onUpdate({ burn_subs: ev.target.checked })} />
          Queimar legendas no vídeo
        </label>
        <div className="row">
          <label>Estilo</label>
          <select value={e.sub_style} onChange={ev => onUpdate({ sub_style: ev.target.value as any })}>
            <option value="tiktok">TikTok (caixa preta)</option>
            <option value="classic">Clássico (sombra)</option>
            <option value="minimal">Minimal (contorno)</option>
          </select>
        </div>
      </div>

      <div className="panel">
        <h4>Qualidade</h4>
        <div className="row">
          <label>CRF (menor = melhor)</label>
          <input type="number" min={14} max={28} value={e.crf} onChange={ev => onUpdate({ crf: Number(ev.target.value) })} />
        </div>
        <div className="row">
          <label>Preset</label>
          <select value={e.preset} onChange={ev => onUpdate({ preset: ev.target.value })}>
            <option value="ultrafast">ultrafast</option>
            <option value="veryfast">veryfast</option>
            <option value="medium">medium</option>
            <option value="slow">slow</option>
          </select>
        </div>
      </div>

      <div className="panel summary">
        <div>Duração estimada: <b>{format(outDur)}</b> ({format(project.duration)} original)</div>
        <div>Tempo cortado: <b>{saved.toFixed(0)}%</b></div>
        <button className="primary big" onClick={onExport} disabled={busy || enabled.length === 0}>
          {busy ? "Exportando…" : "Exportar agora"}
        </button>
        {project.last_export_path && (
          <a className="download" href={api.exportUrl(project.id)} download>
            ⬇ Baixar último export
          </a>
        )}
      </div>
    </div>
  );
}

function format(s: number) {
  if (!isFinite(s)) return "0:00";
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, "0")}`;
}
