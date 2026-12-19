import { useEffect, useState } from "react";
import { Download, Trash2 } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

type Status = { installed: boolean; running: boolean; models: { name: string; size: number }[] };

/** Modelos com bom português e tamanho viável para PC doméstico. */
export const OLLAMA_MODELS = [
  { id: "qwen2.5:1.5b", label: "Qwen 2.5 1.5B", size: "1 GB", ram: "4 GB", note: "mínimo, PCs fracos" },
  { id: "llama3.2:3b", label: "Llama 3.2 3B", size: "2 GB", ram: "8 GB", note: "leve e rápido" },
  { id: "qwen2.5:3b", label: "Qwen 2.5 3B", size: "1,9 GB", ram: "8 GB", note: "leve, bom em português" },
  { id: "gemma3:4b", label: "Gemma 3 4B", size: "3,3 GB", ram: "8 GB", note: "equilibrado" },
  { id: "qwen3:4b", label: "Qwen 3 4B", size: "2,5 GB", ram: "8 GB", note: "equilibrado, recomendado" },
  { id: "qwen2.5:7b", label: "Qwen 2.5 7B", size: "4,7 GB", ram: "16 GB", note: "mais preciso" },
  { id: "qwen3:8b", label: "Qwen 3 8B", size: "5,2 GB", ram: "16 GB", note: "mais preciso" },
  { id: "llama3.1:8b", label: "Llama 3.1 8B", size: "4,9 GB", ram: "16 GB", note: "mais preciso" },
  { id: "gemma3:12b", label: "Gemma 3 12B", size: "8,1 GB", ram: "24 GB", note: "pesado, só com GPU boa" },
];

const gb = (b: number) => `${(b / 1e9).toFixed(1).replace(".", ",")} GB`;
const err = (e: unknown) => String(e);

export function OllamaManager({ model, setModel }: { model: string; setModel: (m: string) => void }) {
  const [st, setSt] = useState<Status | null>(null);
  const [pick, setPick] = useState(OLLAMA_MODELS[4].id);
  const [busy, setBusy] = useState<string | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const [msg, setMsg] = useState("");

  const refresh = () => invoke<Status>("ollama_status").then(setSt).catch(() => setSt(null));
  useEffect(() => {
    refresh();
    const un = [
      listen<{ status: string; pct: number }>("ollama-pull", (e) => { setPct(e.payload.pct); setMsg(e.payload.status); }),
      listen<{ stage: string; pct: number }>("voice-install", (e) => { if (e.payload.stage === "Ollama") setPct(e.payload.pct); }),
    ];
    return () => { un.forEach((p) => p.then((f) => f())); };
  }, []);

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label); setPct(null); setMsg("");
    try { await fn(); setMsg(""); } catch (e) { setMsg(err(e)); }
    setBusy(null); setPct(null);
    refresh();
  };

  const installed = new Set(st?.models.map((m) => m.name) ?? []);
  const has = (id: string) => installed.has(id) || installed.has(`${id}:latest`);

  if (!st) return <p className="hint">Verificando o Ollama…</p>;

  return (
    <>
      {!st.installed ? (
        <>
          <p>O Ollama não está instalado. O app baixa o instalador oficial (~1 GB) e instala sem janelas.</p>
          <button className="btn primary" disabled={!!busy} onClick={() => run("install", () => invoke("ollama_install"))}>
            <Download size={16} /> {busy === "install" ? "Instalando…" : "Instalar Ollama"}
          </button>
        </>
      ) : (
        <>
          <p className="hint">Ollama {st.running ? "em execução" : "parado"}. Ele libera o modelo da memória após 5 minutos sem uso.</p>
          {!st.running && <button className="btn" disabled={!!busy} onClick={() => run("start", () => invoke("ollama_start"))}>Iniciar Ollama</button>}

          <label>Baixar modelo
            <select value={pick} onChange={(e) => setPick(e.target.value)} disabled={!!busy}>
              {OLLAMA_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} · {m.size} · RAM {m.ram} · {m.note}{has(m.id) ? " (instalado)" : ""}
                </option>
              ))}
            </select>
          </label>
          <div className="actions">
            <button className="btn primary" disabled={!!busy || has(pick)} onClick={() => run("pull", async () => { await invoke("ollama_pull", { model: pick }); if (!model) setModel(pick); })}>
              <Download size={16} /> {busy === "pull" ? "Baixando…" : has(pick) ? "Já instalado" : "Instalar modelo"}
            </button>
          </div>

          <h4>Modelos instalados</h4>
          {st.models.length === 0 && <p className="hint">Nenhum modelo instalado.</p>}
          {st.models.map((m) => (
            <div key={m.name} className="ok-line">
              <label className="check">
                <input type="radio" name="ollama-model" checked={model === m.name || model + ":latest" === m.name} onChange={() => setModel(m.name)} />
                {m.name} · {gb(m.size)}
              </label>
              <button className="btn ghost" disabled={!!busy} title="Remover modelo"
                onClick={() => confirm(`Remover o modelo ${m.name}?`) && run("del", async () => { await invoke("ollama_delete", { model: m.name }); if (model === m.name) setModel(""); })}>
                <Trash2 size={16} />
              </button>
            </div>
          ))}

          <div className="actions">
            <button className="btn ghost" disabled={!!busy}
              onClick={() => {
                if (!confirm("Desinstalar o Ollama deste PC?")) return;
                const models = confirm("Apagar também os modelos baixados? (Cancelar mantém os modelos)");
                run("uninstall", async () => { await invoke("ollama_uninstall", { removeModels: models }); setModel(""); });
              }}>
              <Trash2 size={16} /> {busy === "uninstall" ? "Desinstalando…" : "Desinstalar Ollama"}
            </button>
          </div>
        </>
      )}
      {busy && <div className="progress"><i style={{ width: `${pct ?? 5}%` }} /></div>}
      {msg && <p className="hint">{msg}</p>}
    </>
  );
}
