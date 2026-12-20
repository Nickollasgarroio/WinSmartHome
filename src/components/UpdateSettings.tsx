import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { RefreshCw } from "lucide-react";
import { AppConfig } from "../lib/api";
import { t } from "../lib/i18n";
import { log } from "../lib/logger";

/** Estado do atualizador vindo do Rust (updater.rs). */
type UpdateStatus = {
  state: "idle" | "checking" | "available" | "downloading" | "ready" | "installing" | "uptodate" | "error";
  current: string;
  version: string | null;
  pct: number;
  error: string | null;
  last_check: number | null;
};

/** Opção de atualização automática pelo GitHub e verificação manual (Configurações > Geral). */
export function UpdateSettings({ cfg, setCfg }: { cfg: AppConfig; setCfg: (c: AppConfig) => void }) {
  const [st, setSt] = useState<UpdateStatus | null>(null);

  useEffect(() => {
    invoke<UpdateStatus>("update_status").then(setSt).catch(() => {});
    const off = listen<UpdateStatus>("update", (e) => setSt(e.payload));
    return () => { off.then((f) => f()); };
  }, []);

  const check = () => {
    log("info", "update", "Manual update check clicked");
    invoke("update_check_now").catch((e) => log("error", "update", `Manual update check failed: ${e}`));
  };

  const busy = st && ["checking", "downloading", "installing"].includes(st.state);
  const line = st && t(`upd.state.${st.state}`, { version: st.version ?? "", pct: String(st.pct), error: st.error ?? "" });

  return (
    <>
      <label className="check">
        <input type="checkbox" checked={cfg.auto_update} onChange={(e) => setCfg({ ...cfg, auto_update: e.target.checked })} />
        <RefreshCw size={15} /> {t("upd.auto")}
      </label>
      <p className="hint">
        {t("upd.version", { version: st?.current ?? "" })}{line ? ` · ${line}` : ""}{" "}
        <button className="btn ghost" disabled={!!busy} onClick={check}>{t("upd.checkNow")}</button>
      </p>
    </>
  );
}
