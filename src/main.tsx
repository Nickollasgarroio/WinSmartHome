import React from "react";
import ReactDOM from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import App from "./App";
import { Overlay } from "./Overlay";
import { ScheduleAlert } from "./components/Schedule";
import "./styles.css";
import { installErrorLogging } from "./lib/logger";
import { initI18n } from "./lib/i18n";

installErrorLogging();
initI18n();

const label = getCurrentWindow().label;
const isOverlay = label === "overlay";
const isAlert = label === "alert";
if (isOverlay || isAlert) document.documentElement.classList.add("overlay-mode");

// Avisa o backend que a interface abriu (sem isso ele recarrega a janela, que ficaria em branco)
if (!isOverlay && !isAlert) invoke("ui_ready").catch(() => {});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{isAlert ? <ScheduleAlert standalone /> : isOverlay ? <Overlay /> : <App />}</React.StrictMode>,
);
