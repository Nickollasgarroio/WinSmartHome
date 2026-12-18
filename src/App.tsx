import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Page, Sidebar } from "./components/Sidebar";
import { TitleBar } from "./components/TitleBar";
import { Assistant } from "./pages/Assistant";
import { Devices } from "./pages/Devices";
import { Settings } from "./pages/Settings";
import { api, Device } from "./lib/api";

const TITLES: Record<Page, string> = { assistant: "Assistente", devices: "Dispositivos Tuya", settings: "Configurações" };

export default function App() {
  const [page, setPage] = useState<Page>("assistant");
  const [devices, setDevices] = useState<Device[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [focusSignal, setFocusSignal] = useState(0);
  const devicesRef = useRef<Device[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await api.listDevices();
      devicesRef.current = d;
      setDevices(d);
      setError(null);
      setConnected(true);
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
    return () => { un.then((f) => f()); };
  }, [load]);

  const update = (d: Device[]) => { devicesRef.current = d; setDevices(d); };

  return (
    <div className="app">
      <Sidebar page={page} onChange={setPage} connected={connected} />
      <main>
        <TitleBar title={TITLES[page]} />
        <div className="content">
          {page === "assistant" && <Assistant devices={devices} ensureDevices={ensureDevices} focusSignal={focusSignal} onChanged={() => load().catch(() => {})} />}
          {page === "devices" && <Devices devices={devices} loading={loading} error={error} reload={() => load().catch(() => {})} setDevices={update} />}
          {page === "settings" && <Settings onSaved={() => load().catch(() => {})} />}
        </div>
      </main>
    </div>
  );
}
