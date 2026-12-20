import { useEffect, useState } from "react";
import { Check, Download, Plus, Trash2, X } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getLang, t } from "../lib/i18n";

type Status = { installed: boolean; running: boolean; models: { name: string; size: number }[] };

/** Modelos com bom português e tamanho viável para PC doméstico. */
export const OLLAMA_MODELS = [
  { id: "qwen2.5:1.5b", label: "Qwen 2.5 1.5B", size: "1 GB", ram: "4 GB", note: "ollama.note.min" },
  { id: "llama3.2:3b", label: "Llama 3.2 3B", size: "2 GB", ram: "8 GB", note: "ollama.note.light" },
  { id: "qwen2.5:3b", label: "Qwen 2.5 3B", size: "1,9 GB", ram: "8 GB", note: "ollama.note.lightPt" },
  { id: "gemma3:4b", label: "Gemma 3 4B", size: "3,3 GB", ram: "8 GB", note: "ollama.note.balanced" },
  { id: "qwen3:4b", label: "Qwen 3 4B", size: "2,5 GB", ram: "8 GB", note: "ollama.note.recommended" },
  { id: "qwen2.5:7b", label: "Qwen 2.5 7B", size: "4,7 GB", ram: "16 GB", note: "mais preciso" },
  { id: "qwen3:8b", label: "Qwen 3 8B", size: "5,2 GB", ram: "16 GB", note: "mais preciso" },
  { id: "llama3.1:8b", label: "Llama 3.1 8B", size: "4,9 GB", ram: "16 GB", note: "mais preciso" },
  { id: "gemma3:12b", label: "Gemma 3 12B", size: "8,1 GB", ram: "24 GB", note: "ollama.note.heavy" },
];

const gb = (b: number) => `${(b / 1e9).toLocaleString(getLang(), { maximumFractionDigits: 1, minimumFractionDigits: 1 })} GB`;
const err = (e: unknown) => String(e);

export function OllamaManager({ model, setModel }: { model: string; setModel: (m: string) => void }) {
  const [st, setSt] = useState<Status | null>(null);
  const [pick, setPick] = useState("");
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const [msg, setMsg] = useState("");

  const [starting, setStarting] = useState(false);
  const refresh = () => invoke<Status>("ollama_status").then((x) => { setSt(x); return x; }).catch(() => { setSt(null); return null; });
  // Instalado mas parado (ex.: app recém-aberto): inicia sozinho antes de listar os modelos
  const startIfNeeded = async () => {
    const x = await refresh();
    if (!x?.installed || x.running) return;
    setStarting(true);
    try { await invoke("ollama_start"); } catch (e) { setMsg(err(e)); }
    setStarting(false);
    startIfNeeded();
  };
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

  if (!st) return <p className="hint">{t("ollama.checking")}</p>;

  return (
    <>
      {!st.installed ? (
        <>
          <p>{t("ollama.notInstalled")}</p>
          <button className="btn primary" disabled={!!busy} onClick={() => run("install", () => invoke("ollama_install"))}>
            <Download size={16} /> {busy === "install" ? t("ollama.installing") : t("ollama.install")}
          </button>
        </>
      ) : (
        <>
          <p className="hint">{t("ollama.status", { state: st.running ? t("ollama.running") : starting ? t("ollama.starting") : t("ollama.stopped") })}</p>
          {!st.running && !starting && <button className="btn" disabled={!!busy} onClick={() => run("start", () => invoke("ollama_start"))}>{t("ollama.start")}</button>}

          <div className="models-head">
            <h4>{t("ollama.models")}</h4>
            <button className="icon-btn" aria-label={t("ollama.addModel")} title={t("ollama.addModel")} disabled={!!busy} onClick={() => setAdding((a) => !a)}>
              {adding ? <X size={16} /> : <Plus size={16} />}
            </button>
          </div>

          {adding && (
            <div className="model-add">
              <select value={pick} onChange={(e) => setPick(e.target.value)} disabled={!!busy} autoFocus>
                <option value="" disabled>{t("ollama.pickModel")}</option>
                {OLLAMA_MODELS.map((m) => (
                  <option key={m.id} value={m.id} disabled={has(m.id)}>
                    {m.label} · {m.size} · RAM {m.ram} · {t(m.note)}{has(m.id) ? t("ollama.installedTag") : ""}
                  </option>
                ))}
              </select>
              <button className="btn primary" disabled={!!busy || !pick || has(pick)}
                onClick={() => run("pull", async () => { await invoke("ollama_pull", { model: pick }); if (!model) setModel(pick); setPick(""); setAdding(false); })}>
                <Download size={16} /> {busy === "pull" ? t("ollama.downloading") : t("ollama.installBtn")}
              </button>
            </div>
          )}

          {!st.running && <p className="hint">{starting ? t("ollama.loadingModels") : t("ollama.startToSee")}</p>}
          {st.running && st.models.length === 0 && <p className="hint">{t("ollama.noModels")}</p>}
          <div className="model-list">
            {st.models.map((m) => {
              const active = model === m.name || model + ":latest" === m.name;
              return (
                <div key={m.name} className={"model-row" + (active ? " active" : "")}>
                  <button className="model-pick" disabled={!!busy} onClick={() => setModel(active ? "" : m.name)} title={active ? t("ollama.disable") : t("ollama.useModel")}>
                    {active ? <Check size={16} /> : <span className="dot" />}
                    <span>{m.name}</span>
                    <small>{gb(m.size)}{active ? t("ollama.inUse") : ""}</small>
                  </button>
                  <button className="icon-btn" disabled={!!busy} aria-label={t("ollama.removeName", { name: m.name })} title={t("ollama.removeModel")}
                    onClick={() => confirm(t("ollama.confirmRemove", { name: m.name })) && run("del", async () => { await invoke("ollama_delete", { model: m.name }); if (active) setModel(""); })}>
                    <Trash2 size={16} />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="actions">
            <button className="btn ghost" disabled={!!busy}
              onClick={() => {
                if (!confirm(t("ollama.confirmUninstall"))) return;
                const models = confirm(t("ollama.confirmModels"));
                run("uninstall", async () => { await invoke("ollama_uninstall", { removeModels: models }); setModel(""); });
              }}>
              <Trash2 size={16} /> {busy === "uninstall" ? t("ollama.uninstalling") : t("ollama.uninstall")}
            </button>
          </div>
        </>
      )}
      {busy && pct !== null && <p className="hint">{t("ollama.progress", { pct })}</p>}
      {msg && <p className="hint">{msg}</p>}
    </>
  );
}
