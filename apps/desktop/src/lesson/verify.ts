import type { LlmRoute, Provider } from "@bbl/contracts";
import { z } from "zod";
import { allPassages, allProofs, type Course, type Passage, type Proof } from "./course";
import { excludedClaims, isCopied, isUsable, usableClaims, type Dossier } from "./dossier";
import { VERIFY_COURSE_PROMPT_VERSION, VERIFY_COURSE_SYSTEM_PROMPT } from "./prompt";

/** Au-delà de cette part de passages retirés, le cours ne vaut plus d'être montré. */
const MAX_REMOVED = 1 / 3;

export const Findings = z.object({
  findings: z.array(z.object({ id: z.string(), verdict: z.enum(["forbidden", "unsupported"]), reason: z.string().max(600) })).max(80),
});
export type Finding = z.infer<typeof Findings>["findings"][number];

type Part = Course["concept"][number];
interface Visitors {
  objective(id: string, text: string): string | null;
  heading(id: string, text: string): string;
  passage(id: string, p: Passage): Passage | null;
  analogy(id: string, a: NonNullable<Part["analogy"]>): Part["analogy"];
  figure(id: string, f: NonNullable<Part["figure"]>): Part["figure"];
}

/** Parcourt tout ce qui se relit, avec un numéro stable : le même pour écrire l'entrée et pour appliquer les verdicts. */
function walk(c: Course, v: Visitors): Course {
  const counts: Record<string, number> = {};
  const id = (letter: string) => `${letter}${(counts[letter] = (counts[letter] ?? 0) + 1)}`;
  const list = (ps: Passage[]) => ps.flatMap((p) => v.passage(id("P"), p) ?? []);
  return {
    ...c,
    objectives: c.objectives.flatMap((o) => v.objective(id("O"), o) ?? []),
    why: list(c.why),
    concept: c.concept.map((part) => ({
      ...part,
      heading: v.heading(id("T"), part.heading),
      analogy: part.analogy && v.analogy(id("N"), part.analogy),
      figure: part.figure && v.figure(id("S"), part.figure),
      passages: list(part.passages),
    })).filter((part) => part.passages.length > 0),
    beforeAfter: list(c.beforeAfter),
    pitfalls: list(c.pitfalls),
    essentials: list(c.essentials),
  };
}

const line = (s: string) => s.replace(/\s+/g, " ");

export function buildVerifierInput(course: Course, d: Dossier): string {
  // Une affirmation citée peut être sortie du choix si le dossier a bougé depuis l'écriture : elle reste une preuve.
  const cited = new Set(allProofs(course).flatMap((p) => p.claimIds));
  const sample = usableClaims(d);
  const claims = [...sample, ...d.claims.filter((c) => cited.has(c.id) && isUsable(c) && !sample.includes(c))];
  const claimNo = new Map(claims.map((c, i) => [c.id, `A${i + 1}`]));
  const quotes: string[] = [];
  const proofs = (p: Proof) => {
    const refs = p.claimIds.flatMap((i) => claimNo.get(i) ?? []);
    if (p.quote) {
      if (!quotes.includes(p.quote.text)) quotes.push(p.quote.text);
      refs.push(`E${quotes.indexOf(p.quote.text) + 1}`);
    }
    return `(preuves : ${refs.join(", ") || "aucune"})`;
  };
  // Le code a déjà prouvé la copie : sans cette mention, un détail absent des affirmations citées serait signalé.
  const example = (e: string | null) => (!e ? "" : isCopied(e, d)
    ? ` Exemple recopié mot pour mot d'une source (déjà prouvé, à comparer seulement aux points à ne pas affirmer) : ${e}` : ` Exemple : ${e}`);
  const items: string[] = [];
  const add = (id: string, text: string) => void items.push(`[${id}] ${line(text)}`);
  walk(course, {
    objective: (id, o) => (add(id, `Objectif : ${o}`), o),
    heading: (id, h) => (add(id, `Titre de partie : ${h} (aucune preuve attendue)`), h),
    passage: (id, p) => (add(id, `${p.before ? `Avant : ${p.before} Après : ` : ""}${p.text}${example(p.example)} ${proofs(p)}`), p),
    analogy: (id, a) => (add(id, `Analogie : ${a.text} Limite : ${a.limit} (aucune preuve attendue)`), a),
    figure: (id, f) => (add(id, `Schéma « ${f.title} » : ${f.nodes.map((n) => [n.group, n.label, n.detail].filter(Boolean).join(" — ")).join(" ; ")}. Légende : ${f.caption} ${proofs(f)}`), f),
  });
  return [
    "## Preuves",
    ...claims.map((c, i) => `A${i + 1}${c.status === "to_test" ? " [à tester]" : ""} ${line(c.text)} — Citation : « ${line(c.quote)} »`),
    ...quotes.map((q, i) => `E${i + 1} « ${line(q)} »`),
    "## Points à ne pas affirmer",
    ...(excludedClaims(d).length > 0 ? excludedClaims(d).map((c, i) => `F${i + 1} ${line(c.text)}`) : ["aucun"]),
    "## Cours à relire",
    ...items,
  ].join("\n");
}

/**
 * Applique les verdicts. Un point interdit est retiré ; un passage ou un schéma non confirmé reste, marqué ;
 * une analogie signalée est retirée, faute de pouvoir la marquer utilement.
 */
export function applyFindings(course: Course, findings: Finding[]): { course: Course; refusal: string | null } {
  const verdicts = new Map<string, Finding["verdict"]>();
  // « Interdit » l'emporte si le même élément est signalé deux fois.
  for (const f of findings) {
    const id = f.id.trim().replace(/^\[|\]$/g, "").toUpperCase();
    if (verdicts.get(id) !== "forbidden") verdicts.set(id, f.verdict);
  }
  const checked = walk(course, {
    objective: (id, o) => (verdicts.get(id) === "forbidden" ? null : o),
    heading: (id, h) => (verdicts.get(id) === "forbidden" ? `Partie ${id.slice(1)}` : h),
    passage: (id, p) => (verdicts.get(id) === "forbidden" ? null : { ...p, doubt: verdicts.has(id) }),
    analogy: (id, a) => (verdicts.has(id) ? null : a),
    figure: (id, f) => (verdicts.get(id) === "forbidden" ? null : verdicts.has(id) ? { ...f, doubt: true } : f),
  });
  const before = allPassages(course).length;
  const kept = allPassages(checked);
  const refusal = before - kept.length > before * MAX_REMOVED
    ? "Cours refusé à la relecture : une trop grande partie reprenait des points contestés ou périmés."
    : !kept.some((p) => !p.doubt && (p.claimIds.length > 0 || p.quote)) ? "Cours refusé à la relecture : aucune de ses explications n'est confirmée par tes sources." : null;
  return { course: { ...checked, reviewed: VERIFY_COURSE_PROMPT_VERSION }, refusal };
}

export type VerifierResult =
  | { ok: true; course: Course; findings: Finding[]; refusal: string | null }
  | { ok: false; error: "cli_error" | "invalid_schema" | "rate_limited" | "cancelled"; message: string; resumeAt?: string };

/** Seconde lecture du cours, par un appel séparé de l'Auteur. */
export async function runVerifier(course: Course, d: Dossier, deps: { provider: Provider; route: LlmRoute }): Promise<VerifierResult> {
  const res = await deps.provider.call({
    agent: "pedagogy_verifier", promptVersion: VERIFY_COURSE_PROMPT_VERSION, route: deps.route,
    systemPrompt: VERIFY_COURSE_SYSTEM_PROMPT, input: buildVerifierInput(course, d), schema: Findings,
  });
  if (!res.ok) return res;
  return { ok: true, findings: res.value.findings, ...applyFindings(course, res.value.findings) };
}
