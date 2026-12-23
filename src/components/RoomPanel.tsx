import { ArrowLeft, Pencil, Plus, Power } from "lucide-react";
import { DeviceIcon } from "./DeviceIcon";
import { categoryLabel, Device, isOn, Room, switchCode } from "../lib/api";
import { Caps, Intent, stateOf } from "../lib/devices";
import { t } from "../lib/i18n";

type RowProps = {
  device: Device;
  caps?: Caps;
  busy: boolean;
  onOpen: () => void;
  onSend: (i: Intent) => void;
  onPreview: (i: Intent) => void;
  /** Envia o brilho deixado pelo arrasto, se houver */
  onCommit: (i: Intent) => void;
};

function DeviceRow({ device: d, caps, busy, onOpen, onSend, onPreview, onCommit }: RowProps) {
  const on = isOn(d);
  const bright = caps && d.online && (caps.bright || caps.colour) ? stateOf(d, caps).brightness : undefined;
  const value = Math.max(1, bright ?? 1);
  const commit = () => onCommit({ brightness: value });
  return (
    <div className={`room-row device ${d.online ? "" : "offline"}`}>
      <button className="room-open" onClick={onOpen}>
        <DeviceIcon device={d} />
        <span><b>{d.name}</b><small>{d.online ? categoryLabel(d.category) ?? d.product_name ?? d.category : t("common.offline")}</small></span>
      </button>
      {d.online && switchCode(d) && <button className={`switch ${on ? "on" : ""}`} disabled={busy} onClick={() => onSend({ power: !on })} aria-label={`${on ? t("common.turnOff") : t("common.turnOn")}: ${d.name}`}><i /></button>}
      {bright !== undefined && (
        <label className={`room-bright ${on ? "" : "off"}`}>
          <input type="range" className="slider bright" min={1} max={100} value={value} disabled={busy} aria-label={`${t("panel.brightness")}: ${d.name}`}
            style={{ backgroundImage: `linear-gradient(90deg, var(--cyan) ${value}%, #283549 ${value}%)` }}
            onChange={(e) => onPreview({ brightness: Number(e.target.value) })} onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
          <output>{value}%</output>
        </label>
      )}
    </div>
  );
}

type Props = {
  title: string;
  /** Ausente quando a região da planta ainda não tem cômodo */
  room?: Room;
  devices: Device[];
  caps: Map<string, Caps>;
  busy: Set<string>;
  error: string | null;
  onBack: () => void;
  onEdit: () => void;
  onPower: (on: boolean) => void;
  openDevice: (d: Device) => void;
  onSend: (d: Device, i: Intent) => void;
  onPreview: (d: Device, i: Intent) => void;
  onCommit: (d: Device, i: Intent) => void;
};

/** Aparelhos do cômodo selecionado, com liga/desliga e brilho. */
export function RoomPanel({ title, room, devices, caps, busy, error, onBack, onEdit, onPower, openDevice, onSend, onPreview, onCommit }: Props) {
  const idle = devices.some((d) => d.online && !busy.has(d.id));
  return (
    <>
      <header>
        <button className="icon-btn" onClick={onBack} aria-label={t("common.back")}><ArrowLeft size={18} /></button>
        <h2>{title}</h2>
        {room && <button className="icon-btn" onClick={onEdit} aria-label={t("common.edit")}><Pencil size={16} /></button>}
      </header>
      {devices.length > 0 && (
        <div className="room-actions">
          <button className="btn ghost" disabled={!idle} onClick={() => onPower(true)}><Power size={15} /> {t("home.allOn")}</button>
          <button className="btn ghost" disabled={!idle} onClick={() => onPower(false)}>{t("home.allOff")}</button>
        </div>
      )}
      {error && <div className="alert" role="alert">{error}</div>}
      <div className="rooms-list">
        {devices.map((d) => (
          <DeviceRow key={d.id} device={d} caps={caps.get(d.id)} busy={busy.has(d.id)} onOpen={() => openDevice(d)}
            onSend={(i) => onSend(d, i)} onPreview={(i) => onPreview(d, i)} onCommit={(i) => onCommit(d, i)} />
        ))}
        {!devices.length && <p className="hint">{t("home.zoneEmpty")}</p>}
        <button className="btn ghost" onClick={onEdit}><Plus size={16} /> {t("home.addDevices")}</button>
      </div>
    </>
  );
}
