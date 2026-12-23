import { DeviceIcon } from "../components/DeviceIcon";
import { FloorPlan, RoomIcon } from "../components/FloorPlan";
import { useState } from "react";
import { ArrowLeft, Box, Check, ChevronRight, Ellipsis, Grid2x2, Pencil, Plus, Power, RefreshCw, Trash2, Wand2, X } from "lucide-react";
import { api, categoryLabel, Device, isOn, Room, switchCode } from "../lib/api";
import { executeIntent } from "../lib/devices";
import { kindOf, NO_SPOT, placeRooms, PlanView, SPOTS, spotLabel } from "../lib/rooms";
import { log } from "../lib/logger";
import { t } from "../lib/i18n";

type Props = { devices: Device[]; rooms: Room[]; saveRooms: (r: Room[]) => Promise<void>; openDevice: (d: Device) => void; setDevices: (f: (d: Device[]) => Device[]) => void; reload: () => void };

const newId = () => Math.random().toString(36).slice(2, 10);
const emptyRoom = (): Room => ({ id: newId(), name: "", icon: "", device_ids: [], spot: "" });
const countLabel = (n: number) => (n === 1 ? t("home.deviceOne") : t("home.devicesCount", { n }));

export function Home({ devices, rooms, saveRooms, openDevice, setDevices, reload }: Props) {
  const [editing, setEditing] = useState<Room | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [view, setView] = useState<PlanView>(localStorage.homePlan === "2d" ? "2d" : "3d");
  const [selected, setSelected] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const byId = new Map(devices.map((d) => [d.id, d]));
  const devicesOf = (r: Room) => r.device_ids.map((id) => byId.get(id)).filter((d): d is Device => !!d);
  const assigned = new Set(rooms.flatMap((r) => r.device_ids));
  const unassigned = devices.filter((d) => !assigned.has(d.id));
  const placed = placeRooms(rooms);
  const onPlan = new Set([...placed.values()].map((r) => r.id));
  const current = rooms.find((r) => r.id === selected);

  function changeView(v: PlanView) {
    localStorage.homePlan = v;
    setView(v);
    log("info", "home", `Floor plan view changed to ${v}`);
  }

  function select(id: string | null) {
    setError(null);
    setSelected(id);
  }

  function suggest() {
    const next = [...rooms];
    for (const d of unassigned) {
      const kind = kindOf(d.name);
      if (!kind) continue;
      const name = t(`room.${kind}`);
      const i = next.findIndex((r) => r.name === name);
      if (i < 0) next.push({ ...emptyRoom(), name, device_ids: [d.id] });
      else next[i] = { ...next[i], device_ids: [...next[i].device_ids, d.id] };
    }
    log("info", "home", `Room suggestion applied: ${next.length - rooms.length} rooms created`);
    saveRooms(next);
  }

  async function roomPower(r: Room, on: boolean) {
    setBusy(r.id);
    setError(null);
    log("info", "home", `Turning ${on ? "on" : "off"} all devices in "${r.name}"`);
    const { ok, failed } = await executeIntent(devicesOf(r).filter((d) => d.online), { power: on });
    log(failed.length ? "warn" : "info", "home", `Room "${r.name}": ${ok.length} devices updated, ${failed.length} failed`);
    if (failed.length) setError(failed.map((f) => `${f.d.name}: ${f.error}`).join("\n"));
    setBusy(null);
    reload();
  }

  async function toggle(d: Device) {
    const code = switchCode(d);
    if (!code) return;
    const value = !isOn(d);
    setBusy(d.id);
    setError(null);
    log("info", "home", `Turning ${value ? "on" : "off"} "${d.name}"`);
    try {
      await api.sendCommand(d.id, code, value);
      setDevices((all) => all.map((x) => (x.id === d.id ? { ...x, status: x.status.map((s) => (s.code === code ? { ...s, value } : s)) } : x)));
      log("info", "home", `"${d.name}" turned ${value ? "on" : "off"}`);
    } catch (e) {
      log("error", "home", `Command to "${d.name}" failed: ${e}`);
      setError(String(e));
    } finally {
      setBusy(null);
    }
  }

  const act = (f: () => void) => () => { setMenu(false); f(); };

  return (
    <section className="home">
      <div className="toolbar home-bar">
        <p className="home-sub">{t("home.subtitle")}</p>
        <div className="plan-switch" role="group">
          <button className={view === "3d" ? "on" : ""} aria-pressed={view === "3d"} onClick={() => changeView("3d")}><Box size={17} /> {t("home.plan3d")}</button>
          <button className={view === "2d" ? "on" : ""} aria-pressed={view === "2d"} onClick={() => changeView("2d")}><Grid2x2 size={17} /> {t("home.plan2d")}</button>
        </div>
        <div className="home-menu" onKeyDown={(e) => { if (e.key === "Escape") setMenu(false); }}>
          <button className="plan-more" aria-label={t("home.more")} title={t("home.more")} aria-expanded={menu} onClick={() => setMenu(!menu)}><Ellipsis size={18} /></button>
          {menu && (
            <>
              <div className="menu-bg" onClick={() => setMenu(false)} />
              <div className="menu">
                <button onClick={act(() => setEditing(emptyRoom()))}><Plus size={16} /> {t("home.newRoom")}</button>
                {unassigned.length > 0 && <button onClick={act(suggest)}><Wand2 size={16} /> {t("home.suggest")}</button>}
                <button onClick={act(reload)}><RefreshCw size={16} /> {t("common.refresh")}</button>
                <small>{t("home.count", { rooms: rooms.length, unassigned: unassigned.length })}</small>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="home-body">
        <div className="plan-area">
          <FloorPlan view={view} placed={placed} devicesOf={devicesOf} selected={selected} onSelect={select} openDevice={openDevice} />
        </div>

        <aside className="rooms-panel">
          {current ? (
            <>
              <header>
                <button className="icon-btn" onClick={() => select(null)} aria-label={t("common.back")}><ArrowLeft size={18} /></button>
                <h2>{current.name}</h2>
                <button className="icon-btn" onClick={() => setEditing(current)} aria-label={t("common.edit")}><Pencil size={16} /></button>
              </header>
              <div className="room-actions">
                <button className="btn ghost" disabled={busy === current.id || !devicesOf(current).length} onClick={() => roomPower(current, true)}><Power size={15} /> {t("home.allOn")}</button>
                <button className="btn ghost" disabled={busy === current.id || !devicesOf(current).length} onClick={() => roomPower(current, false)}>{t("home.allOff")}</button>
              </div>
              {error && <div className="alert" role="alert">{error}</div>}
              <div className="rooms-list">
                {!devicesOf(current).length && <p className="hint">{t("home.roomEmpty")}</p>}
                {devicesOf(current).map((d) => {
                  const on = isOn(d);
                  return (
                    <div key={d.id} className={`room-row device ${d.online ? "" : "offline"}`}>
                      <button className="room-open" onClick={() => openDevice(d)}>
                        <DeviceIcon device={d} />
                        <span><b>{d.name}</b><small>{d.online ? categoryLabel(d.category) ?? d.product_name ?? d.category : t("common.offline")}</small></span>
                      </button>
                      {d.online && switchCode(d) && <button className={`switch ${on ? "on" : ""}`} disabled={busy === d.id} onClick={() => toggle(d)} aria-label={`${on ? t("common.turnOff") : t("common.turnOn")}: ${d.name}`}><i /></button>}
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              <header>
                <h2>{t("home.rooms")}</h2>
                <span>{rooms.length === 1 ? t("home.roomOne") : t("home.roomsCount", { n: rooms.length })}</span>
              </header>
              <div className="rooms-list">
                {!rooms.length && (
                  <>
                    <p className="hint">{t("home.empty")}</p>
                    {unassigned.length > 0 && <button className="btn ghost" onClick={suggest}><Wand2 size={16} /> {t("home.suggest")}</button>}
                    <button className="btn primary" onClick={() => setEditing(emptyRoom())}><Plus size={16} /> {t("home.newRoom")}</button>
                  </>
                )}
                {rooms.map((r) => (
                  <button key={r.id} className="room-row" onClick={() => select(r.id)}>
                    <i className="room-ico"><RoomIcon name={r.name} size={24} /></i>
                    <span><b>{r.name}</b><small>{countLabel(devicesOf(r).length)}{!onPlan.has(r.id) && ` · ${t("home.offPlan")}`}</small></span>
                    <ChevronRight size={18} />
                  </button>
                ))}
              </div>
            </>
          )}
        </aside>
      </div>

      {editing && (
        <div className="modal-bg" onClick={() => setEditing(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <button className="modal-x" onClick={() => setEditing(null)} aria-label={t("common.close")}><X size={18} /></button>
            <h3>{rooms.some((r) => r.id === editing.id) ? t("home.editRoom") : t("home.newRoom")}</h3>
            <label className="field">{t("home.name")}<input autoFocus value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder={t("home.namePlaceholder")} /></label>
            <label className="field">{t("home.position")}
              <select value={editing.spot || ""} onChange={(e) => setEditing({ ...editing, spot: e.target.value })}>
                <option value="">{t("home.posAuto")}</option>
                <option value={NO_SPOT}>{t("home.offPlan")}</option>
                {SPOTS.map((s) => {
                  const taken = rooms.find((r) => r.id !== editing.id && r.spot === s.id);
                  return <option key={s.id} value={s.id} disabled={!!taken}>{spotLabel(s)}{taken ? ` · ${taken.name}` : ""}</option>;
                })}
              </select>
            </label>
            <div className="pick-heading">{t("home.devices")} <span>{t("home.pickCount", { n: editing.device_ids.length, total: devices.length })}</span></div>
            <div className="pick-list">
              {!devices.length && <span className="hint">{t("home.noDevices")}</span>}
              {devices.map((d) => {
                const other = rooms.find((r) => r.id !== editing.id && r.device_ids.includes(d.id));
                const checked = editing.device_ids.includes(d.id);
                return (
                  <label key={d.id} className={checked ? "pick selected" : "pick"}>
                    <DeviceIcon device={d} />
                    <span className="pick-name">{d.name}{other && <small>{t("home.inRoom", { room: other.name })}</small>}</span>
                    <input type="checkbox" checked={checked} onChange={() => setEditing({ ...editing, device_ids: checked ? editing.device_ids.filter((x) => x !== d.id) : [...editing.device_ids, d.id] })} />
                  </label>
                );
              })}
            </div>
            <div className="actions">
              {rooms.some((r) => r.id === editing.id) && (
                <button className="btn ghost danger" onClick={() => { saveRooms(rooms.filter((r) => r.id !== editing.id)); setEditing(null); }}><Trash2 size={15} /> {t("common.delete")}</button>
              )}
              <button className="btn primary" disabled={!editing.name.trim()} onClick={() => {
                const r = { ...editing, name: editing.name.trim() };
                saveRooms(rooms.some((x) => x.id === r.id) ? rooms.map((x) => (x.id === r.id ? r : x)) : [...rooms, r]);
                setEditing(null);
              }}><Check size={15} /> {t("common.save")}</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
