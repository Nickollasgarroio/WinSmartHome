import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import App from "./App";
import { Overlay } from "./Overlay";
import "./styles.css";
import { installErrorLogging } from "./lib/logger";

installErrorLogging();

const isOverlay = getCurrentWindow().label === "overlay";
if (isOverlay) document.documentElement.classList.add("overlay-mode");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{isOverlay ? <Overlay /> : <App />}</React.StrictMode>,
);
