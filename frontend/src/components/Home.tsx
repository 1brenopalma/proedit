import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { Project } from "../types";

export function Home({ onOpen }: { onOpen: (p: Project) => void }) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.list().then(setProjects).catch(e => setError(String(e)));
  }, []);

  async function handleFile(file: File) {
    setError(null);
    setUploading(true);
    setProgress(0);
    try {
      const p = await api.upload(file, setProgress);
      // Auto-start analysis
      const p2 = await api.analyze(p.id);
      onOpen(p2);
    } catch (e: any) {
      setError(String(e.message || e));
    } finally {
      setUploading(false);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm("Deletar projeto?")) return;
    await api.delete(id);
    setProjects(await api.list());
  }

  return (
    <div className="home">
      <div className="upload-card">
        <h2>Novo projeto</h2>
        <p className="muted">Faça upload de um vídeo do influenciador. O ProEdit corta pausas, gera legendas e adiciona zooms automaticamente.</p>
        <div
          className="dropzone"
          onClick={() => inputRef.current?.click()}
          onDragOver={e => { e.preventDefault(); e.currentTarget.classList.add("dragover"); }}
          onDragLeave={e => e.currentTarget.classList.remove("dragover")}
          onDrop={e => {
            e.preventDefault();
            e.currentTarget.classList.remove("dragover");
            const f = e.dataTransfer.files?.[0];
            if (f) handleFile(f);
          }}
        >
          {uploading ? (
            <div className="upload-progress">
              <div>Enviando… {Math.round(progress * 100)}%</div>
              <div className="progress"><div className="bar" style={{ width: `${progress * 100}%` }} /></div>
            </div>
          ) : (
            <>
              <div className="dropzone-icon">⬆</div>
              <div>Arraste o vídeo aqui ou clique para escolher</div>
              <div className="muted small">MP4, MOV, MKV, WebM</div>
            </>
          )}
          <input
            ref={inputRef}
            type="file"
            accept="video/*"
            hidden
            onChange={e => { const f = e.target.files?.[0]; if (f) handleFile(f); }}
          />
        </div>
        {error && <div className="error">{error}</div>}
      </div>

      <div className="projects">
        <h3>Projetos recentes</h3>
        {projects.length === 0 && <div className="muted">Nenhum projeto ainda.</div>}
        <ul className="project-list">
          {projects.map(p => (
            <li key={p.id} className="project-item" onClick={() => onOpen(p)}>
              <div className="thumb">▶</div>
              <div className="meta">
                <div className="name">{p.name}</div>
                <div className="muted small">
                  {p.status === "ready" ? "Pronto" : p.status === "analyzing" ? `Analisando (${Math.round(p.progress*100)}%)` : p.status === "rendering" ? `Exportando (${Math.round(p.progress*100)}%)` : p.status === "error" ? `Erro: ${p.error}` : "Novo"}
                  {p.duration > 0 && ` · ${formatDur(p.duration)}`}
                </div>
              </div>
              <button className="ghost danger" onClick={e => { e.stopPropagation(); handleDelete(p.id); }}>×</button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function formatDur(s: number) {
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return `${m}:${String(r).padStart(2, "0")}`;
}
