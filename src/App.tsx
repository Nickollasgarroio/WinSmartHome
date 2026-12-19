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
import { DevicePanel } from "./components/DevicePanel";
import { api, Device, InstallProgress, Room, VoiceState } from "./lib/api";
import { log } from "./lib/logger";

const TITLES: Record<Page, string> = { assistant: "Assistente", home: "Casa", devices: "Dispositivos", console: "Console", settings: "Configurações" };

export default function App() {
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
      log("error", "app", `Falha ao salvar cômodos: ${e}`);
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
      // Contexto pro Whisper: palavras de comando + nomes dos dispositivos
      api.voiceSetHints(`Acenda, apague, ligue, desligue, abra, feche. ${d.map((x) => x.name).join(", ")}.`).catch(() => {});
      setError(null);
      setConnected(true);
      log("info", "tuya", `${d.length} dispositivos carregados (${d.filter((x) => x.online).length} online)`);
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
    load().catch(() => {});
    const un = listen("hotkey", () => {
      setPage("assistant");
      setFocusSignal((n) => n + 1);
    });
    const subs = [
      listen<string>("pair-progress", (e) => setPair((p) => p?.state === "running" ? { ...p, text: e.payload } : p)),
      un,
      listen<VoiceState>("voice-state", (e) => {
        setVoiceState(e.payload);
        if (e.payload === "listening") { setPage("assistant"); setPartial(""); }
      }),
      listen<string>("voice-partial", (e) => setPartial(e.payload)),
      listen<InstallProgress>("voice-install", (e) => setInstall(e.payload)),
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
    return () => { subs.forEach((p) => p.then((f) => f())); };
  }, [load]);

  async function startPair(device: string, home: string, password: string, modern: boolean) {
    setPair({ state: "running", text: "Iniciando pareamento…" });
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Sao_Paulo";
      const names = await api.pairDevice(device, home, password, tz, modern);
      try {
        await load();
        setPair({ state: "success", text: "Dispositivo adicionado: " + names.join(", ") });
      } catch {
        setPair({ state: "success", text: "Pareamento confirmado. Atualize a lista de dispositivos." });
      }
    } catch (e) {
      log("error", "pareamento", String(e));
      setPair({ state: "running", text: "Conferindo a lista de dispositivos…" });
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
        <TitleBar title={TITLES[page]} />
        <div className="content">
          {page === "assistant" && <Assistant rooms={rooms} ensureDevices={ensureDevices} focusSignal={focusSignal} onChanged={() => load().catch(() => {})}
              voiceState={voiceState} partial={partial} voiceCommand={voiceCommand} voiceError={voiceError} install={install} onVoiceConsumed={() => setVoiceCommand(null)} />}
          {page === "home" && <Home devices={devices} rooms={rooms} saveRooms={saveRooms} openDevice={setPanel} reload={() => load().catch(() => {})} />}
          {page === "devices" && <Devices pairing={pair?.state === "running"} onPair={startPair} devices={devices} loading={loading} error={error} reload={() => load().catch(() => {})} setDevices={update} openDevice={setPanel} />}
          {page === "console" && <Console />}
          {page === "settings" && <Settings guided={guided} complete={() => { localStorage.setupDone = "1"; setGuided(false); setPage("assistant"); }} install={install} onSaved={() => { load().catch(() => {}); api.getConfig().then((c) => { roomsRef.current = c.rooms; setRooms(c.rooms); }); }} />}
          {panel && <DevicePanel device={panel} onRemove={removeDevice} onClose={() => setPanel(null)} onChange={(nd) => update(devicesRef.current.map((x) => (x.id === nd.id ? nd : x)))} />}
        </div>
        {pair && (
          <div className={"pair-status " + pair.state} role={pair.state === "error" ? "alert" : "status"}>
            {pair.state === "running" ? <Loader2 className="spin" size={18} /> : pair.state === "success" ? <Check size={18} /> : <CircleAlert size={18} />}
            <span>{pair.text}</span>
            {pair.state !== "running" && <button className="icon-btn" aria-label="Fechar aviso" onClick={() => setPair(null)}><X size={16} /></button>}
          </div>
        )}
      </main>
    </div>
  );
}
