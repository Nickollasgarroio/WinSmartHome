/**
 * Comandos do PC e mídia do Windows por voz/texto: pausa, próxima, volume, mudo,
 * modo silencioso, abrir apps, bloquear, suspender, desligar e reiniciar (com confirmação).
 * O Spotify é controlado pelas teclas de mídia do Windows (sem API nem login).
 */
import { invoke } from "@tauri-apps/api/core";
import { Device, Room } from "./api";
import { norm } from "./commands";
import { log } from "./logger";
import { t } from "./i18n";

export type MediaAction = "play_pause" | "next" | "previous" | "stop" | "volume_up" | "volume_down" | "volume_set" | "mute" | "silent";
export type PowerAction = "lock" | "shutdown" | "restart" | "sleep";

export const pcMedia = (action: MediaAction, value?: number) => invoke<void>("pc_media", { action, value: value ?? null });
export const pcOpen = (name: string) => invoke<void>("pc_open", { name });
export const pcPower = (action: PowerAction) => invoke<void>("pc_power", { action });

const has = (s: string, re: RegExp) => re.test(s);
const MEDIA = /\b(musica|music|musique|musik|cancion|canzone|song|faixa|track|video|spotify|midia|media|podcast)\b/;
const PC = /\b(pc|computador|computer|ordenador|ordinateur|rechner|windows|notebook|laptop|maquina)\b/;
const VOLUME = /\b(volume|volumen|lautstarke|som|sound|audio|suono)\b/;

/** Interpreta um comando do PC. Devolve null se não for um. */
export function parsePc(text: string, devices: Device[] = [], rooms: Room[] = []):
  | { kind: "media"; action: MediaAction; value?: number }
  | { kind: "power"; action: PowerAction }
  | { kind: "open"; name: string }
  | null {
  const s = ` ${norm(text).replace(/[?,.]/g, " ").replace(/\s+/g, " ").trim()} `;
  // Um aparelho ou cômodo com o mesmo nome tem prioridade ("desliga o computador" numa tomada)
  const names = [...devices.map((d) => norm(d.name)), ...rooms.map((r) => norm(r.name))];
  const clash = (w: string) => names.some((n) => n && (n.includes(w) || w.includes(n)));

  const pcWord = s.match(PC)?.[1];
  if (pcWord && !clash(pcWord)) {
    if (has(s, /\b(bloque|bloquei|lock|verrouill|sperr|blocca)/)) return { kind: "power", action: "lock" };
    if (has(s, /\b(reinici|restart|reboot|redemarr|neustart|neu starten|riavvia)/)) return { kind: "power", action: "restart" };
    if (has(s, /\b(suspend|hibern|dormir|sleep|veille|ruhezustand|sospend)/)) return { kind: "power", action: "sleep" };
    if (has(s, /\b(deslig|shut ?down|turn off|power off|apag|eteins|herunterfahr|ausschalt|spegn)/)) return { kind: "power", action: "shutdown" };
  }
  if (has(s, /\b(bloque(ia|ar|a)? a tela|lock (the )?screen|bloquear pantalla|verrouille l ecran|bildschirm sperren|blocca lo schermo)\b/)) return { kind: "power", action: "lock" };

  if (has(s, /\b(modo silencioso|silent mode|modo silencio|mode silencieux|lautlos|modalita silenziosa|silencia o pc|silencia tudo)\b/)) return { kind: "media", action: "silent" };
  const volWord = s.match(VOLUME)?.[1];
  if ((volWord && !clash(volWord)) || has(s, /\b(mudo|mute|unmute|muet|stumm|muto)\b/)) {
    if (has(s, /\b(mudo|mute|unmute|muet|stumm|muto|silencia)/)) return { kind: "media", action: "mute" };
    const n = s.match(/\b(\d{1,3})\b/);
    if (n) return { kind: "media", action: "volume_set", value: Math.min(100, +n[1]) };
    if (has(s, /\b(aument|sobe|subir|increas|raise|up|alto|mais|plus|lauter|alza|aumenta|monte)/)) return { kind: "media", action: "volume_up" };
    if (has(s, /\b(diminu|abaix|baix|decreas|lower|down|menos|leiser|abbass|moins|bajar|reduz)/)) return { kind: "media", action: "volume_down" };
  }

  const media = has(s, MEDIA);
  const short = s.trim().split(" ").length <= 3;
  if ((media || short) && has(s, /\b(proxima|next|siguiente|suivante?|nachste|nachstes|prossima|pula|pular|skip|avanca)\b/)) return { kind: "media", action: "next" };
  if (media && has(s, /\b(anterior|previous|precedente?|vorherige?|volta|voltar|back)\b/)) return { kind: "media", action: "previous" };
  if ((media || short) && has(s, /\b(pausa|pausar|pause|pausieren|pausa la|para a musica|stop the music)\b/)) return { kind: "media", action: "play_pause" };
  if (media && has(s, /\b(toca|tocar|play|continua|continuar|resume|reproduz|reanuda|reprend|weiter|riprendi|despausa)\b/)) return { kind: "media", action: "play_pause" };

  const open = s.trim().match(/^(?:abre|abrir|abra|open|launch|start|inicia|iniciar|executa|executar|ouvre|offne|apri|lancia|abreme)\s+(?:o |a |the |el |la |le |l |den |die |das |il |lo |app |aplicativo |programa )?(.+)$/);
  if (open) {
    const name = open[1].trim();
    if (name && !clash(name)) return { kind: "open", name };
  }
  return null;
}

/** Executa um comando do PC já interpretado e devolve a resposta para o usuário. */
export async function handlePc(text: string, devices: Device[], rooms: Room[]): Promise<string | null> {
  const p = parsePc(text, devices, rooms);
  if (!p) return null;
  log("info", "pc", `"${text}" → ${JSON.stringify(p)}`);
  try {
    if (p.kind === "open") {
      await pcOpen(p.name);
      return t("pc.opened", { name: p.name });
    }
    if (p.kind === "power") {
      if ((p.action === "shutdown" || p.action === "restart") && !window.confirm(t(p.action === "shutdown" ? "pc.confirmShutdown" : "pc.confirmRestart"))) {
        log("info", "pc", `Power action "${p.action}" cancelled by the user`);
        return t("pc.cancelled");
      }
      await pcPower(p.action);
      return t(`pc.power.${p.action}`);
    }
    await pcMedia(p.action, p.value);
    return p.action === "volume_set" ? t("pc.volumeSet", { n: p.value ?? 0 }) : t(`pc.media.${p.action}`);
  } catch (e) {
    log("error", "pc", `"${text}" failed: ${e}`);
    return String(e);
  }
}
