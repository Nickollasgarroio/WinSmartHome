import { DeviceIcon } from "../components/DeviceIcon";
import { useState } from "react";
import { Check, Pencil, Plus, Power, Trash2, Wand2, X } from "lucide-react";
import { Device, Room } from "../lib/api";
import { executeIntent } from "../lib/devices";
import { norm } from "../lib/commands";

type Props = { devices: Device[]; rooms: Room[]; saveRooms: (r: Room[]) => Promise<void>; openDevice: (d: Device) => void; reload: () => void };

/** Palavras de cômodo comuns, para sugerir cômodos a partir dos nomes dos aparelhos. */
const ROOM_HINTS: [string, string[]][] = [
  ["Sala", ["sala", "living"]], ["Quarto", ["quarto", "bedroom", "suite"]], ["Cozinha", ["cozinha", "kitchen"]],
  ["Banheiro", ["banheiro", "bathroom", "lavabo"]], ["Escritório", ["escritorio", "office"]], ["Varanda", ["varanda", "balcony", "sacada"]],
  ["Garagem", ["garagem", "garage"]], ["Jardim", ["jardim", "garden", "quintal"]], ["Corredor", ["corredor", "hall"]],
];

const newId = () => Math.random().toString(36).slice(2, 10);

export function Home({ devices, rooms, saveRooms, openDevice, reload }: Props) {
  const [editing, setEditing] = useState<Room | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const byId = new Map(devices.map((d) => [d.id, d]));
  const assigned = new Set(rooms.flatMap((r) => r.device_ids));
  const unassigned = devices.filter((d) => !assigned.has(d.id));

  function suggest() {
    const next = [...rooms];
    for (const d of unassigned) {
      const n = norm(d.name);
      const hit = ROOM_HINTS.find(([, ws]) => ws.some((w) => n.includes(w)));
      if (!hit) continue;
      let room = next.find((r) => r.name === hit[0]);
      if (!room) next.push((room = { id: newId(), name: hit[0], icon: "", device_ids: [] }));
      room.device_ids = [...room.device_ids, d.id];
    }
    saveRooms(next);
  }

  async function roomPower(r: Room, on: boolean) {
    setBusy(r.id);
    await executeIntent(r.device_ids.map((id) => byId.get(id)).filter((d): d is Device => !!d && d.online), { power: on });
    setBusy(null);
    reload();
  }

  return (
    <section className="home">
      <div className="toolbar">
        <span className="count">{rooms.length} cômodos · {unassigned.length} aparelhos sem cômodo</span>
        {unassigned.length > 0 && <button className="btn ghost" onClick={suggest}><Wand2 size={16} /> Sugerir pelos nomes</button>}
        <button className="btn primary" onClick={() => setEditing({ id: newId(), name: "", icon: "", device_ids: [] })}><Plus size={16} /> Novo cômodo</button>
      </div>

      {!rooms.length && <div className="empty">Crie cômodos para controlar vários aparelhos juntos: "apaga a sala", "luz do quarto em 30%".</div>}

      <div className="rooms">
        {rooms.map((r) => {
          const ds = r.device_ids.map((id) => byId.get(id)).filter((d): d is Device => !!d);
          return (
            <article key={r.id} className="room">
              <header>
                <h3>{r.name}</h3>
                <span className="hint">{ds.length} aparelhos</span>
                <button className="icon-btn" onClick={() => setEditing(r)} aria-label="Editar"><Pencil size={15} /></button>
              </header>
              <div className="room-devs">
                {ds.map((d) => <button key={d.id} className={`room-dev ${d.online ? "" : "offline"}`} onClick={() => openDevice(d)}>{d.name}</button>)}
              </div>
              <div className="room-actions">
                <button className="btn ghost" disabled={busy === r.id} onClick={() => roomPower(r, true)}><Power size={15} /> Ligar tudo</button>
                <button className="btn ghost" disabled={busy === r.id} onClick={() => roomPower(r, false)}>Desligar tudo</button>
              </div>
            </article>
          );
        })}
      </div>

      {editing && (
        <div className="modal-bg" onClick={() => setEditing(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <button className="modal-x" onClick={() => setEditing(null)} aria-label="Fechar"><X size={18} /></button>
            <h3>{rooms.some((r) => r.id === editing.id) ? "Editar cômodo" : "Novo cômodo"}</h3>
            <label className="field">Nome<input autoFocus value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="Ex: Sala" /></label>
            <div className="pick-heading">Dispositivos <span>{editing.device_ids.length} de {devices.length}</span></div>
            <div className="pick-list">
              {!devices.length && <span className="hint">Nenhum dispositivo disponível.</span>}
              {devices.map((d) => {
                const other = rooms.find((r) => r.id !== editing.id && r.device_ids.includes(d.id));
                const checked = editing.device_ids.includes(d.id);
                return (
                  <label key={d.id} className={checked ? "pick selected" : "pick"}>
                    <DeviceIcon device={d} />
                    <span className="pick-name">{d.name}{other && <small>Em {other.name}</small>}</span>
                    <input type="checkbox" checked={checked} onChange={() => setEditing({ ...editing, device_ids: checked ? editing.device_ids.filter((x) => x !== d.id) : [...editing.device_ids, d.id] })} />
                  </label>
                );
              })}
            </div>
            <div className="actions">
              {rooms.some((r) => r.id === editing.id) && (
                <button className="btn ghost danger" onClick={() => { saveRooms(rooms.filter((r) => r.id !== editing.id)); setEditing(null); }}><Trash2 size={15} /> Excluir</button>
              )}
              <button className="btn primary" disabled={!editing.name.trim()} onClick={() => {
                const r = { ...editing, name: editing.name.trim() };
                saveRooms(rooms.some((x) => x.id === r.id) ? rooms.map((x) => (x.id === r.id ? r : x)) : [...rooms, r]);
                setEditing(null);
              }}><Check size={15} /> Salvar</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
