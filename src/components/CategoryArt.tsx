/**
 * Ilustrações genéricas por categoria de aparelho, desenhadas para o WinSmartHome
 * (autoria própria, mesma licença do projeto; ver docs/ASSETS.md). Usadas quando o
 * aparelho não traz imagem própria (ex.: LG) ou quando a imagem da Tuya falha.
 */
import type { ReactNode } from "react";

type Art = "bulb" | "ceiling" | "lamp" | "strip" | "plug" | "powerstrip" | "switch" | "ac" | "curtain" | "fan" | "sensor" | "motion" | "thermo" | "camera" | "purifier";

const BY_CATEGORY: Record<string, Art> = {
  dj: "bulb", xdd: "ceiling", fwd: "lamp", dd: "strip", dc: "strip",
  cz: "plug", pc: "powerstrip", kg: "switch", tgkg: "switch", tgq: "switch",
  kt: "ac", infrared_ac: "ac", lg: "ac", wk: "thermo",
  cl: "curtain", clkg: "curtain", fs: "fan",
  mcs: "sensor", pir: "motion", wsdcg: "thermo", sp: "camera",
  kj: "purifier", jsq: "purifier", cs: "purifier",
};

const A = "var(--cyan)"; // cor de destaque

const ART: Record<Art, ReactNode> = {
  bulb: <>
    <path d="M24 7a12 12 0 0 0-7 21.7c1.3 1 2 2.4 2 4V34h10v-1.3c0-1.6.7-3 2-4A12 12 0 0 0 24 7Z" />
    <path d="M19 38h10M20.5 42h7" />
    <path d="M21 25l3-5 3 5" stroke={A} />
  </>,
  ceiling: <>
    <path d="M24 6v8" />
    <path d="M8 26c0-6.6 7.2-12 16-12s16 5.4 16 12Z" />
    <path d="M14 32l-2 4M24 32v5M34 32l2 4" stroke={A} />
  </>,
  lamp: <>
    <path d="M16 8h16l5 14H11Z" />
    <path d="M24 22v16M15 41h18" />
    <path d="M18 27c2 1.3 4 2 6 2s4-.7 6-2" stroke={A} />
  </>,
  strip: <>
    <path d="M6 30c6-12 12-12 18 0s12 12 18 0" />
    {[10, 17, 24, 31, 38].map((x, i) => <circle key={x} cx={x} cy={[23, 19.5, 30, 36.5, 33][i]} r="1.8" fill={A} stroke="none" />)}
  </>,
  plug: <>
    <rect x="9" y="9" width="30" height="30" rx="9" />
    <circle cx="18.5" cy="24" r="2" fill={A} stroke="none" />
    <circle cx="29.5" cy="24" r="2" fill={A} stroke="none" />
  </>,
  powerstrip: <>
    <rect x="5" y="17" width="38" height="14" rx="5" />
    {[13, 24, 35].map((x) => <g key={x}><circle cx={x - 2} cy="24" r="1.2" fill={A} stroke="none" /><circle cx={x + 2} cy="24" r="1.2" fill={A} stroke="none" /></g>)}
    <path d="M43 24h2" />
  </>,
  switch: <>
    <rect x="11" y="6" width="26" height="36" rx="5" />
    <rect x="18" y="13" width="12" height="22" rx="3" />
    <path d="M24 16v7" stroke={A} />
  </>,
  ac: <>
    <rect x="5" y="9" width="38" height="17" rx="4" />
    <path d="M11 21h26" />
    <circle cx="36" cy="14.5" r="1.3" fill={A} stroke="none" />
    <path d="M15 31c-1.5 2-1.5 4 0 6M24 31c-1.5 2-1.5 4 0 6M33 31c-1.5 2-1.5 4 0 6" stroke={A} />
  </>,
  curtain: <>
    <path d="M5 8h38" />
    <path d="M9 8c0 12 3 22 8 32H9ZM39 8c0 12-3 22-8 32h8Z" />
    <path d="M17 40c-2-6-2.5-12-2-18M31 40c2-6 2.5-12 2-18" stroke={A} />
  </>,
  fan: <>
    <circle cx="24" cy="20" r="14" />
    <circle cx="24" cy="20" r="2.5" fill={A} stroke="none" />
    <path d="M24 17.5c0-4 1.5-7 4.5-8M26.2 21.3c3.5 2 5.3 4.8 5 8M21.8 21.3c-3.5 2-6.8 2.2-8.8 0" stroke={A} />
    <path d="M24 34v5M17 42h14" />
  </>,
  sensor: <>
    <rect x="10" y="9" width="11" height="30" rx="3" />
    <rect x="27" y="13" width="9" height="22" rx="3" />
    <path d="M21 24h6" stroke={A} strokeDasharray="2 2" />
  </>,
  motion: <>
    <circle cx="24" cy="26" r="8" />
    <circle cx="24" cy="26" r="2.5" fill={A} stroke="none" />
    <path d="M14 14a14 14 0 0 1 20 0M10 9.5a20 20 0 0 1 28 0" stroke={A} />
    <path d="M24 34v6M18 42h12" />
  </>,
  thermo: <>
    <path d="M20 9a4 4 0 0 1 8 0v18.5a8 8 0 1 1-8 0Z" />
    <circle cx="24" cy="34" r="3.5" fill={A} stroke="none" />
    <path d="M24 30V16" stroke={A} />
    <path d="M32 12h4M32 18h4M32 24h4" />
  </>,
  camera: <>
    <circle cx="24" cy="19" r="12" />
    <circle cx="24" cy="19" r="5" />
    <circle cx="24" cy="19" r="1.6" fill={A} stroke="none" />
    <path d="M18 31l-3 8h18l-3-8" />
  </>,
  purifier: <>
    <rect x="13" y="6" width="22" height="36" rx="6" />
    <path d="M18 14h12M18 18h12M18 22h12" />
    <path d="M20 31c1.3-1.3 2.7-1.3 4 0s2.7 1.3 4 0" stroke={A} />
  </>,
};

/** Ilustração da categoria, ou null se não houver uma específica. */
export function categoryArt(category: string): ReactNode | null {
  const art = BY_CATEGORY[category];
  if (!art) return null;
  return (
    <svg viewBox="0 0 48 48" width="34" height="34" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {ART[art]}
    </svg>
  );
}
