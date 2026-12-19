import { useEffect, useRef, useState } from "react";
import { Bluetooth, Loader2, Smartphone, Sparkles, Wifi, X } from "lucide-react";
import { api, Device } from "../lib/api";

/**
 * Pareamento de dispositivos novos.
 * Dispositivos Tuya são pareados pelo app Smart Life (ele usa o Bluetooth/Wi-Fi do celular e envia a
 * senha do Wi-Fi ao aparelho). Como a conta está vinculada ao projeto, eles aparecem aqui sozinhos:
 * este modal fica procurando e mostra os novos assim que surgem.
 */
export function AddDevice({ devices, onClose, onFound }: { devices: Device[]; onClose: () => void; onFound: (d: Device[]) => void }) {
  const known = useRef(new Set(devices.map((d) => d.id)));
  const [found, setFound] = useState<Device[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const tick = async () => {
      try {
        const list = await api.listDevices();
        const news = list.filter((d) => !known.current.has(d.id));
        if (news.length) {
          news.forEach((d) => known.current.add(d.id));
          setFound((f) => [...f, ...news]);
          onFound(list);
        }
        setError(null);
      } catch (e) {
        setError(String(e));
      }
    };
    const t = window.setInterval(tick, 5000);
    return () => window.clearInterval(t);
  }, [onFound]);

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <button className="modal-x" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        <h3><Sparkles size={18} /> Adicionar dispositivo</h3>
        <ol className="steps">
          <li><Smartphone size={18} /> Abra o app <b>Smart Life</b> no celular e toque em <b>+ → Adicionar dispositivo</b>.</li>
          <li><Bluetooth size={18} /> Deixe o Bluetooth e a localização do celular ligados: ele encontra aparelhos em modo de pareamento por perto (geralmente pisca rápido após ligar/desligar 3×).</li>
          <li><Wifi size={18} /> Escolha sua rede Wi-Fi de 2,4 GHz e conclua.</li>
        </ol>
        <div className="scan">
          <Loader2 size={18} className="spin" />
          {found.length ? `${found.length} novo(s) dispositivo(s) encontrado(s)!` : "Procurando novos dispositivos na sua conta…"}
        </div>
        {found.map((d) => <div key={d.id} className="found">✓ {d.name}</div>)}
        {error && <div className="alert">{error}</div>}
      </div>
    </div>
  );
}
