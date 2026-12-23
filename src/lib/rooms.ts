/**
 * Planta da aba Casa: posições da imagem (2D e 3D), tipo de cada cômodo pelo nome
 * e distribuição dos cômodos do usuário nas posições.
 */
import plan2d from "../../assets/plan-2d.webp";
import plan3d from "../../assets/plan-3d.webp";
import { Room } from "./api";
import { t } from "./i18n";

export type PlanView = "3d" | "2d";
export type RoomKind = "living" | "dining" | "bedroom" | "kitchen" | "bathroom" | "office" | "balcony" | "garage" | "garden" | "hall";
/** x0, y0, x1, y1 em pixels da imagem. */
type Box = [number, number, number, number];
export type Spot = { id: string; kind: RoomKind; pos?: string; box: Record<PlanView, Box> };

export const PLANS: Record<PlanView, { src: string; w: number; h: number }> = {
  "3d": { src: plan3d, w: 1020, h: 1125 },
  "2d": { src: plan2d, w: 1036, h: 1180 },
};

export const SPOTS: Spot[] = [
  { id: "bedroom-tl", kind: "bedroom", pos: "topLeft", box: { "3d": [37, 27, 323, 307], "2d": [40, 38, 352, 340] } },
  { id: "bedroom-tr", kind: "bedroom", pos: "topRight", box: { "3d": [665, 27, 967, 307], "2d": [681, 38, 996, 345] } },
  { id: "bedroom-l", kind: "bedroom", pos: "left", box: { "3d": [40, 490, 320, 671], "2d": [40, 535, 342, 733] } },
  { id: "bedroom-r", kind: "bedroom", pos: "right", box: { "3d": [670, 492, 967, 790], "2d": [684, 536, 996, 855] } },
  { id: "kitchen", kind: "kitchen", box: { "3d": [355, 73, 650, 365], "2d": [368, 78, 665, 370] } },
  { id: "dining", kind: "dining", box: { "3d": [345, 370, 645, 555], "2d": [363, 370, 665, 570] } },
  { id: "living", kind: "living", box: { "3d": [345, 555, 645, 790], "2d": [363, 570, 665, 855] } },
  { id: "bathroom-l", kind: "bathroom", pos: "left", box: { "3d": [40, 322, 237, 473], "2d": [40, 358, 246, 515] } },
  { id: "bathroom-r", kind: "bathroom", pos: "right", box: { "3d": [750, 322, 973, 475], "2d": [771, 362, 996, 518] } },
  { id: "garage", kind: "garage", box: { "3d": [42, 693, 320, 1025], "2d": [40, 753, 342, 1095] } },
  { id: "balcony", kind: "balcony", box: { "3d": [560, 813, 980, 958], "2d": [573, 880, 998, 1022] } },
  { id: "garden", kind: "garden", box: { "3d": [535, 980, 980, 1070], "2d": [518, 1042, 998, 1138] } },
];
/** Valor de Room.spot para deixar o cômodo fora da planta. */
export const NO_SPOT = "none";

/** Posição em % da imagem, para o CSS. */
export function spotStyle(s: Spot, view: PlanView) {
  const { w, h } = PLANS[view];
  const [x0, y0, x1, y1] = s.box[view];
  return { left: `${(x0 / w) * 100}%`, top: `${(y0 / h) * 100}%`, width: `${((x1 - x0) / w) * 100}%`, height: `${((y1 - y0) / h) * 100}%` };
}

export const spotLabel = (s: Spot) => (s.pos ? `${t(`room.${s.kind}`)} (${t(`pos.${s.pos}`)})` : t(`room.${s.kind}`));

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
  ["hall", ["corredor", "hallway", "corridor", "pasillo", "couloir", "flur", "corridoio", "коридор", "走廊", "廊下"]],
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
  if (kind === "office") return ["bedroom-l", "bedroom-r", "bedroom-tl"];
  if (kind === "bedroom" || (!kind && has(n, GUEST))) {
    if (has(n, GUEST)) return ["bedroom-tl", "bedroom-l", "bedroom-r", "bedroom-tr"];
    return ["bedroom-tr", "bedroom-r", "bedroom-l", "bedroom-tl"];
  }
  return SPOTS.filter((s) => s.kind === kind).map((s) => s.id);
}

/** Distribui os cômodos: primeiro as escolhas manuais, depois os nomes mais específicos. */
export function placeRooms(rooms: Room[]): Map<string, Room> {
  const placed = new Map<string, Room>();
  const auto: Room[] = [];
  for (const r of rooms) {
    if (r.spot === NO_SPOT) continue;
    if (SPOTS.some((s) => s.id === r.spot) && !placed.has(r.spot!)) placed.set(r.spot!, r);
    else auto.push(r);
  }
  const rank = (r: Room) => { const n = plain(r.name); return has(n, MAIN) || has(n, GUEST) ? 0 : kindOf(r.name) === "office" ? 2 : 1; };
  for (const r of [...auto].sort((a, b) => rank(a) - rank(b))) {
    const id = candidates(r.name).find((c) => !placed.has(c));
    if (id) placed.set(id, r);
  }
  return placed;
}
