import { RefreshCw } from "lucide-react";
import { AppConfig } from "../lib/api";
import { t } from "../lib/i18n";
import { checkUpdate, isBusy, stateText, useUpdate } from "../lib/update";

/** Opção de atualização automática pelo GitHub e verificação manual (Configurações > Geral). */
export function UpdateSettings({ cfg, setCfg }: { cfg: AppConfig; setCfg: (c: AppConfig) => void }) {
  const st = useUpdate();
  return (
    <>
      <label className="check">
        <input type="checkbox" checked={cfg.auto_update} onChange={(e) => setCfg({ ...cfg, auto_update: e.target.checked })} />
        <RefreshCw size={15} /> {t("upd.auto")}
      </label>
      <p className="hint">
        {t("upd.version", { version: st?.current ?? "" })}{st && stateText(st) ? ` · ${stateText(st)}` : ""}{" "}
        <button className="btn ghost" disabled={!st || isBusy(st)} onClick={checkUpdate}>{t("upd.checkNow")}</button>
      </p>
    </>
  );
}
