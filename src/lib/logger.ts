import { api } from "./api";

type Level = "debug" | "info" | "warn" | "error";

/** Envia para o Console do app (e arquivo de log). Nunca lança erro. */
export function log(level: Level, source: string, msg: string) {
  api.logFrontend(level, source, msg).catch(() => {});
}

/** Captura erros não tratados da interface. */
export function installErrorLogging() {
  window.addEventListener("error", (e) => log("error", "ui", `${e.message} (${e.filename?.split("/").pop()}:${e.lineno})`));
  window.addEventListener("unhandledrejection", (e) => log("error", "ui", `Unhandled rejection: ${String(e.reason)}`));
}
