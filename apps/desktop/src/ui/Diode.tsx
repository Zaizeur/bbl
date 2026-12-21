import type { Diode as DiodeColor } from "@bbl/contracts";

/** Libellé et symbole de chaque état : la couleur n'est jamais la seule information. */
export const DIODE_META: Record<DiodeColor, { label: string; symbol: string }> = {
  grey: { label: "Pas commencée", symbol: "○" },
  blue: { label: "En cours", symbol: "◐" },
  green: { label: "Acquise", symbol: "✓" },
  yellow: { label: "À réviser", symbol: "◷" },
  orange: { label: "Contestée", symbol: "?" },
  red: { label: "Obsolète", symbol: "✕" },
};

export function Diode({ color, size = 20 }: { color: DiodeColor; size?: number }) {
  const { label, symbol } = DIODE_META[color];
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="inline-flex items-center justify-center rounded-full font-bold text-[#070a12]"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.6,
        background: `var(--color-diode-${color})`,
        boxShadow: color === "grey" ? "none" : `0 0 ${size / 2}px var(--color-diode-${color})`,
      }}
    >
      {symbol}
    </span>
  );
}
