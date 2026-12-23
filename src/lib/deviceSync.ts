/**
 * Estado dos aparelhos na aba Casa: comandos com resposta imediata na tela e leitura
 * periódica para captar mudanças feitas fora do app (Alexa, Google Home, Smart Life...).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api, commandedAt, Device, DeviceSpec, DeviceStatus, isOn } from "./api";
import { buildCommands, Caps, capsOf, Command, getSpec, Intent } from "./devices";
import { t } from "./i18n";
import { log } from "./logger";

export type SetDevices = (f: (d: Device[]) => Device[]) => void;

/** Cada leitura da Tuya é uma chamada da cota da conta: mais espaçada sem foco, parada com a janela oculta. */
const FOCUSED_MS = 15_000;
const UNFOCUSED_MS = 120_000;
/** A LG limita mais as consultas. */
const LG_MS = 60_000;
/** Depois de um comando a nuvem ainda pode devolver o estado antigo por alguns segundos. */
const HOLD_MS = 6_000;

const mergeStatus = (old: DeviceStatus[], fresh: DeviceStatus[]) => {
  const codes = new Set(fresh.map((s) => s.code));
  return [...old.filter((s) => !codes.has(s.code)), ...fresh];
};
const key = (d: Device) => JSON.stringify([d.online, d.name, [...d.status].sort((a, b) => a.code.localeCompare(b.code))]);

/** Lê os aparelhos enquanto a tela estiver montada e aplica só o que mudou. */
export function useDeviceSync(setDevices: SetDevices) {
  const set = useRef(setDevices);
  set.current = setDevices;
  useEffect(() => {
    let alive = true;
    let busy = false;
    let failing = false;
    let last = Date.now();
    let lastLg = Date.now();
    const visible = async () => {
      const w = getCurrentWindow();
      return document.visibilityState === "visible" && (await w.isVisible()) && !(await w.isMinimized());
    };
    const check = async () => {
      const start = Date.now();
      if (busy || start - last < (document.hasFocus() ? FOCUSED_MS : UNFOCUSED_MS)) return;
      busy = true;
      try {
        if (!(await visible())) return;
        last = start;
        const withLg = start - lastLg >= LG_MS;
        if (withLg) lastLg = start;
        const fresh = new Map((await api.listDevices(withLg)).map((d) => [d.id, d]));
        if (failing) log("info", "home", "Device sync recovered");
        failing = false;
        if (!alive) return;
        set.current((all) => {
          let changed = false;
          const next = all.map((d) => {
            const f = fresh.get(d.id);
            if (!f || (commandedAt.get(d.id) ?? 0) > start - HOLD_MS) return d;
            const merged = { ...f, status: mergeStatus(d.status, f.status) };
            if (key(merged) === key(d)) return d;
            changed = true;
            log("info", "home", `"${d.name}" changed outside the page (${merged.online ? (isOn(merged) ? "on" : "off") : "offline"})`);
            return merged;
          });
          return changed ? next : all;
        });
      } catch (e) {
        if (!failing) log("warn", "home", `Device sync failed: ${e}`);
        failing = true;
      } finally {
        busy = false;
      }
    };
    log("info", "home", "Device sync started");
    const timer = setInterval(check, 3000);
    window.addEventListener("focus", check);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("focus", check);
      log("info", "home", "Device sync stopped");
    };
  }, []);
}

/** Capacidades de cada aparelho; antes de a especificação chegar, deduzidas do status. */
export function useCaps(devices: Device[]): Map<string, Caps> {
  const [specs, setSpecs] = useState<Map<string, DeviceSpec | null>>(new Map());
  const ids = devices.map((d) => d.id).join();
  useEffect(() => {
    let alive = true;
    devices.forEach((d) => getSpec(d).then((s) => { if (alive && s) setSpecs((m) => (m.get(d.id) === s ? m : new Map(m).set(d.id, s))); }));
    return () => { alive = false; };
  }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(() => new Map(devices.map((d) => [d.id, capsOf(d, specs.get(d.id) ?? null)])), [devices, specs]);
}

const applyCommands = (d: Device, cmds: Command[]): Device => ({ ...d, status: mergeStatus(d.status, cmds) });

/** Comandos com atualização imediata e volta ao estado anterior se falharem. */
export function useDeviceControl(setDevices: SetDevices) {
  // Estado de antes de o usuário começar a arrastar um controle
  const bases = useRef(new Map<string, Device>());
  const patch = (id: string, status: DeviceStatus[]) => setDevices((all) => all.map((x) => (x.id === id ? { ...x, status } : x)));

  /** Mostra o resultado na tela sem enviar nada (controle sendo arrastado). */
  function preview(d: Device, caps: Caps, intent: Intent) {
    const base = bases.current.get(d.id) ?? d;
    bases.current.set(d.id, base);
    commandedAt.set(d.id, Date.now());
    patch(d.id, applyCommands(base, buildCommands(base, caps, intent)).status);
  }

  /** Envia o comando. Lança o erro depois de desfazer a mudança na tela. */
  async function send(d: Device, caps: Caps, intent: Intent) {
    const base = bases.current.get(d.id) ?? d;
    bases.current.delete(d.id);
    const cmds = buildCommands(base, caps, intent);
    if (!cmds.length) throw new Error(t("cmd.unsupported"));
    log("info", "home", `Command to "${d.name}": ${JSON.stringify(intent)}`);
    patch(d.id, applyCommands(base, cmds).status);
    try {
      await api.sendCommands(d.id, cmds);
      log("info", "home", `Command to "${d.name}" done`);
    } catch (e) {
      log("error", "home", `Command to "${d.name}" failed: ${e}`);
      patch(d.id, base.status);
      throw e;
    }
  }

  const pending = (id: string) => bases.current.has(id);
  return { preview, send, pending };
}
