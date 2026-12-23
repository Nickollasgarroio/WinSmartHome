/**
 * Casa 3D da aba Casa: carrega as imagens e compõe a luz de cada cômodo num canvas.
 * As camadas são diferenças de luz, somadas à base apagada ("lighter"), e a silhueta recorta
 * só o resultado final. Nenhuma camada é cortada, movida ou redimensionada.
 * Baseado no renderizador do pacote de assets (assets/house/rooms.json descreve as regiões).
 */
import base from "../../assets/house/base-rgb.png";
import silhouette from "../../assets/house/silhouette.png";
import manifest from "../../assets/house/rooms.json";
import { log } from "./logger";

const LAYERS = import.meta.glob<string>("../../assets/house/light/*.png", { eager: true, import: "default", query: "?url" });

export const HOUSE = { w: manifest.canvas.width, h: manifest.canvas.height, silhouette, rooms: manifest.rooms };
const TRANSITION_MS = manifest.composition.transitionMs;

/**
 * Luz de um cômodo. O renderizador usa só `level`; `color` e `white` já chegam até ele
 * para a futura iluminação colorida e por temperatura de cor.
 */
export type RoomLight = { /** 0 apagado, 1 brilho máximo */ level: number; color?: { h: number; s: number }; /** 0 quente, 100 frio */ white?: number };
export type HouseImages = { base: HTMLImageElement; mask: HTMLImageElement; layers: HTMLImageElement[] };

async function loadImage(url: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

let images: Promise<HouseImages> | null = null;

/** Carrega as imagens uma única vez; chamado cedo, deixa a aba pronta para abrir. */
export function loadHouse(): Promise<HouseImages> {
  return (images ??= (async () => {
    const started = performance.now();
    log("info", "home", "Loading house images");
    try {
      const [b, mask, ...layers] = await Promise.all([base, silhouette, ...HOUSE.rooms.map((r) => LAYERS[`../../${r.layer.replace("assets/", "assets/house/")}`])].map(loadImage));
      log("info", "home", `House images ready (${layers.length} light layers, ${Math.round(performance.now() - started)} ms)`);
      return { base: b, mask, layers };
    } catch (e) {
      images = null; // permite tentar de novo ao reabrir a aba
      log("error", "home", `House images failed to load: ${e}`);
      throw e;
    }
  })());
}

type Channel = { light: RoomLight; value: number; from: number; start: number; duration: number };
const ease = (t: number) => t * t * (3 - 2 * t);

export class HouseRenderer {
  private ctx: CanvasRenderingContext2D;
  private channels = new Map<string, Channel>();
  private frame: number | null = null;

  constructor(canvas: HTMLCanvasElement, private images: HouseImages) {
    canvas.width = HOUSE.w;
    canvas.height = HOUSE.h;
    this.ctx = canvas.getContext("2d")!;
    HOUSE.rooms.forEach((r) => this.channels.set(r.id, { light: { level: 0 }, value: 0, from: 0, start: 0, duration: 0 }));
  }

  /** Aplica a luz de todos os cômodos; os ausentes apagam. Uma transição em curso segue de onde está. */
  setLights(lights: Record<string, RoomLight>, duration = TRANSITION_MS) {
    const now = performance.now();
    let changed = false;
    for (const [id, c] of this.channels) {
      const light = lights[id] ?? { level: 0 };
      const level = Math.min(1, Math.max(0, light.level || 0));
      if (level === c.light.level) continue;
      c.from = c.value = this.sample(c, now);
      c.light = { ...light, level };
      c.start = now;
      c.duration = duration;
      changed = true;
    }
    if (duration <= 0) this.tick(now);
    else if (changed) this.frame ??= requestAnimationFrame(this.tick);
  }

  dispose() {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
  }

  private sample(c: Channel, now: number) {
    if (c.duration <= 0) return c.light.level;
    const t = Math.min(1, Math.max(0, (now - c.start) / c.duration));
    return c.from + (c.light.level - c.from) * ease(t);
  }

  /** Só redesenha durante uma transição. */
  private tick = (now: number) => {
    this.frame = null;
    let animating = false;
    for (const c of this.channels.values()) {
      c.value = this.sample(c, now);
      if (now < c.start + c.duration) animating = true;
      else c.duration = 0;
    }
    this.render();
    if (animating) this.frame = requestAnimationFrame(this.tick);
  };

  private render() {
    const { ctx, images } = this;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, HOUSE.w, HOUSE.h);
    ctx.drawImage(images.base, 0, 0);
    ctx.globalCompositeOperation = "lighter";
    HOUSE.rooms.forEach((r, i) => {
      const { value } = this.channels.get(r.id)!;
      if (value <= 0) return;
      ctx.globalAlpha = value;
      ctx.drawImage(images.layers[i], 0, 0);
    });
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(images.mask, 0, 0);
  }
}
