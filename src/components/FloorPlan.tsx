import { Armchair, Bath, BedDouble, Car, DoorOpen, House, Laptop, LocateFixed, Minus, Move, Plus, Power, Sofa, Trees, Utensils, UtensilsCrossed } from "lucide-react";
import { KeyboardEvent, PointerEvent, useRef, useState } from "react";
import { DeviceIcon } from "./DeviceIcon";
import { HouseCanvas } from "./HouseCanvas";
import { Device, isOn, Room } from "../lib/api";
import { HOUSE, RoomLight } from "../lib/house";
import { devicePoint, kindOf, PLAN_2D, PLANS, PlanView, Point, RoomKind, SPOTS, spotLabel } from "../lib/rooms";
import { usePanZoom } from "../lib/panZoom";
import { t } from "../lib/i18n";

const ICONS: Record<RoomKind, typeof House> = {
  living: Sofa, dining: UtensilsCrossed, bedroom: BedDouble, kitchen: Utensils, bathroom: Bath,
  office: Laptop, balcony: Armchair, garage: Car, garden: Trees, hall: DoorOpen,
};

export function RoomIcon({ name, kind = kindOf(name), size = 20 }: { name: string; kind?: RoomKind; size?: number }) {
  const Icon = kind ? ICONS[kind] : House;
  return <Icon size={size} strokeWidth={1.8} />;
}

type Props = {
  view: PlanView;
  placed: Map<string, Room>;
  lights: Record<string, RoomLight>;
  devicesOf: (r: Room) => Device[];
  /** Id do cômodo ou, numa região ainda sem cômodo, o id da região */
  selected: string | null;
  onSelect: (id: string | null) => void;
  openDevice: (d: Device) => void;
  /** Aparelhos com comando em andamento */
  busy: Set<string>;
  onPower: (r: Room, on: boolean) => void;
  arranging: boolean;
  onArrange: (on: boolean) => void;
  onMove: (d: Device, from: Room, to: Point) => void;
};

const pct = (n: number) => `${n * 100}%`;
/** Posição em pixel inteiro, para a borda e o desenho do ícone não arredondarem para lados diferentes. */
const snap = (n: number) => `round(${pct(n)}, 1px)`;
const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));

/** Planta com regiões clicáveis, marcadores dos cômodos, aparelhos, zoom e deslocamento. */
export function FloorPlan({ view, placed, lights, devicesOf, selected, onSelect, openDevice, busy, onPower, arranging, onArrange, onMove }: Props) {
  const plan = PLANS[view];
  const pz = usePanZoom();
  const drag = useRef<{ id: string; x: number; y: number; to: Point | null } | null>(null);
  const [moving, setMoving] = useState<{ id: string; at: Point } | null>(null);
  const [x0, y0, x1, y1] = plan.area;
  /** Mantém o ponto dentro da casa. */
  const inside = ([x, y]: Point): Point => [clamp(x, (x0 + 15) / plan.w, (x1 - 15) / plan.w), clamp(y, (y0 + 15) / plan.h, (y1 - 15) / plan.h)];

  function dragMove(e: PointerEvent, key: string) {
    const d = drag.current;
    if (!d || d.id !== key || (!d.to && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4)) return;
    const r = pz.target.current!.getBoundingClientRect();
    d.to = inside([(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]);
    setMoving({ id: key, at: d.to });
  }

  function nudge(e: KeyboardEvent, d: Device, room: Room, [x, y]: Point) {
    const step = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] }[e.key];
    if (!arranging || !step) return;
    e.preventDefault();
    onMove(d, room, inside([x + step[0], y + step[1]]));
  }

  return (
    <div className={`plan-area ${arranging ? "arranging" : ""}`} ref={pz.view} {...pz.handlers} onClick={() => onSelect(null)}>
      <div className={`plan plan-${view}`} ref={pz.target} style={{ aspectRatio: `${plan.w} / ${plan.h}` }}>
        {view === "3d" ? <HouseCanvas lights={lights} /> : <img className="house" src={PLAN_2D} alt="" draggable={false} />}

        <svg className="plan-zones" viewBox={`0 0 ${plan.w} ${plan.h}`} role="group" aria-label={t("home.rooms")}
          style={view === "3d" ? { maskImage: `url(${HOUSE.silhouette})`, clipPath: `inset(${pct(y0 / plan.h)} ${pct(1 - x1 / plan.w)} ${pct(1 - y1 / plan.h)} ${pct(x0 / plan.w)})` } : undefined}>
          {SPOTS.map((s) => {
            const room = placed.get(s.id);
            const id = room?.id ?? s.id;
            const pick = () => onSelect(id);
            return (
              <polygon key={s.id} points={s.region[view].polygon.join(" ")} className={selected === id ? "selected" : ""}
                style={view === "2d" ? { fillOpacity: lights[s.id].level * 0.2 } : undefined}
                role="button" tabIndex={0} aria-label={room?.name ?? spotLabel(s)} aria-pressed={selected === id}
                onClick={(e) => { e.stopPropagation(); pick(); }}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } }}>
                <title>{room?.name ?? spotLabel(s)}</title>
              </polygon>
            );
          })}
        </svg>

        {SPOTS.map((s) => {
          const room = placed.get(s.id);
          if (!room) return null;
          const [ax, ay] = s.region[view].anchor;
          const online = devicesOf(room).filter((d) => d.online);
          const on = online.some(isOn);
          const power = `${on ? t("home.allOff") : t("home.allOn")}: ${room.name}`;
          return (
            <div key={s.id} className="plan-spot" style={{ left: snap(ax / plan.w), top: snap(ay / plan.h) }}>
              <button className={`plan-marker ${selected === room.id ? "selected" : ""}`}
                title={room.name} aria-label={room.name} aria-pressed={selected === room.id}
                onClick={(e) => { e.stopPropagation(); onSelect(room.id); }}>
                <i><RoomIcon name={room.name} kind={kindOf(room.name) ?? s.kind} size={18} /></i>
                <span>{room.name}</span>
              </button>
              {!arranging && online.length > 0 && (
                <button className={`plan-power ${on ? "on" : ""}`} title={power} aria-label={power} disabled={online.some((d) => busy.has(d.id))}
                  onClick={(e) => { e.stopPropagation(); onPower(room, !on); }}>
                  <i><Power size={16} /></i>
                </button>
              )}
            </div>
          );
        })}

        {SPOTS.flatMap((s) => {
          const room = placed.get(s.id);
          if (!room) return [];
          const ds = devicesOf(room);
          return ds.map((d, i) => {
            const key = `${room.id}:${d.id}`;
            const at = moving?.id === key ? moving.at : devicePoint(view, s, room, d.id, i, ds.length);
            const state = !d.online ? t("common.offline") : isOn(d) ? t("common.on") : "";
            const label = state ? `${d.name} · ${state}` : d.name;
            return (
              <button key={key} className={`plan-dev ${!d.online ? "offline" : isOn(d) ? "on" : ""} ${moving?.id === key ? "moving" : ""}`}
                style={{ left: snap(at[0]), top: snap(at[1]) }} title={label} aria-label={label}
                onPointerDown={(e) => {
                  if (!arranging || e.button !== 0) return;
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  drag.current = { id: key, x: e.clientX, y: e.clientY, to: null };
                }}
                onPointerMove={(e) => dragMove(e, key)}
                onPointerUp={() => {
                  const to = drag.current?.to;
                  drag.current = null;
                  setMoving(null);
                  if (to) onMove(d, room, to);
                }}
                onPointerCancel={() => { drag.current = null; setMoving(null); }}
                onKeyDown={(e) => nudge(e, d, room, at)}
                onClick={(e) => { e.stopPropagation(); if (!arranging) openDevice(d); }}>
                <DeviceIcon device={d} />
              </button>
            );
          });
        })}
      </div>

      <div className="plan-tools" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
        <button onClick={pz.zoomIn} disabled={!pz.canIn} title={t("home.zoomIn")} aria-label={t("home.zoomIn")}><Plus size={17} /></button>
        <button onClick={pz.zoomOut} disabled={!pz.canOut} title={t("home.zoomOut")} aria-label={t("home.zoomOut")}><Minus size={17} /></button>
        <button onClick={pz.reset} disabled={!pz.moved} title={t("home.center")} aria-label={t("home.center")}><LocateFixed size={17} /></button>
        <button className={arranging ? "on" : ""} onClick={() => onArrange(!arranging)} title={t("home.arrange")} aria-label={t("home.arrange")} aria-pressed={arranging}><Move size={17} /></button>
      </div>
    </div>
  );
}
