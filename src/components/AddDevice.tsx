import { useEffect, useRef, useState } from "react";
import { Bluetooth, Laptop, Loader2, RefreshCw, Smartphone, Sparkles, Wifi, X } from "lucide-react";

import { api, Device, WifiNetwork } from "../lib/api";
import { t } from "../lib/i18n";
export type StartPair = (device: string, home: string, password: string, modern: boolean) => void;

/**
 * Pareamento de dispositivos novos (Tuya), de dois jeitos:
 * - Pelo PC: o aparelho em modo AP (pisca devagar) cria uma rede própria; o PC entra nela e manda o Wi-Fi da casa.
 * - Pelo celular: app Smart Life. A conta está vinculada ao projeto, então o aparelho aparece aqui sozinho.
 */
export function AddDevice({ devices, onClose, onFound, onPair }: { onPair: StartPair; devices: Device[]; onClose: () => void; onFound: (d: Device[]) => void }) {
  const [mode, setMode] = useState<"pc" | "phone">("pc");
  const [leaving, setLeaving] = useState(false);
  return (
    <div className="modal-bg" onClick={() => setLeaving(true)}>
      {leaving && (
        <div className="modal" role="alertdialog" aria-modal="true" aria-labelledby="leave-title" onClick={(e) => e.stopPropagation()}>
          <h3 id="leave-title">{t("add.leaveTitle")}</h3>
          <span className="hint">{t("add.leaveHint")}</span>
          <div className="pair-actions">
            <button className="btn ghost danger" onClick={onClose}>{t("add.leave")}</button>
            <button className="btn primary" autoFocus onClick={() => setLeaving(false)}>{t("add.keepGoing")}</button>
          </div>
        </div>
      )}
      <div className="modal" style={leaving ? { display: "none" } : undefined} onClick={(e) => e.stopPropagation()}>
        <button className="modal-x" onClick={() => setLeaving(true)} aria-label={t("common.close")}><X size={18} /></button>
        <h3><Sparkles size={18} /> {t("add.title")}</h3>
        <div className="tabs">
          <button className={mode === "pc" ? "active" : ""} onClick={() => setMode("pc")}><Laptop size={16} /> {t("add.byPc")}</button>
          <button className={mode === "phone" ? "active" : ""} onClick={() => setMode("phone")}><Smartphone size={16} /> {t("add.byPhone")}</button>
        </div>
        {mode === "pc" ? <PairByPc onPair={onPair} /> : <PairByPhone devices={devices} onFound={onFound} />}
      </div>
    </div>
  );
}

function PairByPc({ onPair }: { onPair: StartPair }) {
  const [nets, setNets] = useState<WifiNetwork[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [deviceNet, setDeviceNet] = useState("");
  const [home, setHome] = useState("");
  const [modern, setModern] = useState(true);
  const [pass, setPass] = useState("");
  const [step, setStep] = useState<1 | 2>(1);
  const [result, setResult] = useState<string | null>(null);

  async function scan() {
    setScanning(true);
    setResult(null);
    try {
      const r = await api.pairNetworks();
      setNets(r.networks);
      const devices = r.networks.filter((n) => n.open);
      const selected = devices.find((n) => n.ssid === deviceNet)?.ssid ?? "";
      setDeviceNet(selected);
      if (!selected) setStep(1);
      const homes = r.networks.filter((n) => n.ssid !== selected && !n.device);
      const nextHome = homes.find((n) => n.ssid === home)?.ssid
        ?? homes.find((n) => n.ssid === r.current)?.ssid ?? "";
      if (nextHome !== home) setPass("");
      setHome(nextHome);
    } catch (e) {
      setResult(String(e));
    } finally {
      setScanning(false);
    }
  }

  useEffect(() => {
    scan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const options = (nets ?? []).filter((n) => step === 1 ? n.open : !n.device && n.ssid !== deviceNet);
  const selected = options.find((n) => n.ssid === (step === 1 ? deviceNet : home));
  return (
    <>
      <p className="hint">{step === 1
        ? t("add.step1")
        : t("add.step2", { net: deviceNet })}</p>
      <label>
        {step === 1 ? t("add.deviceNet") : t("add.homeWifi")}
        <div className="row">
          <select disabled={scanning} value={selected?.ssid ?? ""} onChange={(e) => {
            setResult(null);
            setPass("");
            if (step === 1) setDeviceNet(e.target.value);
            else setHome(e.target.value);
          }}>
            <option value="">{scanning ? t("add.searching") : options.length ? t("add.selectNet") : t("add.noNet")}</option>
            {options.map((n) => <option key={n.ssid} value={n.ssid}>
              {n.ssid}{n.device ? t("add.deviceTag") : ""} · {n.signal}%{n.band24 ? t("add.band24") : ""}
            </option>)}
          </select>
          <button className="btn ghost" onClick={scan} disabled={scanning} title={t("add.refreshNets")}>
            <RefreshCw size={16} className={scanning ? "spin" : ""} />
          </button>
        </div>
      </label>
      {step === 1 ? (
        <button className="btn primary" disabled={scanning || !selected} onClick={() => setStep(2)}>{t("common.continue")}</button>
      ) : (
        <>
          <label>{t("add.protocol")}
            <select value={modern ? "tls" : "udp"} onChange={e => setModern(e.target.value === "tls")}>
              <option value="tls">{t("add.tls")}</option>
              <option value="udp">{t("add.udp")}</option>
            </select>
          </label>
          <small className="hint">{t("add.checkNet")}</small>
          {selected && !selected.open && <label>{t("add.wifiPassword")}<input type="password" value={pass} onChange={(e) => setPass(e.target.value)} disabled={scanning} /></label>}
          <div className="pair-actions">
            <button type="button" className="btn ghost" disabled={scanning} onClick={() => { setStep(1); setPass(""); setResult(null); }}>{t("common.back")}</button>
            <button className="btn primary" onClick={() => onPair(deviceNet, home, selected?.open ? "" : pass, modern)} disabled={scanning || !selected || (!selected.open && !pass)}>
              <Wifi size={16} /> {t("add.pairBg")}
            </button>
          </div>
        </>
      )}
      {result && <div className="alert" role="alert">{result}</div>}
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
        <li><Smartphone size={18} /> {t("add.phone1a")} <b>Smart Life</b> ({t("add.or")} <b>LG ThinQ</b>) {t("add.phone1b")} <b>{t("add.addDeviceBtn")}</b>.</li>
        <li><Bluetooth size={18} /> {t("add.phone2")}</li>
        <li><Wifi size={18} /> {t("add.phone3")}</li>
      </ol>
      <div className="scan">
        <Loader2 size={18} className="spin" />
        {found.length ? t("add.foundN", { n: found.length }) : t("add.lookingAccount")}
      </div>
      {found.map((d) => <div key={d.id} className="found">✓ {d.name}</div>)}
      {error && <div className="alert">{error}</div>}
    </>
  );
}
