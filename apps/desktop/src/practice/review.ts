import { normalizeForQuote } from "@bbl/import";
import { z } from "zod";
import { frenchSpaces } from "../lesson/course";
import type { Dossier } from "../lesson/dossier";
import type { Files } from "./checks";
import { inert, type Project } from "./project";
import type { Metrics } from "./bench";
import { BENCHES } from "./testbed";

export const ReviewDraft = z.object({
  criteria: z.array(z.object({
    id: z.string().max(4), score: z.number().int().min(1).max(5), quote: z.string().max(600).nullable(),
    comment: z.string().min(1).max(900), advice: z.string().max(600).nullable(),
  })).min(1).max(5),
  summary: z.string().min(1).max(900),
  next: z.string().min(1).max(500),
});
export type ReviewDraft = z.infer<typeof ReviewDraft>;
/** Format JSON de practice_run.review : les critères dans l'ordre de la grille. */
export type Review = ReviewDraft;

/** Spec : la revue atteint 4 sur 5. Un critère sous 3 ne se rattrape pas avec les autres. */
const PASS_AVERAGE = 4;
const PASS_MIN = 3;
const QUOTED_FROM = 4;
const MAX_CHARS = 60_000;

const percent = (n: number) => `${Math.round(n * 100)} %`;
export const describeMetrics = (m: Metrics) => (["before", "after"] as const).map((k) => {
  const { score, tokens, seconds } = m[k];
  return `${k === "before" ? "Avant" : "Après"} : ${[percent(score), ...(tokens === null ? [] : [`${tokens} tokens`]), ...(seconds === null ? [] : [`${seconds} s`])].join(", ")}`;
});

const MAX_GIVEN = 20_000;
/** Fichiers écrits par l'app et cités par le projet : sans eux, « un seul changement par rapport au départ » ne se juge pas. */
function givenFiles(p: Project, files: Files): [string, string][] {
  const cited = [...p.steps.map((s) => s.instruction), ...p.criteria.flatMap((c) => [c.good, c.weak])].join("\n");
  const given = [...Object.entries(p.testbed ? BENCHES[p.testbed].files : {}), ...p.starter.map((f): [string, string] => [f.path, f.content])];
  let room = MAX_GIVEN;
  return given.filter(([path, text]) => {
    if (path in files || !cited.includes(path) || text.length > room) return false;
    room -= text.length;
    return true;
  });
}

/** Entrée du Relecteur, ou null si le travail est trop long pour être relu en entier. */
export function buildReviewInput(p: Project, d: Dossier, files: Files, metrics: Metrics | null): string | null {
  if (Object.values(files).reduce((n, t) => n + t.length, 0) > MAX_CHARS) return null;
  const used = new Set(p.steps.flatMap((s) => s.claimIds));
  return [
    "<projet>",
    inert(`${p.title}\nObjectif : ${p.objective}\nSituation : ${p.scenario}`),
    ...p.steps.map((s, i) => inert(`Étape ${i + 1}, ${s.title} : ${s.instruction}`)),
    "Grille :",
    ...p.criteria.map((c, i) => inert(`C${i + 1}. ${c.title}\n   Réussi : ${c.good}\n   Faible : ${c.weak}`)),
    "</projet>",
    "## Faits du dossier",
    ...d.claims.filter((c) => used.has(c.id)).map((c) => inert(`- ${c.text}`)),
    "## Mesures calculées par l'application",
    ...(metrics ? describeMetrics(metrics).concat(p.testbed ? `Sur ${BENCHES[p.testbed].size} ${BENCHES[p.testbed].items} : un écart de un ou deux points sur ${BENCHES[p.testbed].size * 2} ne prouve rien.` : []) : ["aucune"]),
    ...givenFiles(p, files).map(([path, text]) => `<fichier_depart nom="${path}">\n${inert(text)}\n</fichier_depart>`),
    "## Travail de la personne",
    ...Object.entries(files).map(([path, text]) => `<fichier nom="${path}">\n${inert(text)}\n</fichier>`),
  ].join("\n");
}

/** Contrôle de la relecture (code) : grille complète, extraits présents dans les fichiers. La note finale est calculée ici, pas par le modèle. */
export function checkReview(draft: ReviewDraft, p: Project, files: Files): { review: Review; score: number; passed: boolean } | { problem: string } {
  const criteria = p.criteria.map((_, i) => draft.criteria.filter((c) => c.id.trim().toUpperCase() === `C${i + 1}`));
  if (criteria.some((c) => c.length !== 1) || draft.criteria.length !== p.criteria.length) return { problem: "La relecture ne suit pas la grille du projet. Relance-la." };
  const texts = Object.values(files).map((t) => normalizeForQuote(inert(t)));
  const found = (raw: string | null) => {
    const q = normalizeForQuote(raw ?? "").replace(/^["']|["']$/g, "").replace(/(\.\.\.|…)$/, "").trim();
    return q.length >= 12 && texts.some((t) => t.includes(q));
  };
  const list = criteria.map((c) => c[0]!);
  if (list.some((c) => c.score >= QUOTED_FROM && !found(c.quote))) return { problem: "La relecture cite un passage absent de tes fichiers : elle n'est pas fiable. Relance-la." };
  const score = list.reduce((n, c) => n + c.score, 0) / list.length;
  return {
    // Un extrait introuvable n'est pas montré comme venant des fichiers.
    review: frenchSpaces({ ...draft, criteria: list.map((c) => ({ ...c, quote: found(c.quote) ? c.quote : null })) }),
    score, passed: score >= PASS_AVERAGE && list.every((c) => c.score >= PASS_MIN),
  };
}
