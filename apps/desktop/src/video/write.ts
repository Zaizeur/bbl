import { z } from "zod";
import { numbersIn, withoutKnownVersions } from "../lesson/author";
import { FigureIcon, frenchSpaces, type Course, type Figure, type Passage } from "../lesson/course";
import { excludedClaims, isBlockedExample, usableItems, type Dossier } from "../lesson/dossier";
import { isUnsafe } from "../lesson/lessons";
import type { Project } from "../practice/project";
import { echoesExcluded, quizPassages } from "../quiz/quiz";
import { SceneKind, type Scene } from "./script";

const MAX_REJECTED = 1 / 3;
const MIN_THEORY = 2;

/** La vidéo telle que le modèle la rend : rien n'est encore contrôlé. */
export const VideoDraft = z.object({
  scenes: z.array(z.object({
    act: z.enum(["theory", "practice"]),
    kind: SceneKind,
    heading: z.string().min(1).max(120),
    /** Schéma du cours à montrer (« F1 »). */
    figure: z.string().nullable(),
    /** Passage dont l'exemple est affiché tel quel (« P4 »). */
    example: z.string().nullable(),
    items: z.array(z.object({ icon: FigureIcon, label: z.string().min(1).max(90), detail: z.string().max(200).nullable() })).max(6),
    /** item : rang de l'élément montré, à partir de 1. */
    beats: z.array(z.object({ say: z.string().min(1).max(500), item: z.number().int().nullable() })).min(1).max(10),
    refs: z.array(z.string()).max(8),
  })).min(4).max(16),
});
export type VideoDraft = z.infer<typeof VideoDraft>;
type SceneDraft = VideoDraft["scenes"][number];

/** Schémas que la vidéo peut reprendre : confirmés à la relecture (la voix ne peut pas les nuancer), aucune preuve contestée depuis. */
const videoFigures = (course: Course, d: Dossier): { heading: string; figure: Figure }[] =>
  course.concept.flatMap((c) => (c.figure && !c.figure.doubt && !isUnsafe(c.figure, d) ? [{ heading: c.heading, figure: c.figure }] : []));

/** Il reste au moins de quoi appuyer une vidéo : inutile de payer un appel sinon refusé. */
export const canExplain = (course: Course, d: Dossier) => quizPassages(course, d).length > 0 || videoFigures(course, d).length > 0;

// Un texte sur plusieurs lignes ne doit pas pouvoir imiter un titre de section.
const line = (s: string) => s.replace(/\s+/g, " ");
const projectLines = (p: Project) =>
  [`${p.title} : ${p.objective}`, `Situation : ${p.scenario}`, ...p.steps.map((s, i) => `Étape ${i + 1} : ${s.title}. ${s.instruction}`)].map(line);

/** L'exemple d'un passage, sauf s'il reprend un point qui n'est plus sûr. */
const exampleOf = (p: Passage | undefined, d: Dossier) => (p?.example && !isBlockedExample(p.example, d) ? p.example : null);

/** Entrée de l'Auteur : le cours seul, déjà prouvé et relu, jamais le texte des sources. */
export function buildVideoInput(course: Course, d: Dossier, project: Project | null): string {
  const claims = new Map(d.claims.map((c) => [c.id, c]));
  const excluded = excludedClaims(d);
  return [
    "## Compétence",
    `${line(d.skill.title)} (niveau ${d.skill.level})`,
    "## Profil",
    `Niveau : ${d.profile.level} · Outils : ${d.profile.tools.join(", ") || "non précisés"} · Objectif : ${d.profile.goal ?? "non précisé"}`,
    "## Passages du cours",
    ...quizPassages(course, d).map((p, i) =>
      `P${i + 1}${p.claimIds.some((id) => claims.get(id)?.status === "to_test") ? " [à tester]" : ""} `
      + (course.pitfalls.includes(p) ? "Piège à éviter : " : "")
      + line(p.before ? `Avant : ${p.before} Après : ${p.text}` : p.text)
      + (exampleOf(p, d) ? `\n   a un exemple : ${line(exampleOf(p, d)!)}` : "")),
    "## Schémas du cours",
    ...videoFigures(course, d).map(({ heading, figure: f }, i) =>
      line(`F${i + 1} (${heading}) ${f.title}. Éléments : ${f.nodes.map((n, j) => `${j + 1}. ${n.label}${n.group ? ` [${n.group}]` : ""}${n.detail ? `, ${n.detail}` : ""}`).join(" ; ")}. À remarquer : ${f.caption}`)),
    "## Analogies du cours",
    ...course.concept.flatMap((c) => (c.analogy ? [line(`- ${c.heading} : ${c.analogy.text} L'image s'arrête là : ${c.analogy.limit}`)] : [])),
    "## Mini-projet qui attend la personne",
    ...(project ? projectLines(project) : ["aucun pour l'instant"]),
    "## Points interdits",
    ...(excluded.length > 0 ? excluded.map((c) => `- ${line(c.text)}`) : ["aucun"]),
  ].join("\n");
}

/** « 11,3K » dans une preuve se dit « 11 300 » à voix haute. */
const spelledOut = (s: string) =>
  s.replace(/(\d+(?:[.,]\d+)?)\s?k(?![\p{L}\d])/giu, (_, n: string) => String(Math.round(Number(n.replace(",", ".")) * 1000)));

export interface CheckedVideo {
  scenes: Scene[];
  rejected: { heading: string; reason: string }[];
  /** Raison de refuser la vidéo entière, ou null. */
  refusal: string | null;
}

/** Contrôle en code, gratuit : gabarit rempli, preuves connues, chiffres prouvés, aucun point interdit. */
export function checkVideo(draft: VideoDraft, course: Course, d: Dossier, project: Project | null): CheckedVideo {
  const passages = new Map(quizPassages(course, d).map((p, i) => [`P${i + 1}`, p]));
  const figures = new Map(videoFigures(course, d).map((f, i) => [`F${i + 1}`, f.figure]));
  const claims = new Map(d.claims.map((c) => [c.id, c]));
  const titles = [d.skill.title, ...usableItems(d).map((i) => i.title)];
  const analogies = course.concept.flatMap((c) => (c.analogy ? [c.analogy.text, c.analogy.limit] : []));
  const key = (s: string | null) => s?.trim().toUpperCase() ?? "";

  const check = (s: SceneDraft): Scene | string => {
    const shown = passages.get(key(s.example));
    const figure = s.kind === "figure" ? figures.get(key(s.figure)) ?? null : null;
    const code = s.kind === "example" ? exampleOf(shown, d) : null;
    if (s.kind === "figure" && !figure) return "schéma introuvable";
    if (s.kind === "example" && !code) return "exemple introuvable";
    if (s.kind === "compare" && s.items.length !== 2) return "comparaison sans ses deux côtés";
    if (s.kind !== "figure" && s.items.length === 0) return "scène vide";

    const cited = s.refs.flatMap((r) => passages.get(key(r)) ?? []);
    if (s.refs.length > 0 && cited.length === 0) return "preuve introuvable";
    const used = [...new Set([...cited, ...(code && shown ? [shown] : [])])];
    if (used.length === 0 && !figure && s.act === "theory" && s.kind !== "title" && s.kind !== "analogy") return "aucune preuve";
    const support = [...used, ...(figure ? [figure] : [])].map(({ claimIds, quote }) => ({ claimIds, quote }));

    // Le schéma est recopié du cours : ses éléments remplacent ceux du modèle.
    const items = figure ? [] : s.items;
    const count = figure ? figure.nodes.length : items.length;
    const texts = [s.heading, ...items.flatMap((i) => [i.label, i.detail ?? ""]), ...s.beats.map((b) => b.say)];
    const evidence = [
      ...used.flatMap((p) => [p.text, p.before ?? "", exampleOf(p, d) ?? ""]),
      ...(figure ? [figure.title, figure.caption, ...figure.nodes.flatMap((n) => [n.label, n.detail ?? ""])] : []),
      ...support.flatMap((p) => [p.quote?.text ?? "", ...p.claimIds.flatMap((id) => { const c = claims.get(id); return c ? [c.text, c.quote] : []; })]),
      ...(s.kind === "analogy" ? analogies : []),
      ...(s.act === "practice" && project ? projectLines(project) : []),
    ];
    // « 3 étapes » compte ce que la scène montre : ce n'est pas un chiffre à prouver.
    const known = new Set([String(count), ...evidence.flatMap((t) => [t, spelledOut(t)]).flatMap(numbersIn).flat()]);
    if (!texts.map((t) => withoutKnownVersions(t, titles)).flatMap(numbersIn).every((readings) => readings.some((n) => known.has(n)))) return "chiffre absent des preuves";
    if ([...texts, s.beats.map((b) => b.say).join(" ")].some((t) => echoesExcluded(t, d))) return "point interdit";

    const beats = s.beats.map((b) => ({ say: b.say, item: b.item !== null && b.item >= 1 && b.item <= count ? b.item - 1 : null }));
    return { ...frenchSpaces({ act: s.act, kind: s.kind, heading: s.heading, items, beats }), figure, code, support };
  };

  const rejected: CheckedVideo["rejected"] = [];
  const kept = draft.scenes.flatMap((s) => {
    const scene = check(s);
    if (typeof scene !== "string") return [scene];
    rejected.push({ heading: s.heading, reason: scene });
    return [];
  });
  const scenes = [...kept.filter((s) => s.act === "theory"), ...kept.filter((s) => s.act === "practice")];
  const total = draft.scenes.length;
  const refusal = rejected.length > total * MAX_REJECTED
    ? `Vidéo refusée : ${rejected.length} scènes sur ${total} ne passent pas le contrôle.`
    : scenes.filter((s) => s.act === "theory" && s.support.length > 0).length < MIN_THEORY ? "Vidéo refusée : ses explications ne s'appuient pas assez sur ton cours."
      : !scenes.some((s) => s.act === "practice") ? "Vidéo refusée : il manque la préparation à la pratique." : null;
  return { scenes, rejected, refusal };
}
