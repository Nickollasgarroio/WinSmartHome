import { useState } from "react";
import fallback from "../../assets/device-generic.png";
import { Device, iconUrl } from "../lib/api";

export function DeviceIcon({ device }: { device: Device }) {
  const url = iconUrl(device);
  const [failed, setFailed] = useState("");
  return (
    <span className="dev-icon">
      <img src={url && failed !== url ? url : fallback} alt="" onError={() => setFailed(url)} />
    </span>
  );
}
