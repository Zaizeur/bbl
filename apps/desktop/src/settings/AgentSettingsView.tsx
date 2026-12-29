import { Effort, Model, Preset } from "@bbl/contracts";
import { useEffect, useState } from "react";
import { GlassPanel } from "../ui/GlassPanel";
import {
  ACTIVE_AGENTS, AGENT_LABELS, EFFORT_LABELS, MODEL_LABELS, PRESET_LABELS, applyPreset, isCustomized, loadSettings, resolveRoute, saveSettings, setAgent,
  type AgentSettings,
} from "./agent-settings";
import { loadLastModels, modelNote, type LastModels } from "./models";

const select = "rounded-lg border border-white/10 bg-[var(--veil)] px-2 py-1 text-sm";

/** Réglages › Agents : préréglage en un clic, puis modèle, effort et activation par agent. */
export function AgentSettingsView({ lastModels = loadLastModels }: { lastModels?: () => Promise<LastModels> }) {
  const [answered, setAnswered] = useState<LastModels>({});
  // Sans base (hors de l'app), la ligne « A répondu » est simplement absente.
  useEffect(() => {
    lastModels().then(setAnswered, () => {});
  }, []);
  const [settings, setSettings] = useState<AgentSettings>(() => loadSettings());
  const update = (s: AgentSettings) => {
    setSettings(s);
    saveSettings(s);
  };

  return (
    <GlassPanel aria-labelledby="agents-title">
      <h2 id="agents-title" className="text-xl font-semibold">Agents</h2>
      <p className="mt-1 text-sm text-[var(--color-text-2)]">
        Chaque agent consomme ton abonnement Claude. Choisis un préréglage, puis ajuste un agent si besoin.
      </p>
      <div role="radiogroup" aria-label="Préréglage" className="mt-4 flex gap-2">
        {Preset.options.map((p) => (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={settings.preset === p}
            onClick={() => update(applyPreset(p))}
            className={`rounded-lg px-3 py-1.5 text-sm ${settings.preset === p ? "bg-white/15" : "bg-white/5 hover:bg-white/10"}`}
          >
            {PRESET_LABELS[p]}
          </button>
        ))}
      </div>
      <table className="mt-6 w-full text-sm">
        <thead className="text-left text-[var(--color-text-2)]">
          <tr>
            <th className="pb-2 font-normal">Agent</th>
            <th className="pb-2 font-normal">Modèle</th>
            <th className="pb-2 font-normal">Effort</th>
            <th className="pb-2 font-normal">Actif</th>
          </tr>
        </thead>
        <tbody>
          {ACTIVE_AGENTS.map((agent) => {
            const route = resolveRoute(settings, agent);
            const { label, stage, role } = AGENT_LABELS[agent];
            const served = answered[agent] ? modelNote(answered[agent], route.model) : null;
            return (
              <tr key={agent} className="border-t border-white/5">
                <td className="py-2 pr-4">
                  <div className="font-medium">
                    {label} <span className="text-xs text-[var(--color-text-2)]">· {stage}</span>
                    {isCustomized(settings, agent) && <span className="ml-2 rounded bg-white/10 px-1.5 text-xs">personnalisé</span>}
                  </div>
                  <div className="text-xs text-[var(--color-text-2)]">{role}</div>
                </td>
                <td>
                  <select aria-label={`Modèle de ${label}`} className={select} value={route.model}
                    onChange={(e) => update(setAgent(settings, agent, { model: Model.parse(e.target.value) }))}>
                    {Model.options.map((m) => <option key={m} value={m}>{MODEL_LABELS[m]}</option>)}
                  </select>
                  {served && (
                    <div className="mt-1 max-w-56 text-xs text-[var(--color-text-2)]">
                      A répondu : {served.name}
                      {served.expected && <div>Attendu : {served.expected}. Si tu n’as rien réglé toi-même, lance « claude update ».</div>}
                    </div>
                  )}
                </td>
                <td>
                  <select aria-label={`Effort de ${label}`} className={select} value={route.effort}
                    onChange={(e) => update(setAgent(settings, agent, { effort: Effort.parse(e.target.value) }))}>
                    {Effort.options.map((m) => <option key={m} value={m}>{EFFORT_LABELS[m]}</option>)}
                  </select>
                </td>
                <td>
                  <input type="checkbox" aria-label={`Activer ${label}`} checked={route.enabled}
                    onChange={(e) => update(setAgent(settings, agent, { enabled: e.target.checked }))} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </GlassPanel>
  );
}
