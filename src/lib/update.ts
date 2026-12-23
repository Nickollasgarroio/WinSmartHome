/** Estado do atualizador (updater.rs) e as ações da interface. */
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { t } from "./i18n";
import { log } from "./logger";

export type UpdateStatus = {
  state: "idle" | "checking" | "available" | "downloading" | "ready" | "installing" | "uptodate" | "error";
  current: string;
  version: string | null;
  notes: string | null;
  dev: boolean;
  pct: number;
  error: string | null;
  last_check: number | null;
};
export type PublishedVersion = { version: string; date: string; notes: string };

export function useUpdate(): UpdateStatus | null {
  const [st, setSt] = useState<UpdateStatus | null>(null);
  useEffect(() => {
    const off = listen<UpdateStatus>("update", (e) => setSt(e.payload));
    invoke<UpdateStatus>("update_status").then(setSt).catch(() => {});
    return () => { off.then((f) => f()); };
  }, []);
  return st;
}

export const isBusy = (st: UpdateStatus) => ["checking", "downloading", "installing"].includes(st.state);
export const hasUpdate = (st: UpdateStatus) => !!st.version && ["available", "downloading", "ready", "installing"].includes(st.state);
export const stateText = (st: UpdateStatus) => t(`upd.state.${st.state}`, { version: st.version ?? "", pct: st.pct, error: st.error ?? "" });

export function checkUpdate() {
  log("info", "update", "Manual update check clicked");
  invoke("update_check_now").catch((e) => log("error", "update", `Manual update check failed: ${e}`));
}

/** Instala agora a versão mais nova ou a escolhida. Lança o erro já traduzido. */
export async function installUpdate(version?: string) {
  log("info", "update", version ? `Install of version ${version} clicked` : "Update now clicked");
  try {
    await invoke("update_install", { version: version ?? null });
  } catch (e) {
    log("error", "update", `Install request failed: ${e}`);
    throw e;
  }
}

export const listVersions = () => invoke<PublishedVersion[]>("update_versions");
