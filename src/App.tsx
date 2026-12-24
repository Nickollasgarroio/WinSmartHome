import { invoke } from "@tauri-apps/api/core";
import { runScheduledAction, ScheduleAlert } from "./components/Schedule";
import type { ScheduleItem } from "./lib/schedule";
import { Check, CircleAlert, Loader2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Page, Sidebar } from "./components/Sidebar";
import { TitleBar } from "./components/TitleBar";
import { Assistant } from "./pages/Assistant";
import { Devices } from "./pages/Devices";
import { Settings } from "./pages/Settings";
import { Home } from "./pages/Home";
import { Console } from "./pages/Console";
import { Lists } from "./pages/Lists";
import { Routines } from "./pages/Routines";
import { startRoutineEngine } from "./lib/routines";
import { UpdateBanner } from "./components/UpdateBanner";
import { DevicePanel } from "./components/DevicePanel";
import { api, categoryLabel, Device, InstallProgress, isOn, isWallSwitch, Room, VoiceState } from "./lib/api";
import { log } from "./lib/logger";
import { roomLight } from "./lib/roomLight";
import { loadHouse } from "./lib/house";
import { t, useLang } from "./lib/i18n";

const TITLES: Record<Page, string> = { assistant: "nav.assistant", home: "nav.home", devices: "nav.devices", routines: "nav.routines", lists: "nav.lists", console: "nav.console", settings: "nav.settings" };

export default function App() {
  useLang();
  const [guided, setGuided] = useState(false);
  const [page, setPage] = useState<Page>("assistant");
  const [devices, setDevices] = useState<Device[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [focusSignal, setFocusSignal] = useState(0);
  const devicesRef = useRef<Device[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const roomsRef = useRef<Room[]>([]);
  const [pair, setPair] = useState<{ state: "running" | "success" | "error"; text: string } | null>(null);
  const [panel, setPanel] = useState<Device | null>(null);
  // Downloads do Ollama (instalador e modelos), exibidos no rodapé
  const [ollamaJob, setOllamaJob] = useState<{ text: string; pct: number } | null>(null);

  // Gatilhos de rotinas (horário, sol e sensores)
  useEffect(() => { startRoutineEngine(); }, []);

  // Imagens da aba Casa prontas antes de ela abrir
  useEffect(() => { loadHouse().catch(() => {}); }, []);

  // Deixa o modelo de IA carregado para o primeiro pedido não esperar a carga inicial
  useEffect(() => {
    const m = localStorage.ollamaModel;
    // No modo econômico o modelo só carrega no primeiro pedido
    if (m) api.getConfig().then((c) => { if (!c.economy_mode) return invoke("ollama_warm", { model: m }); }).catch(() => {});
  }, []);

  useEffect(() => {
    api.getConfig().then((c) => {
      if (!localStorage.setupDone && !c.tuya.access_id && !c.lg.token) {
        setGuided(true);
        setPage("settings");
      }
      roomsRef.current = c.rooms; setRooms(c.rooms); });
  }, []);

  const saveRooms = useCallback(async (r: Room[]) => {
    roomsRef.current = r;
    setRooms(r);
    try {
      const cfg = await api.getConfig();
      await api.saveConfig({ ...cfg, rooms: r });
    } catch (e) {
      log("error", "app", `Failed to save rooms: ${e}`);
    }
  }, []);
  const [voiceState, setVoiceState] = useState<VoiceState>("off");
  const [partial, setPartial] = useState("");
  const [install, setInstall] = useState<InstallProgress | null>(null);
  const [voiceError, setVoiceError] = useState<{ id: number; text: string } | null>(null);
  const [voiceCommand, setVoiceCommand] = useState<{ id: number; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await api.listDevices();
      devicesRef.current = d;
      setDevices(d);
      d.filter((x) => !categoryLabel(x.category)).forEach((x) => log("info", "tuya", `Unknown category "${x.category}" for "${x.name}" (${x.product_name}); wall switch: ${isWallSwitch(x)}, on: ${isOn(x)}, room light: ${Math.round(roomLight([x], new Map()).level * 100)}%`));
      // Contexto pro Whisper: palavras de comando + nomes dos dispositivos
      api.voiceSetHints(`Acenda, apague, ligue, desligue, abra, feche. ${d.map((x) => x.name).join(", ")}.`).catch(() => {});
      setError(null);
      setConnected(true);
      log("info", "tuya", `${d.length} devices loaded (${d.filter((x) => x.online).length} online)`);
      return d;
    } catch (e) {
      setError(String(e));
      setConnected(false);
      throw e;
    } finally {
      setLoading(false);
    }
  }, []);

  const ensureDevices = useCallback(async () => (devicesRef.current.length ? devicesRef.current : load()), [load]);

  useEffect(() => {
    // Na abertura o backend pode ainda não estar pronto: tenta de novo até conectar
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const connect = (attempt: number) => {
      load().catch((e) => {
        if (!alive || attempt >= 10) return;
        const wait = Math.min(2000 * (attempt + 1), 10000);
        log("warn", "tuya", `Initial device load failed (attempt ${attempt + 1}), retrying in ${wait} ms: ${String(e)}`);
        timer = setTimeout(() => connect(attempt + 1), wait);
      });
    };
    connect(0);
    const un = listen("hotkey", () => {
      setPage("assistant");
      setFocusSignal((n) => n + 1);
    });
    const subs = [
      listen<ScheduleItem>("schedule-action", (e) => { runScheduledAction(e.payload).then(() => load().catch(() => {})); }),
      listen<string>("pair-progress", (e) => setPair((p) => p?.state === "running" ? { ...p, text: e.payload } : p)),
      un,
      listen<VoiceState>("voice-state", (e) => {
        setVoiceState(e.payload);
        if (e.payload === "listening") { setPage("assistant"); setPartial(""); }
      }),
      listen<string>("voice-partial", (e) => setPartial(e.payload)),
      listen<InstallProgress>("voice-install", (e) => {
        if (e.payload.stage !== "Ollama") return setInstall(e.payload);
        setOllamaJob(e.payload.pct >= 100 ? null : { text: t("app.ollamaInstaller"), pct: e.payload.pct });
      }),
      listen<{ model: string; status: string; pct: number }>("ollama-pull", (e) => {
        const done = e.payload.status === "success";
        setOllamaJob(done ? null : { text: t("app.ollamaModel", { model: e.payload.model }), pct: e.payload.pct });
      }),
      listen<string | null>("voice-install-done", (e) => {
        setInstall(null);
        if (e.payload) setVoiceError({ id: Date.now(), text: e.payload });
      }),
      listen<string>("voice-error", (e) => setVoiceError({ id: Date.now(), text: e.payload })),
      listen<string>("voice-command", (e) => {
        setPage("assistant");
        setVoiceCommand({ id: Date.now(), text: e.payload });
      }),
    ];
    // A voz pode ter ficado pronta antes de a interface abrir, e o evento se perde: consulta o estado
    Promise.all(subs)
      .then(() => api.voiceStatus())
      .then((v) => { if (alive && (v.running || v.loading)) setVoiceState((now) => (now === "off" ? (v.running ? "idle" : "loading") : now)); })
      .catch((e) => log("warn", "voice", `Could not read the voice status: ${e}`));
    return () => { alive = false; clearTimeout(timer); subs.forEach((p) => p.then((f) => f())); };
  }, [load]);

  async function startPair(device: string, home: string, password: string, modern: boolean) {
    setPair({ state: "running", text: t("app.pairStart") });
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Sao_Paulo";
      const names = await api.pairDevice(device, home, password, tz, modern);
      try {
        await load();
        setPair({ state: "success", text: t("app.pairAdded", { names: names.join(", ") }) });
      } catch {
        setPair({ state: "success", text: t("app.pairConfirmed") });
      }
    } catch (e) {
      log("error", "pairing", String(e));
      setPair({ state: "running", text: t("app.checkingList") });
      await load().catch(() => {});
      setPair({ state: "error", text: String(e) });
    }
  }

  async function removeDevice(id: string) {
    await api.removeDevice(id);
    update(devicesRef.current.filter((d) => d.id !== id));
    roomsRef.current = roomsRef.current.map((room) => ({
      ...room, device_ids: room.device_ids.filter((deviceId) => deviceId !== id),
    }));
    setRooms(roomsRef.current);
    setPanel(null);
    load().catch(() => {});
  }

  const update = (d: Device[]) => { devicesRef.current = d; setDevices(d); };

  return (
    <div className="app">
      <Sidebar page={page} onChange={setPage} connected={connected} />
      <main>
        <TitleBar title={t(TITLES[page])} />
        <UpdateBanner />
        <div className="content">
          {page === "assistant" && <Assistant rooms={rooms} ensureDevices={ensureDevices} focusSignal={focusSignal} onChanged={() => load().catch(() => {})}
              voiceState={voiceState} partial={partial} voiceCommand={voiceCommand} voiceError={voiceError} install={install} onVoiceConsumed={() => setVoiceCommand(null)} />}
          {page === "home" && <Home devices={devices} rooms={rooms} saveRooms={saveRooms} openDevice={setPanel} setDevices={(f) => update(f(devicesRef.current))} reload={() => load().catch(() => {})} />}
          {page === "devices" && <Devices pairing={pair?.state === "running"} onPair={startPair} devices={devices} loading={loading} error={error} reload={() => load().catch(() => {})} setDevices={update} openDevice={setPanel} />}
          {page === "routines" && <Routines devices={devices} />}
          {page === "lists" && <Lists />}
          {page === "console" && <Console />}
          {page === "settings" && <Settings guided={guided} complete={() => { localStorage.setupDone = "1"; setGuided(false); setPage("assistant"); }} install={install} onSaved={() => { load().catch(() => {}); api.getConfig().then((c) => { roomsRef.current = c.rooms; setRooms(c.rooms); }); }} />}
          {panel && <DevicePanel device={panel} onRemove={removeDevice} onClose={() => setPanel(null)} onChange={(nd) => update(devicesRef.current.map((x) => (x.id === nd.id ? nd : x)))} />}
        </div>
        <div className="footer-slot"><div className="footer-stack">
        {install && (
          <div className="pair-status running" role="status">
            <Loader2 className="spin" size={18} />
            <span>{t("app.preparingVoice", { stage: install.stage })}</span>
            <div className="progress"><i style={{ width: `${install.pct}%` }} /></div>
            <b>{install.pct}%</b>
          </div>
        )}
        {ollamaJob && (
          <div className="pair-status running" role="status">
            <Loader2 className="spin" size={18} />
            <span>{ollamaJob.text}</span>
            <div className="progress"><i style={{ width: `${ollamaJob.pct}%` }} /></div>
            <b>{ollamaJob.pct}%</b>
          </div>
        )}
        {pair && (
          <div className={"pair-status " + pair.state} role={pair.state === "error" ? "alert" : "status"}>
            {pair.state === "running" ? <Loader2 className="spin" size={18} /> : pair.state === "success" ? <Check size={18} /> : <CircleAlert size={18} />}
            <span>{pair.text}</span>
            {pair.state !== "running" && <button className="icon-btn" aria-label={t("app.closeNotice")} onClick={() => setPair(null)}><X size={16} /></button>}
          </div>
        )}
        </div></div>
        <ScheduleAlert />
      </main>
    </div>
  );
}
