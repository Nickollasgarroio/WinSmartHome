import { Cpu, Home, Mic, Settings, Terminal } from "lucide-react";
import logo from "../logo.png";

export type Page = "assistant" | "home" | "devices" | "console" | "settings";

const ITEMS: { id: Page; label: string; icon: typeof Mic }[] = [
  { id: "assistant", label: "Assistente", icon: Mic },
  { id: "home", label: "Casa", icon: Home },
  { id: "devices", label: "Dispositivos", icon: Cpu },
  { id: "settings", label: "Configurações", icon: Settings },
  { id: "console", label: "Console", icon: Terminal },
];

export function Sidebar({ page, onChange, connected }: { page: Page; onChange: (p: Page) => void; connected: boolean | null }) {
  return (
    <aside className="sidebar">
      <div className="brand" data-tauri-drag-region>
        <img src={logo} alt="" />
        <span>WinSmartHome</span>
      </div>
      <nav>
        {ITEMS.map(({ id, label, icon: Icon }) => (
          <button key={id} className={page === id ? "active" : ""} onClick={() => onChange(id)} title={label}>
            <Icon size={20} strokeWidth={1.7} />
            <span className="nav-label">{label}</span>
          </button>
        ))}
      </nav>
      <div className={`conn ${connected ? "ok" : connected === false ? "err" : ""}`}>
        <i />
        <span>{connected ? "Conectado" : connected === false ? "Tuya desconectada" : "Verificando…"}</span>
      </div>
    </aside>
  );
}
