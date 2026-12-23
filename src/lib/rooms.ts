/**
 * Planta da aba Casa: as 12 regiões da imagem (2D e 3D), tipo de cada cômodo pelo nome
 * e distribuição dos cômodos do usuário nas regiões.
 */
import plan2d from "../../assets/plan-2d.webp";
import { Room } from "./api";
import { HOUSE } from "./house";
import { t } from "./i18n";

export type PlanView = "3d" | "2d";
export type RoomKind = "living" | "dining" | "bedroom" | "kitchen" | "bathroom" | "office" | "balcony" | "garage" | "garden" | "hall";
export type Point = [number, number];
/** Região clicável e ponto de referência dos ícones, em pixels da imagem. */
type Region = { polygon: Point[]; anchor: Point };
export type Spot = { id: string; kind: RoomKind; label: string; pos?: string; region: Record<PlanView, Region> };

/** `area` (x0, y0, x1, y1) é o retângulo da casa: os polígonos da 3D vão até a borda da imagem. */
export const PLANS: Record<PlanView, { w: number; h: number; area: [number, number, number, number] }> = {
  "3d": { w: HOUSE.w, h: HOUSE.h, area: [155, 44, 1168, 1150] },
  "2d": { w: 1036, h: 1180, area: [0, 0, 1036, 1180] },
};
export const PLAN_2D = plan2d;

const rect = (x0: number, y0: number, x1: number, y1: number): Region => ({ polygon: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], anchor: [(x0 + x1) / 2, (y0 + y1) / 2 - 20] });

/** Tipo, nome e região na planta 2D de cada id do rooms.json, que traz as regiões da 3D. */
const INFO: Record<string, { kind: RoomKind; label?: string; pos?: string; flat: Region }> = {
  bedroom_1: { kind: "bedroom", pos: "topLeft", flat: rect(40, 38, 352, 340) },
  bathroom_1: { kind: "bathroom", pos: "left", flat: rect(40, 358, 246, 515) },
  bedroom_2: { kind: "bedroom", pos: "left", flat: rect(40, 535, 342, 733) },
  garage: { kind: "garage", flat: rect(40, 753, 342, 1095) },
  bedroom_3: { kind: "bedroom", pos: "topRight", flat: rect(681, 38, 996, 345) },
  bathroom_2: { kind: "bathroom", pos: "right", flat: rect(771, 362, 996, 518) },
  bedroom_4: { kind: "bedroom", pos: "right", flat: rect(684, 536, 996, 855) },
  kitchen: { kind: "kitchen", flat: rect(368, 78, 665, 370) },
  dining: { kind: "dining", flat: rect(363, 370, 665, 570) },
  living: { kind: "living", flat: rect(363, 570, 665, 855) },
  entry: { kind: "hall", label: "entry", flat: rect(363, 875, 515, 1165) },
  porch: { kind: "balcony", flat: rect(573, 880, 998, 1022) },
};

export const SPOTS: Spot[] = HOUSE.rooms.map((r) => {
  const { flat, label, ...info } = INFO[r.id];
  return { id: r.id, ...info, label: label ?? info.kind, region: { "3d": { polygon: r.polygon as Point[], anchor: r.anchor as Point }, "2d": flat } };
});
/** Valor de Room.spot para deixar o cômodo fora da planta. */
export const NO_SPOT = "none";

/** Posições da primeira versão da planta, ainda possíveis na configuração salva. */
const OLD_SPOTS: Record<string, string> = {
  "bedroom-tl": "bedroom_1", "bedroom-tr": "bedroom_3", "bedroom-l": "bedroom_2", "bedroom-r": "bedroom_4",
  "bathroom-l": "bathroom_1", "bathroom-r": "bathroom_2", balcony: "porch", garden: "porch",
};
export const spotOf = (r: Room) => OLD_SPOTS[r.spot ?? ""] ?? r.spot ?? "";

/** Região sob um ponto (x e y de 0 a 1), ou undefined fora de todas. */
export function spotAt(view: PlanView, [nx, ny]: Point): Spot | undefined {
  const x = nx * PLANS[view].w;
  const y = ny * PLANS[view].h;
  return SPOTS.find(({ region }) => {
    const p = region[view].polygon;
    let inside = false;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const [xi, yi] = p[i];
      const [xj, yj] = p[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  });
}

const PER_ROW = 3;
/** Lugar de um aparelho (0 a 1): o escolhido pelo usuário ou em fileiras abaixo do marcador do cômodo. */
export function devicePoint(view: PlanView, s: Spot, r: Room, id: string, index: number, total: number): Point {
  const saved = r.device_pos?.[`${view}:${id}`];
  if (saved) return saved;
  const { w, h } = PLANS[view];
  const [ax, ay] = s.region[view].anchor;
  const row = Math.floor(index / PER_ROW);
  const inRow = Math.min(PER_ROW, total - row * PER_ROW);
  return [(ax + ((index % PER_ROW) - (inRow - 1) / 2) * w * 0.062) / w, (ay + w * (0.066 + row * 0.062)) / h];
}

export const spotLabel = (s: Spot) => (s.pos ? `${t(`room.${s.label}`)} (${t(`pos.${s.pos}`)})` : t(`room.${s.label}`));

/** Minúsculas e sem acentos, mantendo alfabetos não latinos. */
const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/ß/g, "ss");

/** Palavras por tipo nos idiomas do app. A ordem importa: "sala de jantar" antes de "sala". */
const KIND_WORDS: [RoomKind, string[]][] = ([
  ["dining", ["jantar", "dining", "comedor", "salle a manger", "esszimmer", "sala da pranzo", "столов", "餐厅", "ダイニング"]],
  ["bathroom", ["banheiro", "lavabo", "bathroom", "toilet", "bano", "salle de bain", "badezimmer", "bagno", "ванн", "туалет", "浴室", "卫生间", "洗手间", "バスルーム", "風呂", "トイレ"]],
  ["kitchen", ["cozinha", "kitchen", "cocina", "cuisine", "kuche", "cucina", "кухн", "厨房", "キッチン", "台所"]],
  ["office", ["escritorio", "office", "oficina", "despacho", "bureau", "arbeitszimmer", "buro", "ufficio", "кабинет", "офис", "书房", "办公", "書斎", "オフィス"]],
  ["living", ["sala", "living", "salon", "wohnzimmer", "soggiorno", "salotto", "гостин", "客厅", "リビング", "居間"]],
  ["bedroom", ["quarto", "suite", "bedroom", "dormitorio", "habitacion", "chambre", "schlafzimmer", "camera da letto", "cameretta", "спальн", "卧室", "寝室"]],
  ["garage", ["garagem", "garage", "garaje", "гараж", "车库", "ガレージ", "車庫"]],
  ["balcony", ["varanda", "sacada", "balcony", "porch", "balcon", "terraza", "balkon", "terrasse", "balcone", "балкон", "веранд", "阳台", "ベランダ", "バルコニー"]],
  ["garden", ["jardim", "quintal", "garden", "yard", "jardin", "garten", "giardino", "сад", "花园", "庭"]],
  ["hall", ["corredor", "hallway", "corridor", "pasillo", "couloir", "flur", "corridoio", "коридор", "走廊", "廊下", "hall", "entrada", "entrance", "entree", "eingang", "ingresso", "прихож", "玄关", "玄関"]],
] as [RoomKind, string[]][]).map(([k, ws]) => [k, ws.map(plain)]);

const GUEST = ["hospede", "visita", "guest", "huesped", "invitad", "amis", "gast", "ospiti", "гост", "客房", "ゲスト"].map(plain);
const MAIN = ["principal", "suite", "casal", "master", "main", "hauptschlaf", "matrimoniale", "главн", "主卧", "主寝室"].map(plain);
const has = (s: string, ws: string[]) => ws.some((w) => s.includes(w));

/** Tipo do cômodo (ou do nome de um aparelho) pelas palavras conhecidas. */
export function kindOf(name: string): RoomKind | undefined {
  const n = plain(name);
  return KIND_WORDS.find(([, ws]) => has(n, ws))?.[0];
}

/** Posições preferidas para um cômodo sem escolha manual, em ordem. */
function candidates(name: string): string[] {
  const kind = kindOf(name);
  const n = plain(name);
  if (kind === "office") return ["bedroom_2", "bedroom_4", "bedroom_1"];
  if (kind === "bedroom" || (!kind && has(n, GUEST))) {
    if (has(n, GUEST)) return ["bedroom_1", "bedroom_2", "bedroom_4", "bedroom_3"];
    return ["bedroom_3", "bedroom_4", "bedroom_2", "bedroom_1"];
  }
  if (kind === "garden") return ["porch"];
  return SPOTS.filter((s) => s.kind === kind).map((s) => s.id);
}

/** Distribui os cômodos: primeiro as escolhas manuais, depois os nomes mais específicos. */
export function placeRooms(rooms: Room[]): Map<string, Room> {
  const placed = new Map<string, Room>();
  const auto: Room[] = [];
  for (const r of rooms) {
    const spot = spotOf(r);
    if (spot === NO_SPOT) continue;
    if (SPOTS.some((s) => s.id === spot) && !placed.has(spot)) placed.set(spot, r);
    else auto.push(r);
  }
  const rank = (r: Room) => { const n = plain(r.name); return has(n, MAIN) || has(n, GUEST) ? 0 : kindOf(r.name) === "office" ? 2 : 1; };
  for (const r of [...auto].sort((a, b) => rank(a) - rank(b))) {
    const id = candidates(r.name).find((c) => !placed.has(c));
    if (id) placed.set(id, r);
  }
  return placed;
}
