import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { t } from "../lib/i18n";
import { hasUpdate, installUpdate, isBusy, stateText, useUpdate } from "../lib/update";

/** Aviso no topo quando há versão nova: novidades, "Depois" e "Atualizar". */
export function UpdateBanner() {
  const st = useUpdate();
  const [later, setLater] = useState("");
  const [error, setError] = useState("");
  if (!st || !hasUpdate(st) || later === st.version) return null;
  const busy = isBusy(st);
  const notes = (st.notes ?? "").split("\n").map((l) => l.replace(/^[-*]\s*/, "").trim()).filter(Boolean).join(" · ");
  return (
    <div className="upd-banner" role="status">
      {busy ? <Loader2 className="spin" size={18} /> : <Download size={18} />}
      <div>
        <b>{busy ? stateText(st) : t("upd.isAvailable", { version: st.version! })}</b>
        {(error || notes) && <small title={error || notes}>{error || notes}</small>}
      </div>
      <button className="upd-later" onClick={() => setLater(st.version!)}>{t("upd.later")}</button>
      {!busy && <button className="btn primary" onClick={() => installUpdate().then(() => setError(""), (e) => setError(String(e)))}>{t("upd.update")}</button>}
    </div>
  );
}
