import { DeviceIcon } from "../components/DeviceIcon";
import { FloorPlan, RoomIcon } from "../components/FloorPlan";
import { RoomPanel } from "../components/RoomPanel";
import { useMemo, useState } from "react";
import { Box, Check, ChevronRight, Ellipsis, Grid2x2, Plus, RefreshCw, RotateCcw, Trash2, Wand2, X } from "lucide-react";
import { Device, Room } from "../lib/api";
import { Intent } from "../lib/devices";
import { SetDevices, useCaps, useDeviceControl, useDeviceSync } from "../lib/deviceSync";
import { roomLight } from "../lib/roomLight";
import { kindOf, NO_SPOT, placeRooms, PlanView, Point, spotAt, SPOTS, spotLabel, spotOf } from "../lib/rooms";
import { log } from "../lib/logger";
import { t } from "../lib/i18n";

type Props = { devices: Device[]; rooms: Room[]; saveRooms: (r: Room[]) => Promise<void>; openDevice: (d: Device) => void; setDevices: SetDevices; reload: () => void };

const newId = () => Math.random().toString(36).slice(2, 10);
const emptyRoom = (): Room => ({ id: newId(), name: "", icon: "", device_ids: [], spot: "" });
const countLabel = (n: number) => (n === 1 ? t("home.deviceOne") : t("home.devicesCount", { n }));

export function Home({ devices, rooms, saveRooms, openDevice, setDevices, reload }: Props) {
  const [editing, setEditing] = useState<Room | null>(null);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [view, setView] = useState<PlanView>(localStorage.homePlan === "2d" ? "2d" : "3d");
  const [selected, setSelected] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [arranging, setArranging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useDeviceSync(setDevices);
  const control = useDeviceControl(setDevices);
  const byId = useMemo(() => new Map(devices.map((d) => [d.id, d])), [devices]);
  const devicesOf = (r: Room) => r.device_ids.map((id) => byId.get(id)).filter((d): d is Device => !!d);
  const assigned = new Set(rooms.flatMap((r) => r.device_ids));
  const unassigned = devices.filter((d) => !assigned.has(d.id));
  const caps = useCaps(useMemo(() => devices.filter((d) => rooms.some((r) => r.device_ids.includes(d.id))), [devices, rooms]));
  const placed = useMemo(() => placeRooms(rooms), [rooms]);
  const lights = useMemo(
    () => Object.fromEntries(SPOTS.map((s) => [s.id, roomLight((placed.get(s.id)?.device_ids ?? []).map((id) => byId.get(id)).filter((d): d is Device => !!d), caps)])),
    [placed, byId, caps],
  );
  const onPlan = new Set([...placed.values()].map((r) => r.id));
  const current = rooms.find((r) => r.id === selected);
  /** Região selecionada que ainda não tem cômodo */
  const zone = current ? undefined : SPOTS.find((s) => s.id === selected);
  const arranged = rooms.some((r) => Object.keys(r.device_pos ?? {}).length > 0);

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

  /** Envia a vários aparelhos ao mesmo tempo; as falhas aparecem juntas no painel. */
  async function send(targets: Device[], intent: Intent) {
    const ids = targets.map((d) => d.id);
    setError(null);
    setBusy((b) => new Set([...b, ...ids]));
    const failed: string[] = [];
    await Promise.all(targets.map((d) => control.send(d, caps.get(d.id)!, intent).catch((e) => failed.push(`${d.name}: ${e instanceof Error ? e.message : e}`))));
    setBusy((b) => new Set([...b].filter((id) => !ids.includes(id))));
    if (failed.length) setError(failed.join("\n"));
  }

  function roomPower(r: Room, on: boolean) {
    log("info", "home", `Turning ${on ? "on" : "off"} all devices in "${r.name}"`);
    send(devicesOf(r).filter((d) => d.online && !busy.has(d.id)), { power: on });
  }

  /** Guarda o lugar do aparelho na planta; solto em outra região, ele muda de cômodo. */
  function moveDevice(d: Device, from: Room, to: Point) {
    const at: Point = [Number(to[0].toFixed(4)), Number(to[1].toFixed(4))];
    const spot = spotAt(view, at);
    const target = spot && placed.get(spot.id);
    const pos = { [`${view}:${d.id}`]: at };
    if (!spot || target?.id === from.id) {
      log("info", "home", `"${d.name}" moved on the ${view} plan`);
      saveRooms(rooms.map((r) => (r.id === from.id ? { ...r, device_pos: { ...r.device_pos, ...pos } } : r)));
      return;
    }
    const leave = (r: Room): Room => ({ ...r, device_ids: r.device_ids.filter((id) => id !== d.id), device_pos: Object.fromEntries(Object.entries(r.device_pos ?? {}).filter(([k]) => !k.endsWith(`:${d.id}`))) });
    const enter = (r: Room): Room => ({ ...r, device_ids: [...r.device_ids.filter((id) => id !== d.id), d.id], device_pos: { ...r.device_pos, ...pos } });
    log("info", "home", `"${d.name}" moved from "${from.name}" to ${target ? `"${target.name}"` : `a new room (${spot.id})`}`);
    const next = rooms.map((r) => (r.id === from.id ? leave(r) : r.id === target?.id ? enter(r) : r));
    if (!target) next.push(enter({ ...emptyRoom(), name: spotLabel(spot), spot: spot.id }));
    saveRooms(next);
  }

  function resetPositions() {
    log("info", "home", "Device positions on the plan reset");
    saveRooms(rooms.map((r) => ({ ...r, device_pos: {} })));
  }

  const act = (f: () => void) => () => { setMenu(false); f(); };

  return (
    <section className="home">
      <div className="toolbar home-bar">
        <p className="home-sub" role="status">{arranging ? t("home.arrangeHint") : t("home.subtitle")}</p>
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
                {arranged && <button onClick={act(resetPositions)}><RotateCcw size={16} /> {t("home.resetPositions")}</button>}
                <button onClick={act(reload)}><RefreshCw size={16} /> {t("common.refresh")}</button>
                <small>{t("home.count", { rooms: rooms.length, unassigned: unassigned.length })}</small>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="home-body">
        <FloorPlan key={view} view={view} placed={placed} lights={lights} devicesOf={devicesOf} selected={selected} onSelect={select} openDevice={openDevice}
          busy={busy} onPower={roomPower} arranging={arranging} onArrange={setArranging} onMove={moveDevice} />

        <aside className="rooms-panel">
          {current || zone ? (
            <RoomPanel title={current?.name ?? spotLabel(zone!)} room={current} devices={current ? devicesOf(current) : []} caps={caps} busy={busy} error={error}
              onBack={() => select(null)} onEdit={() => setEditing(current ?? { ...emptyRoom(), name: spotLabel(zone!), spot: zone!.id })}
              onPower={(on) => roomPower(current!, on)} openDevice={openDevice} onSend={(d, i) => send([d], i)}
              onPreview={(d, i) => control.preview(d, caps.get(d.id)!, i)} onCommit={(d, i) => { if (control.pending(d.id)) send([d], i); }} />
          ) : (
            <>
              <header>
                <h2>{t("home.rooms")}</h2>
                <span>{rooms.length === 1 ? t("home.roomOne") : t("home.roomsCount", { n: rooms.length })}</span>
              </header>
              {error && <div className="alert" role="alert">{error}</div>}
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
              <select value={spotOf(editing)} onChange={(e) => setEditing({ ...editing, spot: e.target.value })}>
                <option value="">{t("home.posAuto")}</option>
                <option value={NO_SPOT}>{t("home.offPlan")}</option>
                {SPOTS.map((s) => {
                  const taken = rooms.find((r) => r.id !== editing.id && spotOf(r) === s.id);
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
                if (zone) select(r.id);
                setEditing(null);
              }}><Check size={15} /> {t("common.save")}</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
