import { useEffect, useRef, useState } from "react";
import { Bluetooth, Laptop, Loader2, RefreshCw, Smartphone, Sparkles, Wifi, X } from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { api, Device, WifiNetwork } from "../lib/api";
import { log } from "../lib/logger";

/**
 * Pareamento de dispositivos novos (Tuya), de dois jeitos:
 * - Pelo PC: o aparelho em modo AP (pisca devagar) cria uma rede própria; o PC entra nela e manda o Wi-Fi da casa.
 * - Pelo celular: app Smart Life. A conta está vinculada ao projeto, então o aparelho aparece aqui sozinho.
 */
export function AddDevice({ devices, onClose, onFound }: { devices: Device[]; onClose: () => void; onFound: (d: Device[]) => void }) {
  const [mode, setMode] = useState<"pc" | "phone">("pc");
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <button className="modal-x" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        <h3><Sparkles size={18} /> Adicionar dispositivo</h3>
        <div className="tabs">
          <button className={mode === "pc" ? "active" : ""} onClick={() => setMode("pc")}><Laptop size={16} /> Pelo PC</button>
          <button className={mode === "phone" ? "active" : ""} onClick={() => setMode("phone")}><Smartphone size={16} /> Pelo celular</button>
        </div>
        {mode === "pc" ? <PairByPc onFound={onFound} /> : <PairByPhone devices={devices} onFound={onFound} />}
      </div>
    </div>
  );
}

function PairByPc({ onFound }: { onFound: (d: Device[]) => void }) {
  const [nets, setNets] = useState<WifiNetwork[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [deviceNet, setDeviceNet] = useState("");
  const [home, setHome] = useState("");
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function scan() {
    setScanning(true);
    setResult(null);
    try {
      const r = await api.pairNetworks();
      setNets(r.networks);
      if (r.current && !home) setHome(r.current);
      const dev = r.networks.find((n) => n.device);
      if (dev && !deviceNet) setDeviceNet(dev.ssid);
    } catch (e) {
      setResult({ ok: false, text: String(e) });
    } finally {
      setScanning(false);
    }
  }

  useEffect(() => {
    scan();
    const un = listen<string>("pair-progress", (e) => setProgress(e.payload));
    return () => { un.then((f) => f()); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function pair() {
    setBusy(true);
    setResult(null);
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Sao_Paulo";
      const names = await api.pairDevice(deviceNet, home, pass, tz);
      setResult({ ok: true, text: `Adicionado: ${names.join(", ")}` });
      onFound(await api.listDevices());
    } catch (e) {
      log("error", "pareamento", String(e));
      setResult({ ok: false, text: String(e) });
    } finally {
      setBusy(false);
      setProgress("");
    }
  }

  const homeNets = (nets ?? []).filter((n) => !n.device);
  return (
    <>
      <ol className="steps">
        <li><Sparkles size={18} /> Coloque o aparelho em modo de pareamento <b>piscando devagar</b> (geralmente liga/desliga 3× até piscar rápido, e mais 3× até piscar devagar).</li>
        <li><Wifi size={18} /> Escolha a rede do aparelho, o Wi-Fi da casa (2,4 GHz) e a senha. O PC sai do Wi-Fi por alguns segundos e volta sozinho.</li>
      </ol>
      <label>
        Rede do aparelho
        <div className="row">
          <select value={deviceNet} onChange={(e) => setDeviceNet(e.target.value)} disabled={busy}>
            <option value="">{nets === null ? "Procurando…" : "Escolha a rede do aparelho"}</option>
            {(nets ?? []).filter((n) => n.device || n.open).map((n) => (
              <option key={n.ssid} value={n.ssid}>{n.ssid}{n.device ? " (aparelho)" : ""} · {n.signal}%</option>
            ))}
          </select>
          <button className="btn ghost" onClick={scan} disabled={scanning || busy} title="Procurar de novo">
            <RefreshCw size={16} className={scanning ? "spin" : ""} />
          </button>
        </div>
      </label>
      <label>
        Wi-Fi da casa
        <input list="home-nets" value={home} onChange={(e) => setHome(e.target.value)} disabled={busy} />
        <datalist id="home-nets">{homeNets.map((n) => <option key={n.ssid} value={n.ssid} />)}</datalist>
      </label>
      <label>Senha do Wi-Fi<input type="password" value={pass} onChange={(e) => setPass(e.target.value)} disabled={busy} /></label>
      <button className="btn primary" onClick={pair} disabled={busy || !deviceNet || !home}>
        {busy ? <Loader2 size={16} className="spin" /> : <Wifi size={16} />} {busy ? "Pareando…" : "Parear"}
      </button>
      {progress && <div className="scan"><Loader2 size={18} className="spin" /> {progress}</div>}
      {result && <div className={result.ok ? "found" : "alert"}>{result.ok ? "✓ " : ""}{result.text}</div>}
    </>
  );
}

function PairByPhone({ devices, onFound }: { devices: Device[]; onFound: (d: Device[]) => void }) {
  const known = useRef(new Set(devices.map((d) => d.id)));
  const [found, setFound] = useState<Device[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const tick = async () => {
      try {
        const list = await api.listDevices();
        const news = list.filter((d) => !known.current.has(d.id));
        if (news.length) {
          news.forEach((d) => known.current.add(d.id));
          setFound((f) => [...f, ...news]);
          onFound(list);
        }
        setError(null);
      } catch (e) {
        setError(String(e));
      }
    };
    const t = window.setInterval(tick, 5000);
    return () => window.clearInterval(t);
  }, [onFound]);

  return (
    <>
      <ol className="steps">
        <li><Smartphone size={18} /> Abra o app <b>Smart Life</b> (ou <b>LG ThinQ</b>) no celular e toque em <b>+ → Adicionar dispositivo</b>.</li>
        <li><Bluetooth size={18} /> Deixe o Bluetooth e a localização do celular ligados para ele achar o aparelho.</li>
        <li><Wifi size={18} /> Escolha sua rede Wi-Fi de 2,4 GHz e conclua.</li>
      </ol>
      <div className="scan">
        <Loader2 size={18} className="spin" />
        {found.length ? `${found.length} novo(s) dispositivo(s) encontrado(s)!` : "Procurando novos dispositivos na sua conta…"}
      </div>
      {found.map((d) => <div key={d.id} className="found">✓ {d.name}</div>)}
      {error && <div className="alert">{error}</div>}
    </>
  );
}
