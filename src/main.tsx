import React from "react";
import ReactDOM from "react-dom/client";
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

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{isAlert ? <ScheduleAlert standalone /> : isOverlay ? <Overlay /> : <App />}</React.StrictMode>,
);
