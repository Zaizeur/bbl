import { normalizeForQuote } from "@bbl/import";
import { z } from "zod";
import { frenchSpaces } from "../lesson/course";
import { excludedClaims, overlaps, usableClaims, type Dossier } from "../lesson/dossier";
import { Check, runCheck, type CheckResult, type Files } from "./checks";
import { HELD_FILE, RESULT_PATH, runMeasure, type Bench } from "./bench";
import { BENCHES } from "./testbed";

const TextFile = z.object({ path: z.string().min(1).max(120), content: z.string().max(8000) });

const Step = z.object({
  title: z.string().min(1).max(120),
  instruction: z.string().min(1).max(1500),
  /** Commande copiée mot pour mot du dossier, que la personne lance elle-même. */
  command: z.string().max(300).nullable(),
  why: z.string().min(1).max(900),
  image: z.string().min(1).max(400),
  hints: z.array(z.string().min(1).max(500)).min(1).max(2),
  checks: z.array(Check).max(4),
  /** Étape de mesure sur le banc : l'app ajoute elle-même la vérification. */
  measure: z.enum(["before", "after"]).nullable(),
});
const Criterion = z.object({ title: z.string().min(1).max(120), good: z.string().min(1).max(500), weak: z.string().min(1).max(500) });
const Shape = z.object({
  title: z.string().min(1).max(100),
  objective: z.string().min(1).max(300),
  minutes: z.number().int().min(15).max(120),
  scenario: z.string().min(1).max(900),
  criteria: z.array(Criterion).min(3).max(5),
  starter: z.array(TextFile).max(4),
  reference: z.array(TextFile).min(1).max(8),
});

const Testbed = z.enum(["tickets", "documents", "agent"]).nullable();

/** Le projet tel que le Concepteur le rend : ses preuves et ses vérifications sont encore à contrôler. */
export const ProjectDraft = Shape.extend({
  testbed: Testbed,
  steps: z.array(Step.extend({ refs: z.array(z.string()).max(8) })).min(3).max(6),
});
export type ProjectDraft = z.infer<typeof ProjectDraft>;

/** Format JSON de practice_project.project. */
export const Project = Shape.extend({
  testbed: Testbed,
  steps: z.array(Step.extend({ claimIds: z.array(z.string()) })),
});
export type Project = z.infer<typeof Project>;

/** Empêche un texte de tiers de fermer lui-même la balise qui l'encadre. */
export const inert = (s: string) => s.replace(/<(\/?(?:dossier|fichier|projet))/gi, "< $1");

/** Banc sur lequel une compétence voisine a déjà été mesurée. */
export interface Measured {
  skill: string;
  testbed: Bench["id"];
}

/** Entrée du Concepteur. Le numéro d'une affirmation est son rang dans `usableClaims`. */
export function buildDesignerInput(d: Dossier, past: string[], neighbors: Measured[] = []): string {
  const excluded = excludedClaims(d);
  return [
    "Bancs d'essai fournis par l'application :",
    ...Object.values(BENCHES).map((b) => b.brief),
    "## Compétence",
    `${inert(d.skill.title)} (niveau ${d.skill.level})`,
    "## Profil",
    inert(`Niveau : ${d.profile.level} · Outils : ${d.profile.tools.join(", ") || "non précisés"} · Objectif : ${d.profile.goal ?? "non précisé"}`),
    "<dossier>",
    ...usableClaims(d).map((c, i) => inert(`A${i + 1}${c.status === "to_test" ? " [à tester]" : ""}${c.trust === "C" ? " [source non vérifiée]" : ""} ${c.text}\n   Citation : « ${c.quote} »`)),
    "</dossier>",
    "## Points interdits",
    ...(excluded.length > 0 ? excluded.map((c) => inert(`- ${c.text}`)) : ["aucun"]),
    "## Projets déjà proposés",
    ...(past.length > 0 ? past.map((t) => inert(`- ${t}`)) : ["aucun"]),
    ...(neighbors.length > 0 ? ["## Voisines déjà mesurées", ...neighbors.map((n) => inert(`- ${n.skill} : banc « ${n.testbed} »`))] : []),
  ].join("\n");
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;
const READABLE = /\.(md|txt|csv|json|jsonl|ya?ml|toml|tsx?|m?js|py|html|css|sh|ps1)$/i;
/** Mêmes règles que `practice.rs`, qui a le dernier mot : ici elles évitent de proposer un projet infaisable. */
export function isReadablePath(p: string): boolean {
  const parts = p.split("/");
  return p.length <= 120 && parts.length <= 4 && READABLE.test(p) && !/settings\.local\.json$/i.test(p)
    && parts.every((x) => /^[\w.-]+$/.test(x) && !x.endsWith(".") && !RESERVED.test(x.split(".")[0]!) && (!x.startsWith(".") || x === ".claude" || x === ".mcp.json"));
}
/** Un seul sous-dossier et des noms simples : aucun éditeur ni agent n'y lit de réglages ou de consignes. */
export const isStarterPath = (p: string) =>
  isReadablePath(p) && /^depart\/(?!(?:claude|agents|agent|gemini|qwen|warp|crush|skill|conventions|cmakelists|requirements)\.)[a-z0-9_-]+\.(md|txt|csv)$/.test(p);
/** Une case qui commence ainsi est une formule pour un tableur. */
const hasFormula = (csv: string) => /(^|[\n,;\t"])\s*([=@+]|-(?![\d\s]))/.test(csv);

/** Dernier filet, en plus de la règle « commande mot pour mot du dossier » : la personne pourrait recopier ces lignes. */
const HARMFUL = [
  /\b(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\b[^\n]*\|\s*(sudo\s+)?(sh|bash|zsh|iex|python\d?|node|powershell|pwsh)\b/i,
  /\b(iex|invoke-expression)\b/i, /\brm\s+-\w*[rf]/i, /\bremove-item\b[^\n]*-(recurse|force)/i, /\b(del|rd|rmdir)\s+\/[sq]/i,
  /-enc(odedcommand)?\s+[a-z0-9+/=]{16,}/i, /dangerously-skip-permissions/i, /\bset-executionpolicy\b/i, /\breg\s+(add|delete)\b/i,
];

export const toFiles = (list: { path: string; content: string }[]): Files => Object.fromEntries(list.map((f) => [f.path, f.content]));
/** Fichiers écrits à la création du dossier. */
export const startFiles = (p: Pick<Project, "testbed" | "starter">): Files => ({ ...(p.testbed ? BENCHES[p.testbed].files : {}), ...toFiles(p.starter) });
/** Ceux écrits dès la création du dossier : les règles d'un banc attendent le « avant ». */
export const createdFiles = (p: Pick<Project, "testbed" | "starter">): Files =>
  Object.fromEntries(Object.entries(startFiles(p)).filter(([path]) => !p.testbed || path !== HELD_FILE));
/** Fichiers que la personne produit : ceux que les vérifications regardent et ceux de la solution de référence. */
export const workPaths = (p: Project): string[] => [...new Set([
  ...p.steps.flatMap((s) => [...s.checks.map((c) => c.path), ...(s.measure ? [RESULT_PATH[s.measure]] : [])]),
  ...p.reference.map((f) => f.path),
])];

export const runStep = (testbed: Project["testbed"], s: Project["steps"][number], files: Files, problems?: Record<string, string>): CheckResult[] =>
  [...(s.measure && testbed ? [runMeasure(BENCHES[testbed], s.measure, files, problems)] : []), ...s.checks.map((c) => runCheck(c, files, problems))];

/** Une réponse courte peut être juste (« Aucun. ») : l'app refuse ce qui est vide, la longueur ne compte pas et le fond revient au Relecteur. */
const notEmpty = (n: number) => Math.min(n, 1);
const onlyFilled = (c: Check): Check =>
  c.kind === "text" ? { ...c, minWords: notEmpty(c.minWords) }
  : c.kind === "sections" ? { ...c, headings: c.headings.map((h) => ({ ...h, minWords: notEmpty(h.minWords) })) }
  : c;

/** Contrôle du projet (code, gratuit). `problems` est écrit pour être rendu au Concepteur, qui a droit à une correction. */
export function checkProject(draft: ProjectDraft, d: Dossier): { project: Project; problems: string[] } {
  const claims = usableClaims(d);
  const byRef = new Map(claims.map((c, i) => [`A${i + 1}`, c]));
  const evidence = claims.map((c) => normalizeForQuote(`${c.text}\n${c.quote}`)).join("\n");
  const problems: string[] = [];
  const { testbed, ...shape } = draft;
  const bench = testbed ? BENCHES[testbed] : null;
  const results = Object.values(RESULT_PATH).map((p) => p.toLowerCase());
  const project: Project = {
    ...shape, testbed,
    steps: draft.steps.map(({ refs, ...s }, i) => {
      const claimIds = [...new Set(refs.flatMap((r) => byRef.get(r.trim().toUpperCase())?.id ?? []))];
      if (refs.length > 0 && claimIds.length === 0) problems.push(`Étape ${i + 1} : ses refs n'existent pas dans le dossier.`);
      // Une commande adaptée par le modèle n'est plus celle de la source : on la retire, la consigne reste.
      const wanted = normalizeForQuote(s.command ?? "");
      const command = wanted && evidence.includes(wanted) ? wanted : null;
      // L'app vérifie déjà les deux tris : une vérification du modèle sur ces fichiers ferait doublon, sans rien prouver de plus.
      const checks = (bench ? s.checks.filter((c) => !results.includes(c.path.toLowerCase())) : s.checks).map(onlyFilled);
      return { ...s, checks, claimIds, command };
    }),
  };
  if (project.steps.filter((s) => s.claimIds.length > 0).length < 2) problems.push("Moins de deux étapes s'appuient sur le dossier.");

  // Chemins : les fichiers du banc appartiennent à l'app.
  const lower = (list: string[]) => list.map((p) => p.toLowerCase());
  const own = bench ? lower([...Object.keys(bench.files), ...Object.values(RESULT_PATH)]) : [];
  const starterPaths = lower(draft.starter.map((f) => f.path));
  for (const f of draft.starter) if (!isStarterPath(f.path)) problems.push(`Fichier de départ refusé : ${f.path} (attendu : depart/nom.md, .txt ou .csv, en minuscules, sans nom réservé à un outil).`);
  for (const f of draft.starter) if (/\.csv$/.test(f.path) && hasFormula(f.content)) problems.push(`${f.path} contient une formule de tableur.`);
  for (const p of workPaths(project)) if (!isReadablePath(p)) problems.push(`Chemin refusé : ${p}.`);
  if (new Set(starterPaths).size < starterPaths.length) problems.push("Deux fichiers de départ ont le même nom.");
  for (const f of [...draft.starter, ...draft.reference]) if (own.includes(f.path.toLowerCase())) problems.push(`${f.path} est fourni ou mesuré par l'application : ne l'écris pas.`);

  // Mesures : une avant, une après, dans cet ordre.
  const measures = draft.steps.flatMap((s) => s.measure ?? []).join();
  if (measures !== (bench ? "before,after" : "")) {
    problems.push(bench ? "Avec le banc d'essai, une étape mesure « before » puis une autre « after »." : "Sans banc d'essai, measure vaut null partout.");
  }

  // Les vérifications passent sur la référence et échouent sur le départ, étape par étape.
  const start = startFiles(project);
  const solved = { ...start, ...toFiles(draft.reference) };
  project.steps.forEach((s, i) => {
    if (s.checks.length === 0 && !s.measure) problems.push(`Étape ${i + 1} : aucune vérification.`);
    for (const c of s.checks) {
      if (own.includes(c.path.toLowerCase())) problems.push(`Étape ${i + 1} : ${c.path} est déjà vérifié par l'application.`);
      const r = runCheck(c, solved);
      if (!r.ok) problems.push(`Étape ${i + 1} : ta solution de référence échoue à la vérification de ${c.path}. ${r.problem}`);
    }
    if (s.checks.length > 0 && !s.measure && s.checks.every((c) => runCheck(c, start).ok)) problems.push(`Étape ${i + 1} : ses vérifications passent déjà sur les fichiers de départ.`);
  });

  // Tout ce que la personne lira ou recopiera.
  const { checks: _, ...rest } = { ...draft, checks: null };
  const texts = strings(rest);
  for (const t of texts) {
    if (HARMFUL.some((r) => r.test(t) || r.test(t.replace(/\s+/g, " ")))) problems.push(`Commande à risque : « ${t.slice(0, 80)} ».`);
    for (const url of t.match(/\bhttps?:\/\/[^\s"'<>)»]+/gi) ?? []) if (!evidence.includes(normalizeForQuote(url.replace(/[.,;:]+$/, "")))) problems.push(`Adresse absente du dossier : ${url}.`);
    // Un mot isolé (« low », un nom de fichier) figure forcément dans un point interdit : seules les phrases comptent.
    const banned = t.split(/\s+/).length < 8 ? undefined : excludedClaims(d).find((c) => overlaps(t, c.text) || overlaps(t, c.quote));
    if (banned) problems.push(`Point interdit repris : « ${banned.text.slice(0, 80)} ».`);
  }
  return { project: tidy(project), problems: [...new Set(problems)] };
}

const strings = (v: unknown): string[] =>
  typeof v === "string" ? [v] : v !== null && typeof v === "object" ? Object.values(v).flatMap(strings) : [];

/** Typographie des textes lus seulement : fichiers, commandes et vérifications restent intacts. */
function tidy(p: Project): Project {
  const { title, objective, scenario, criteria } = frenchSpaces({ title: p.title, objective: p.objective, scenario: p.scenario, criteria: p.criteria });
  return {
    ...p, title, objective, scenario, criteria,
    steps: p.steps.map((s) => ({ ...s, ...frenchSpaces({ title: s.title, instruction: s.instruction, why: s.why, image: s.image, hints: s.hints }) })),
  };
}
