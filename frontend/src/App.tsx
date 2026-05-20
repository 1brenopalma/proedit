import { useEffect, useState } from "react";
import { api } from "./api";
import type { Project } from "./types";
import { Home } from "./components/Home";
import { Editor } from "./components/Editor";

export default function App() {
  const [route, setRoute] = useState<{ view: "home" } | { view: "editor"; id: string }>({ view: "home" });

  // simple hash router
  useEffect(() => {
    const sync = () => {
      const h = location.hash.slice(1);
      const m = h.match(/^\/p\/([a-z0-9]+)/i);
      if (m) setRoute({ view: "editor", id: m[1] });
      else setRoute({ view: "home" });
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  return (
    <div className="app">
      <header className="app-header">
        <div className="brand" onClick={() => (location.hash = "")}>
          <span className="logo">▶</span> ProEdit
          <span className="tag">edição automática para influenciadores</span>
        </div>
      </header>
      {route.view === "home" ? (
        <Home onOpen={(p) => (location.hash = `/p/${p.id}`)} />
      ) : (
        <Editor projectId={route.id} onBack={() => (location.hash = "")} />
      )}
    </div>
  );
}
