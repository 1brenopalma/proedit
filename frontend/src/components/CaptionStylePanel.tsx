import type { CaptionStyle, Project } from "../types";

interface Props {
  project: Project;
  onPatch: (patch: Partial<CaptionStyle>) => void;
  onResetCaptionPositions: () => void;
}

const FONT_OPTIONS = [
  "Arial Black",
  "Arial",
  "Impact",
  "Helvetica",
  "Verdana",
  "Tahoma",
  "Georgia",
  "Times New Roman",
  "Courier New",
];

interface Preset { label: string; hint: string; style: Partial<CaptionStyle> }
const PRESETS: Preset[] = [
  {
    label: "TikTok", hint: "Caixa preta + branco bold",
    style: {
      font_family: "Arial Black", font_size: 86, bold: true, italic: false,
      color: "#FFFFFF", outline_color: "#000000", outline_width: 0,
      shadow_color: "#000000", shadow_offset: 0,
      bg_color: "#000000", bg_alpha: 0.85, letter_spacing: 0,
    },
  },
  {
    label: "Clássico", hint: "Branco com sombra preta",
    style: {
      font_family: "Arial", font_size: 76, bold: true,
      color: "#FFFFFF", outline_color: "#000000", outline_width: 0,
      shadow_color: "#000000", shadow_offset: 3,
      bg_color: "#000000", bg_alpha: 0, letter_spacing: 0,
    },
  },
  {
    label: "Outline", hint: "Branco com contorno preto grosso",
    style: {
      font_family: "Arial Black", font_size: 80, bold: true,
      color: "#FFFFFF", outline_color: "#000000", outline_width: 5,
      shadow_color: "#000000", shadow_offset: 0,
      bg_color: "#000000", bg_alpha: 0, letter_spacing: 0,
    },
  },
  {
    label: "Neon", hint: "Amarelo com contorno escuro",
    style: {
      font_family: "Arial Black", font_size: 90, bold: true,
      color: "#FFE600", outline_color: "#1a1a2e", outline_width: 5,
      shadow_color: "#000000", shadow_offset: 4,
      bg_color: "#000000", bg_alpha: 0, letter_spacing: 0,
    },
  },
  {
    label: "Verde Reels", hint: "Verde sobre fundo preto",
    style: {
      font_family: "Arial Black", font_size: 86, bold: true,
      color: "#26ff8a", outline_color: "#000000", outline_width: 0,
      shadow_color: "#000000", shadow_offset: 0,
      bg_color: "#000000", bg_alpha: 0.85,
      letter_spacing: 0,
    },
  },
  {
    label: "Minimal", hint: "Texto fino, sem caixa",
    style: {
      font_family: "Arial", font_size: 60, bold: false,
      color: "#FFFFFF", outline_color: "#000000", outline_width: 2,
      shadow_color: "#000000", shadow_offset: 0,
      bg_color: "#000000", bg_alpha: 0, letter_spacing: 0,
    },
  },
];

export function CaptionStylePanel({ project, onPatch, onResetCaptionPositions }: Props) {
  const cs = project.caption_style;

  function applyPreset(p: Preset) {
    onPatch(p.style);
  }

  return (
    <div className="caption-style-panel">
      <div className="panel">
        <h4>Presets</h4>
        <div className="presets vert">
          {PRESETS.map(p => (
            <button
              key={p.label}
              className="preset wide"
              onClick={() => applyPreset(p)}
            >
              <div className="strong">{p.label}</div>
              <div className="muted small">{p.hint}</div>
            </button>
          ))}
        </div>
      </div>

      <div className="panel">
        <h4>Tipografia</h4>
        <div className="row">
          <label>Fonte</label>
          <select value={cs.font_family} onChange={e => onPatch({ font_family: e.target.value })}>
            {FONT_OPTIONS.map(f => <option key={f} value={f}>{f}</option>)}
          </select>
        </div>
        <div className="row">
          <label>Tamanho (px)</label>
          <input type="range" min={32} max={160} step={2} value={cs.font_size}
            onChange={e => onPatch({ font_size: Number(e.target.value) })} />
          <span className="muted small mono">{cs.font_size}</span>
        </div>
        <div className="row">
          <label>Espaçamento</label>
          <input type="range" min={-3} max={12} step={0.5} value={cs.letter_spacing}
            onChange={e => onPatch({ letter_spacing: Number(e.target.value) })} />
          <span className="muted small mono">{cs.letter_spacing.toFixed(1)}</span>
        </div>
        <div className="row gap">
          <label className="check">
            <input type="checkbox" checked={cs.bold} onChange={e => onPatch({ bold: e.target.checked })} />
            Bold
          </label>
          <label className="check">
            <input type="checkbox" checked={cs.italic} onChange={e => onPatch({ italic: e.target.checked })} />
            Itálico
          </label>
        </div>
      </div>

      <div className="panel">
        <h4>Cor do texto</h4>
        <div className="row">
          <label>Cor</label>
          <ColorInput value={cs.color} onChange={c => onPatch({ color: c })} />
        </div>
      </div>

      <div className="panel">
        <h4>Contorno</h4>
        <div className="row">
          <label>Espessura</label>
          <input type="range" min={0} max={10} step={0.5} value={cs.outline_width}
            onChange={e => onPatch({ outline_width: Number(e.target.value) })} />
          <span className="muted small mono">{cs.outline_width.toFixed(1)}</span>
        </div>
        <div className="row">
          <label>Cor</label>
          <ColorInput value={cs.outline_color} onChange={c => onPatch({ outline_color: c })} />
        </div>
      </div>

      <div className="panel">
        <h4>Sombra</h4>
        <div className="row">
          <label>Deslocamento</label>
          <input type="range" min={0} max={10} step={0.5} value={cs.shadow_offset}
            onChange={e => onPatch({ shadow_offset: Number(e.target.value) })} />
          <span className="muted small mono">{cs.shadow_offset.toFixed(1)}</span>
        </div>
        <div className="row">
          <label>Cor</label>
          <ColorInput value={cs.shadow_color} onChange={c => onPatch({ shadow_color: c })} />
        </div>
      </div>

      <div className="panel">
        <h4>Caixa de fundo</h4>
        <div className="row">
          <label>Opacidade</label>
          <input type="range" min={0} max={1} step={0.05} value={cs.bg_alpha}
            onChange={e => onPatch({ bg_alpha: Number(e.target.value) })} />
          <span className="muted small mono">{Math.round(cs.bg_alpha * 100)}%</span>
        </div>
        <div className="row">
          <label>Cor</label>
          <ColorInput value={cs.bg_color} onChange={c => onPatch({ bg_color: c })} />
        </div>
      </div>

      <div className="panel">
        <h4>Posição padrão</h4>
        <div className="row">
          <label>Horizontal (cx)</label>
          <input type="range" min={0} max={1} step={0.01} value={cs.cx}
            onChange={e => onPatch({ cx: Number(e.target.value) })} />
          <span className="muted small mono">{cs.cx.toFixed(2)}</span>
        </div>
        <div className="row">
          <label>Vertical (cy)</label>
          <input type="range" min={0} max={1} step={0.01} value={cs.cy}
            onChange={e => onPatch({ cy: Number(e.target.value) })} />
          <span className="muted small mono">{cs.cy.toFixed(2)}</span>
        </div>
        <button onClick={onResetCaptionPositions}>Aplicar posição em todas as legendas</button>
        <div className="muted small">Reseta o cx/cy individual de cada legenda pra esse padrão.</div>
      </div>
    </div>
  );
}

function ColorInput({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="color-input">
      <input type="color" value={value} onChange={e => onChange(e.target.value)} />
      <input
        type="text"
        value={value.toUpperCase()}
        onChange={e => {
          const v = e.target.value.startsWith("#") ? e.target.value : "#" + e.target.value;
          if (/^#[0-9a-fA-F]{6}$/.test(v)) onChange(v);
        }}
        className="mono"
      />
    </div>
  );
}
