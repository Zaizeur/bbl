import { useEffect, useState, type ReactNode } from "react";
import { SCREENS, type ScreenId } from "./screens";

/** Coque de l'app : barre latérale en verre, navigation au clavier, écran actif. */
export function AppShell({ render, banner, tools }: { tools?: (go: (id: ScreenId) => void) => ReactNode; render?: (id: ScreenId, go: (id: ScreenId) => void) => ReactNode; banner?: ReactNode }) {
  const [active, setActive] = useState<ScreenId>("home");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const n = Number(e.key);
      if (e.altKey && n >= 1 && n <= SCREENS.length) setActive(SCREENS[n - 1]!.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const screen = SCREENS.find((s) => s.id === active)!;
  return (
    <div className="flex min-h-screen gap-4 p-4">
      <nav aria-label="Navigation principale" className="glass-1 flex w-56 flex-col gap-1 rounded-2xl p-3">
        <div className="px-3 pt-2 pb-4 text-xl font-semibold tracking-tight">BBL</div>
        {SCREENS.map(({ id, label, icon: Icon }, i) => (
          <button
            key={id}
            type="button"
            aria-current={id === active ? "page" : undefined}
            aria-keyshortcuts={`Alt+${i + 1}`}
            onClick={() => setActive(id)}
            className={`flex items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
              id === active ? "bg-white/10 text-[var(--color-text)]" : "text-[var(--color-text-2)] hover:bg-white/5"
            }`}
          >
            <Icon size={18} aria-hidden />
            {label}
          </button>
        ))}
      </nav>
      <main className="flex min-w-0 flex-1 flex-col gap-4">
        {banner}
        <div className="flex items-start justify-between gap-4 px-2 pt-2">
          <header>
            <h1 className="text-2xl font-semibold">{screen.label}</h1>
            <p className="mt-1 text-sm text-[var(--color-text-2)]">{screen.hint}</p>
          </header>
          {tools?.(setActive)}
        </div>
        {render?.(active, setActive)}
      </main>
    </div>
  );
}
