/** Luz de um cômodo na planta a partir do estado real dos aparelhos. */
import { Device, isOn, isWallSwitch, LIGHT_CATEGORIES } from "./api";
import { Caps, stateOf } from "./devices";
import { RoomLight } from "./house";

/** Lâmpada acesa no brilho mínimo ainda aparece na planta. */
const MIN_LEVEL = 0.08;

/** Aparelhos que iluminam: as lâmpadas; sem nenhuma, os interruptores de parede. */
export function lightSources(devices: Device[]): Device[] {
  const lamps = devices.filter((d) => LIGHT_CATEGORIES.includes(d.category));
  return lamps.length ? lamps : devices.filter(isWallSwitch);
}

/** Vale a lâmpada mais forte do cômodo. Sem luz acesa e online, o cômodo fica escuro. */
export function roomLight(devices: Device[], caps: Map<string, Caps>): RoomLight {
  let best: RoomLight = { level: 0 };
  for (const d of lightSources(devices)) {
    if (!d.online || !isOn(d)) continue;
    const c = caps.get(d.id);
    const st = c && stateOf(d, c);
    // Numa cena o brilho informado é o do modo branco, sem relação com a cena
    const pct = !st || (st.mode && !["white", "colour"].includes(st.mode)) ? 100 : st.brightness ?? 100;
    const level = Math.min(1, Math.max(MIN_LEVEL, pct / 100));
    if (level > best.level) best = { level, color: st?.color, white: st?.color ? undefined : st?.white };
  }
  return best;
}
