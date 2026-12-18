import { Cpu, Mic, Settings } from "lucide-react";
import logo from "../logo.png";

export type Page = "assistant" | "devices" | "settings";

const ITEMS: { id: Page; label: string; icon: typeof Mic }[] = [
  { id: "assistant", label: "Assistente", icon: Mic },
  { id: "devices", label: "Dispositivos Tuya", icon: Cpu },
  { id: "settings", label: "Configurações", icon: Settings },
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
          <button key={id} className={page === id ? "active" : ""} onClick={() => onChange(id)}>
            <Icon size={20} strokeWidth={1.7} />
            {label}
          </button>
        ))}
      </nav>
      <div className={`conn ${connected ? "ok" : connected === false ? "err" : ""}`}>
        <i />
        {connected ? "Conectado" : connected === false ? "Tuya desconectada" : "Verificando…"}
      </div>
    </aside>
  );
}
