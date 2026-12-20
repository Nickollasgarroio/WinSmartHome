import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

/** Estado de um modelo pesado (Whisper, Ollama), vindo do backend. */
type Engine = { name: string; state: "loading" | "ready" | "off"; at: number; idle_ms: number; expect_ms: number };

const engines = new Map<string, Engine>();
invoke<Engine[]>("engine_states").then((list) => list.forEach((e) => engines.set(e.name, e))).catch(() => {});
listen<Engine>("engine", (e) => engines.set(e.payload.name, e.payload));

/**
 * Carga do anel do orbe, de 0 a 1.
 * Carregando: enche pela estimativa e só chega a 1 quando todos estão prontos.
 * Prontos: esvazia até o último modelo ser liberado; cada uso volta ao máximo.
 */
export function engineCharge(now = Date.now()): { charge: number; loading: boolean } {
  let loading = false;
  let sum = 0;
  let count = 0;
  let remaining = 0;
  for (const e of engines.values()) {
    if (e.state === "loading") {
      const t = (now - e.at) / Math.max(e.expect_ms, 500);
      sum += 0.95 * (1 - Math.exp(-2.5 * t));
      count++;
      loading = true;
    } else if (e.state === "ready") {
      const left = e.idle_ms > 0 ? 1 - (now - e.at) / e.idle_ms : 1;
      if (left <= 0) continue; // tempo esgotado: o modelo já foi liberado
      sum += 1;
      count++;
      remaining = Math.max(remaining, left);
    }
  }
  if (loading) return { charge: count ? sum / count : 0, loading };
  return { charge: remaining, loading };
}
