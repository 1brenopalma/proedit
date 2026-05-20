import type { Project } from "./types";

const BASE = "";

async function jsonOrThrow<T>(r: Response): Promise<T> {
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json();
}

export const api = {
  list: () => fetch(`${BASE}/api/projects`).then(r => jsonOrThrow<Project[]>(r)),
  get: (id: string) => fetch(`${BASE}/api/projects/${id}`).then(r => jsonOrThrow<Project>(r)),
  delete: (id: string) =>
    fetch(`${BASE}/api/projects/${id}`, { method: "DELETE" }).then(r => jsonOrThrow<{ ok: true }>(r)),
  upload: async (file: File, onProgress?: (frac: number) => void): Promise<Project> => {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const fd = new FormData();
      fd.append("file", file);
      xhr.open("POST", `${BASE}/api/projects`);
      xhr.upload.onprogress = e => {
        if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) resolve(JSON.parse(xhr.responseText));
        else reject(new Error(xhr.responseText || `HTTP ${xhr.status}`));
      };
      xhr.onerror = () => reject(new Error("Erro de rede"));
      xhr.send(fd);
    });
  },
  patch: (id: string, body: Partial<Project>) =>
    fetch(`${BASE}/api/projects/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(r => jsonOrThrow<Project>(r)),
  analyze: (id: string) =>
    fetch(`${BASE}/api/projects/${id}/analyze`, { method: "POST" }).then(r => jsonOrThrow<Project>(r)),
  render: (id: string) =>
    fetch(`${BASE}/api/projects/${id}/render`, { method: "POST" }).then(r => jsonOrThrow<Project>(r)),
  removeFillers: (id: string) =>
    fetch(`${BASE}/api/projects/${id}/actions/remove_fillers`, { method: "POST" }).then(r => jsonOrThrow<Project>(r)),
  autoZoom: (id: string, params: { mode?: string; amount?: number }) =>
    fetch(`${BASE}/api/projects/${id}/actions/auto_zoom`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    }).then(r => jsonOrThrow<Project>(r)),
  uploadOverlay: async (id: string, file: File): Promise<Project> => {
    const fd = new FormData();
    fd.append("file", file);
    const r = await fetch(`${BASE}/api/projects/${id}/overlays`, { method: "POST", body: fd });
    return jsonOrThrow<Project>(r);
  },
  deleteOverlay: (id: string, oid: string) =>
    fetch(`${BASE}/api/projects/${id}/overlays/${oid}`, { method: "DELETE" }).then(r => jsonOrThrow<Project>(r)),
  overlayUrl: (id: string, oid: string) => `${BASE}/api/projects/${id}/overlays/${oid}/file`,
  waveform: (id: string) =>
    fetch(`${BASE}/api/projects/${id}/waveform`).then(r => jsonOrThrow<{ peaks: number[] }>(r)),
  sourceUrl: (id: string) => `${BASE}/api/projects/${id}/source`,
  exportUrl: (id: string) => `${BASE}/api/projects/${id}/export`,
  openWS: (id: string) => {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    return new WebSocket(`${proto}://${location.host}/ws/projects/${id}`);
  },
};
