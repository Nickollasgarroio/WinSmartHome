import { Armchair, Bath, BedDouble, Car, DoorOpen, House, Laptop, Sofa, Trees, Utensils, UtensilsCrossed } from "lucide-react";
import { DeviceIcon } from "./DeviceIcon";
import { Device, isOn, LIGHT_CATEGORIES, Room } from "../lib/api";
import { kindOf, PLANS, PlanView, RoomKind, SPOTS, spotStyle } from "../lib/rooms";
import { t } from "../lib/i18n";

const ICONS: Record<RoomKind, typeof House> = {
  living: Sofa, dining: UtensilsCrossed, bedroom: BedDouble, kitchen: Utensils, bathroom: Bath,
  office: Laptop, balcony: Armchair, garage: Car, garden: Trees, hall: DoorOpen,
};

export function RoomIcon({ name, size = 20 }: { name: string; size?: number }) {
  const kind = kindOf(name);
  const Icon = kind ? ICONS[kind] : House;
  return <Icon size={size} strokeWidth={1.8} />;
}

type Props = {
  view: PlanView;
  placed: Map<string, Room>;
  devicesOf: (r: Room) => Device[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  openDevice: (d: Device) => void;
};

/** Planta da casa com um marcador por cômodo e os aparelhos dentro dele. */
export function FloorPlan({ view, placed, devicesOf, selected, onSelect, openDevice }: Props) {
  const plan = PLANS[view];
  return (
    <div className={`plan plan-${view}`} style={{ aspectRatio: `${plan.w} / ${plan.h}` }} onClick={() => onSelect(null)}>
      <img src={plan.src} alt="" draggable={false} />
      {SPOTS.map((s) => {
        const room = placed.get(s.id);
        if (!room) return null;
        const ds = devicesOf(room);
        const lights = ds.filter((d) => LIGHT_CATEGORIES.includes(d.category));
        const lit = lights.some((d) => d.online && isOn(d));
        const light = !lights.length ? "" : lit ? "lit" : "dark";
        // Banheiros são estreitos: cabem menos aparelhos
        const max = s.kind === "bathroom" ? 2 : 4;
        const shown = ds.length > max ? ds.slice(0, max - 1) : ds;
        return (
          <div key={s.id} className={`plan-room ${light} ${selected === room.id ? "selected" : ""}`} style={spotStyle(s, view)}
            onClick={(e) => { e.stopPropagation(); onSelect(room.id); }}>
            <button className="plan-marker" title={room.name} aria-label={room.name} aria-pressed={selected === room.id}>
              <i><RoomIcon name={room.name} size={18} /></i>
              <span>{room.name}</span>
            </button>
            {ds.length > 0 && (
              <div className="plan-devs">
                {shown.map((d) => {
                  const state = !d.online ? t("common.offline") : isOn(d) ? t("common.on") : "";
                  const label = state ? `${d.name} · ${state}` : d.name;
                  return (
                    <button key={d.id} className={`plan-dev ${!d.online ? "offline" : isOn(d) ? "on" : ""}`} title={label} aria-label={label}
                      onClick={(e) => { e.stopPropagation(); openDevice(d); }}>
                      <DeviceIcon device={d} />
                    </button>
                  );
                })}
                {ds.length > shown.length && <span className="plan-dev more">+{ds.length - shown.length}</span>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
