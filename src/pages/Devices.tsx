import { DeviceIcon } from "../components/DeviceIcon";
import { useEffect, useMemo, useState } from "react";
import { Plus, RefreshCw, Search, WifiOff } from "lucide-react";
import { AddDevice, type StartPair } from "../components/AddDevice";
import { api, categoryLabel, Device, isOn, powerCodes, switchCode } from "../lib/api";
import { t } from "../lib/i18n";

type Props = { pairing: boolean; onPair: StartPair; devices: Device[]; loading: boolean; error: string | null; reload: () => void; setDevices: (d: Device[]) => void; openDevice: (d: Device) => void };

export function Devices({ pairing, onPair, devices, loading, error, reload, setDevices, openDevice }: Props) {
  const [q, setQ] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => { reload(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return devices
      .filter((d) => !s || d.name.toLowerCase().includes(s) || (categoryLabel(d.category) ?? "").toLowerCase().includes(s))
      .sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
  }, [devices, q]);

  async function toggle(d: Device) {
    const codes = powerCodes(d);
    if (!codes.length) return;
    const value = !isOn(d);
    setPending(d.id);
    try {
      await api.sendCommands(d.id, codes.map((code) => ({ code, value })));
      setDevices(devices.map((x) => (x.id === d.id ? { ...x, status: x.status.map((s) => (codes.includes(s.code) ? { ...s, value } : s)) } : x)));
    } catch (e) {
      alert(String(e));
    } finally {
      setPending(null);
    }
  }

  return (
    <section className="devices">
      {adding && <AddDevice onPair={(device, home, pass, modern) => { setAdding(false); onPair(device, home, pass, modern); }} devices={devices} onClose={() => setAdding(false)} onFound={setDevices} />}
      <div className="toolbar">
        <div className="search">
          <Search size={16} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("devices.search")} />
        </div>
        <span className="count">{t("devices.count", { n: devices.length, online: devices.filter((d) => d.online).length })}</span>
        <button className="btn ghost" onClick={reload} disabled={loading}>
          <RefreshCw size={16} className={loading ? "spin" : ""} /> {t("common.refresh")}
        </button>
        <button className="btn primary" disabled={pairing} onClick={() => setAdding(true)}>
          <Plus size={16} /> {t("common.add")}
        </button>
      </div>

      {error && <div className="alert">{error}</div>}
      {!error && !loading && !devices.length && <div className="empty">{t("devices.empty")}</div>}

      <div className="grid">
        {list.map((d) => {
          const on = isOn(d);
          const canToggle = !!switchCode(d) && d.online;
          return (
            <article key={d.id} className={`card ${on ? "on" : ""} ${d.online ? "" : "offline"}`} onClick={() => openDevice(d)}>
              <div className="card-top">
                <DeviceIcon device={d} />
                {canToggle && (
                  <button className={`switch ${on ? "on" : ""}`} disabled={pending === d.id} onClick={(e) => { e.stopPropagation(); toggle(d); }} aria-label={on ? t("common.turnOff") : t("common.turnOn")}>
                    <i />
                  </button>
                )}
              </div>
              <h3>{d.name}</h3>
              <p>
                {d.online ? (categoryLabel(d.category) ?? d.product_name ?? d.category) : <><WifiOff size={13} /> {t("common.offline")}</>}
                {d.online && switchCode(d) && <span className="state"> · {on ? t("common.on") : t("common.off")}</span>}
              </p>
            </article>
          );
        })}
      </div>
    </section>
  );
}
