import type { LlmRoute, Provider } from "@bbl/contracts";
import type { Dossier } from "../lesson/dossier";
import { buildDesignerInput, checkProject, inert, ProjectDraft, type Measured, type Project } from "./project";
import { DESIGNER_PROMPT_VERSION, DESIGNER_SYSTEM_PROMPT } from "./prompt";

export type DesignerResult =
  | { ok: true; project: Project; model: string }
  | { ok: false; error: "cli_error" | "invalid_schema" | "rate_limited" | "cancelled" | "refused"; message: string; resumeAt?: string };

/** Entrée de l'unique correction : le projet rendu et ce que le contrôle lui reproche. */
export const buildRepairInput = (input: string, draft: ProjectDraft, problems: string[]) => [
  input, "## Correction demandée", "Voici ta première version, puis ce que le contrôle automatique lui reproche. Rends le projet complet corrigé, sans changer ce qui va bien.",
  inert(JSON.stringify(draft)), ...problems.map((p) => inert(`- ${p}`)),
].join("\n");

/** Un appel au Concepteur, le contrôle en code, puis une seule correction si besoin. */
export async function runDesigner(d: Dossier, past: string[], deps: { provider: Provider; route: LlmRoute }, neighbors: Measured[] = []): Promise<DesignerResult> {
  const input = buildDesignerInput(d, past, neighbors);
  const call = (text: string) => deps.provider.call({
    agent: "designer", promptVersion: DESIGNER_PROMPT_VERSION, route: deps.route, systemPrompt: DESIGNER_SYSTEM_PROMPT, input: text, schema: ProjectDraft,
  });
  let res = await call(input);
  if (!res.ok) return res;
  let checked = checkProject(res.value, d);
  if (checked.problems.length > 0) {
    res = await call(buildRepairInput(input, res.value, checked.problems));
    if (!res.ok) return res;
    checked = checkProject(res.value, d);
  }
  if (checked.problems.length > 0) return { ok: false, error: "refused", message: `Projet refusé par le contrôle automatique : ${checked.problems[0]}` };
  return { ok: true, project: checked.project, model: res.usage.model ?? deps.route.model };
}
