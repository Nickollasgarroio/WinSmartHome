import { useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Copy, FolderOpen, Trash2 } from "lucide-react";
import { api, LogEntry } from "../lib/api";
import { t } from "../lib/i18n";

const LEVELS = ["debug", "info", "warn", "error"] as const;
const LABEL = { debug: "console.debug", info: "console.info", warn: "console.warn", error: "console.error" };

/** Console: tudo que o app registra (voz, Tuya, downloads, interface), em tempo real. */
export function Console() {
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [minLevel, setMinLevel] = useState<(typeof LEVELS)[number]>("info");
  const [source, setSource] = useState("");
  const [follow, setFollow] = useState(true);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.getLogs().then(setEntries);
    const un = listen<LogEntry>("log", (e) => setEntries((xs) => [...xs.slice(-1999), e.payload]));
    return () => { un.then((f) => f()); };
  }, []);

  const sources = useMemo(() => [...new Set(entries.map((e) => e.source))].sort(), [entries]);
  const shown = entries.filter((e) => LEVELS.indexOf(e.level) >= LEVELS.indexOf(minLevel) && (!source || e.source === source));
  const errors = entries.filter((e) => e.level === "error").length;

  useEffect(() => {
    if (follow) endRef.current?.scrollIntoView({ block: "end" });
  }, [shown.length, follow]);

  const fmt = (e: LogEntry) => `${new Date(e.ts).toLocaleTimeString()} [${e.level.toUpperCase()}] ${e.source}: ${e.msg}`;

  return (
    <section className="console">
      <div className="toolbar">
        <div className="tabs small">
          {LEVELS.map((l) => (
            <button key={l} className={minLevel === l ? "active" : ""} onClick={() => setMinLevel(l)}>{t(LABEL[l])}{l === "error" && errors ? ` (${errors})` : ""}</button>
          ))}
        </div>
        <select value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">{t("console.allSources")}</option>
          {sources.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <label className="check-inline"><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> {t("console.follow")}</label>
        <span className="count" />
        <button className="btn ghost" title={t("common.copy")} onClick={() => navigator.clipboard.writeText(shown.map(fmt).join("\n"))}><Copy size={15} /></button>
        <button className="btn ghost" title={t("console.openFolder")} onClick={() => api.openLogsFolder()}><FolderOpen size={15} /></button>
        <button className="btn ghost" title={t("common.clear")} onClick={() => { api.clearLogs(); setEntries([]); }}><Trash2 size={15} /></button>
      </div>
      <div className="log-view">
        {!shown.length && <div className="empty">{t("console.empty")}</div>}
        {shown.map((e, i) => (
          <div key={i} className={`log-line ${e.level}`}>
            <time>{new Date(e.ts).toLocaleTimeString()}</time>
            <span className="lvl">{e.level}</span>
            <span className="src">{e.source}</span>
            <span className="msg">{e.msg}</span>
          </div>
        ))}
        <div ref={endRef} />
      </div>
    </section>
  );
}
