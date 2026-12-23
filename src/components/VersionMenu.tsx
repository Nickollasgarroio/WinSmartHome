import { useState } from "react";
import { ArrowLeft, Download, History, RefreshCw } from "lucide-react";
import { getLang, t } from "../lib/i18n";
import { checkUpdate, hasUpdate, installUpdate, isBusy, listVersions, PublishedVersion, stateText, useUpdate } from "../lib/update";

/** Versão instalada no rodapé do menu, com atualizar, verificar e outras versões. */
export function VersionMenu() {
  const st = useUpdate();
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<PublishedVersion[] | "loading" | null>(null);
  const [error, setError] = useState("");
  if (!st) return null;
  const update = hasUpdate(st);
  const busy = isBusy(st);

  const close = () => { setOpen(false); setList(null); setError(""); };
  const install = (v?: string) => { setError(""); installUpdate(v).then(close, (e) => setError(String(e))); };
  function versions() {
    setError("");
    setList("loading");
    listVersions().then(setList, (e) => { setList(null); setError(t("upd.versionsFail", { error: String(e) })); });
  }

  return (
    <div className="ver" onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
      <button className={`ver-btn ${update ? "new" : ""}`} aria-expanded={open} title={stateText(st) || t("upd.version", { version: st.current })} onClick={() => (open ? close() : setOpen(true))}>
        <b>v{st.current}</b>
        {update && <span>{st.state === "downloading" ? `${st.pct}%` : t("upd.updateTo", { version: st.version! })}</span>}
      </button>
      {open && (
        <>
          <div className="menu-bg" onClick={close} />
          <div className="menu ver-menu">
            {list ? (
              <>
                <button onClick={() => setList(null)}><ArrowLeft size={16} /> {t("upd.others")}</button>
                <div className="ver-list">
                  {list === "loading" && <small>{t("upd.loading")}</small>}
                  {Array.isArray(list) && !list.length && <small>{t("upd.none")}</small>}
                  {Array.isArray(list) && list.map((v) => (
                    <button key={v.version} disabled={busy || v.version === st.current} title={v.notes} onClick={() => install(v.version)}>
                      <b>v{v.version}</b>
                      <span>{v.version === st.current ? t("upd.installed") : v.date && new Date(v.date).toLocaleDateString(getLang())}</span>
                    </button>
                  ))}
                </div>
                <small>{t("upd.olderHint")}</small>
              </>
            ) : (
              <>
                <small>{t("upd.installedVersion", { version: st.current })}</small>
                {update && <button className="hot" disabled={busy} onClick={() => install()}><Download size={16} /> {t("upd.updateTo", { version: st.version! })}</button>}
                <button disabled={busy} onClick={checkUpdate}><RefreshCw size={16} className={st.state === "checking" ? "spin" : ""} /> {t("upd.check")}</button>
                <button onClick={versions}><History size={16} /> {t("upd.others")}</button>
                {stateText(st) && !update && <small>{stateText(st)}</small>}
                {st.state === "ready" && <small>{stateText(st)}</small>}
                {st.dev && <small>{t("rs.updDev")}</small>}
              </>
            )}
            {error && <small className="ver-err" role="alert">{error}</small>}
          </div>
        </>
      )}
    </div>
  );
}
