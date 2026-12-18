import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, X } from "lucide-react";

export function TitleBar({ title }: { title: string }) {
  const win = getCurrentWindow();
  return (
    <header className="titlebar" data-tauri-drag-region>
      <h1 data-tauri-drag-region>{title}</h1>
      <div className="win-controls">
        <button onClick={() => win.minimize()} aria-label="Minimizar"><Minus size={16} /></button>
        <button onClick={() => win.toggleMaximize()} aria-label="Maximizar"><Square size={13} /></button>
        <button className="close" onClick={() => win.hide()} aria-label="Fechar para a bandeja"><X size={17} /></button>
      </div>
    </header>
  );
}
