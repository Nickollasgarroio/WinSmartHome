import { useState } from "react";
import fallback from "../../assets/device-generic.png";
import { Device, iconUrl } from "../lib/api";
import { categoryArt } from "./CategoryArt";

/** Imagem do aparelho: a da Tuya; sem ela (ou se falhar), a ilustração da categoria; senão, a genérica. */
export function DeviceIcon({ device }: { device: Device }) {
  const url = iconUrl(device);
  const [failed, setFailed] = useState("");
  const art = categoryArt(device.id.startsWith("lg:") ? "lg" : device.category);
  if (url && failed !== url) return <span className="dev-icon"><img src={url} alt="" onError={() => setFailed(url)} /></span>;
  return <span className="dev-icon">{art ?? <img src={fallback} alt="" />}</span>;
}
