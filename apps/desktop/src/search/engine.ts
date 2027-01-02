import type { ClaimStatus, Diode } from "@bbl/contracts";
import { allProofs, type Proof } from "../lesson/course";
import { Course } from "../lesson/course";
import { loadDossier, type Dossier } from "../lesson/dossier";
import { isUnsafe, showsAnalogy } from "../lesson/lessons";
import type { Db } from "../queue/task-queue";
import { loadTree, typologyMeta } from "../tree/tree-data";
import { DIODE_META } from "../ui/Diode";

export type HitKind = "skill" | "claim" | "source" | "passage";

/** État de fraîcheur : une couleur de diode et toujours un libellé. */
export interface Freshness {
  color: Diode;
  label: string;
}

export interface Entry {
  key: string;
  kind: HitKind;
  title: string;
  /** Texte fouillé en plus du titre, affiché en extrait. */
  body: string;
  /** D'où ça vient. */
  source: string;
  date: string | null;
  freshness: Freshness;
  skillId?: string;
  itemId?: string;
  /** Extrait à surligner dans la source. */
  quote?: string;
  /** Repère du passage dans le cours. */
  anchor?: string;
  foldedTitle: string;
  folded: string;
}

export interface SourceDoc {
  title: string;
  domain: string | null;
  url: string | null;
  publishedAt: string | null;
  text: string;
  freshness: Freshness;
  claims: { id: string; text: string; quote: string; freshness: Freshness; replacedBy: string | null }[];
  skills: { id: string; title: string }[];
}

export interface Index {
  entries: Entry[];
  sources: Map<string, SourceDoc>;
}

/** Sans accents ni majuscules, « œ » comme « oe » ; apostrophes, guillemets et tirets ramenés à une seule forme. */
export const fold = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/œ/g, "oe").replace(/æ/g, "ae").replace(/[’‘]/g, "'").replace(/[“”«»]/g, '"').replace(/[–—]/g, "-").replace(/\s+/g, " ");

const CLAIM: Record<ClaimStatus, Freshness> = {
  current: { color: "green", label: "À jour" },
  to_test: { color: "blue", label: "À tester" },
  contested: { color: "orange", label: "Contestée" },
  obsolete: { color: "red", label: "Obsolète" },
  rejected: { color: "grey", label: "Écartée" },
};

function sourceFreshness(item: string, statuses: ClaimStatus[]): Freshness {
  // Une source longue peut rester des heures dans la file, partie après partie.
  if (statuses.length === 0 && item === "pending") return { color: "grey", label: "Pas encore analysée" };
  if (statuses.length === 0) return { color: "grey", label: "Aucune affirmation" };
  const obsolete = statuses.filter((s) => s === "obsolete").length;
  if (obsolete === statuses.length) return CLAIM.obsolete;
  if (obsolete > 0) return { color: "red", label: "En partie obsolète" };
  if (statuses.includes("contested")) return { color: "orange", label: "En partie contestée" };
  return statuses.includes("to_test") ? CLAIM.to_test : CLAIM.current;
}

const newest = (dates: (string | null)[]) => dates.filter((d): d is string => Boolean(d)).sort().at(-1) ?? null;
const origin = (title: string, domain: string | null) => [title, domain].filter(Boolean).join(" · ");

const entry = (e: Omit<Entry, "foldedTitle" | "folded">): Entry =>
  ({ ...e, foldedTitle: fold(e.title), folded: fold(`${e.title} ${e.body}`) });

/** Passages que l'écran Leçon affiche, avec leur repère et leurs preuves. */
function passages(course: Course, d: Dossier): { anchor: string; heading: string; body: string; proofs: Proof[] }[] {
  const flat = (heading: string, list: Course["why"]) => list.map((p) => ({ anchor: p.text, heading, body: p.text, proofs: [p] as Proof[] }));
  return [
    ...flat("Pourquoi c’est utile", course.why),
    ...course.concept.flatMap((c) => [
      { anchor: c.heading, heading: c.heading, body: showsAnalogy(c, d) ? c.analogy!.text : "", proofs: c.passages as Proof[] },
      ...flat(c.heading, c.passages),
    ]),
    ...flat("Avant / après", course.beforeAfter),
    ...flat("Pièges", course.pitfalls),
    ...flat("L’essentiel", course.essentials),
  ];
}

/** Tout ce qui peut se chercher, relu dans la base locale : aucun appel à Claude. */
export async function loadIndex(db: Db): Promise<Index> {
  const [tree, items, claims, links, lessons] = await Promise.all([
    loadTree(db),
    db.all<{ id: string; title: string; domain: string | null; url: string | null; publishedAt: string | null; summary: string | null; text: string; status: string }>(
      `SELECT k.id, k.title, s.domain, k.canonical_url AS url, k.published_at AS publishedAt, k.summary, k.text, k.status
       FROM knowledge_item k JOIN source s ON s.id = k.source_id WHERE k.status <> 'duplicate' ORDER BY k.imported_at DESC`, []),
    db.all<{ id: string; itemId: string; text: string; quote: string; status: ClaimStatus; replacedBy: string | null }>(
      `SELECT c.id, c.item_id AS itemId, c.text, c.quote, c.status, n.text AS replacedBy
       FROM claim c LEFT JOIN claim n ON n.id = c.superseded_by WHERE c.status <> 'rejected'`, []),
    db.all<{ skillId: string; claimId: string; itemId: string; title: string }>(
      `SELECT sc.skill_id AS skillId, sc.claim_id AS claimId, c.item_id AS itemId, s.title
       FROM skill_claim sc JOIN claim c ON c.id = sc.claim_id JOIN skill s ON s.id = sc.skill_id WHERE c.status <> 'rejected'`, []),
    db.all<{ skillId: string; course: string }>(
      `SELECT skill_id AS skillId, course FROM lesson l WHERE course IS NOT NULL
         AND version = (SELECT MAX(version) FROM lesson WHERE skill_id = l.skill_id AND course IS NOT NULL)`, []),
  ]);

  const itemById = new Map(items.map((i) => [i.id, i]));
  const claimsOf = new Map<string, typeof claims>();
  for (const c of claims) claimsOf.set(c.itemId, [...(claimsOf.get(c.itemId) ?? []), c]);
  const skillOfClaim = new Map(links.map((l) => [l.claimId, l.skillId]));
  const entries: Entry[] = [];
  const sources = new Map<string, SourceDoc>();
  // L'arbre de démonstration n'est pas un savoir de l'utilisateur.
  const skills = tree.demo ? [] : tree.skills;

  for (const s of skills) {
    const from = [...new Set(links.filter((l) => l.skillId === s.id).map((l) => l.itemId))].flatMap((id) => itemById.get(id) ?? []);
    entries.push(entry({
      key: `skill:${s.id}`, kind: "skill", title: s.title, body: s.summary ?? "", skillId: s.id,
      source: [typologyMeta(s.typology).label, from.length === 1 ? from[0]!.title : from.length > 1 ? `${from.length} sources` : "Aucune source"].join(" · "),
      date: newest(from.map((i) => i.publishedAt)),
      freshness: { color: s.diode, label: DIODE_META[s.diode].label },
    }));
  }

  for (const i of items) {
    const own = claimsOf.get(i.id) ?? [];
    const freshness = sourceFreshness(i.status, own.map((c) => c.status));
    const skillIds = new Set(links.filter((l) => l.itemId === i.id).map((l) => l.skillId));
    sources.set(i.id, {
      title: i.title, domain: i.domain, url: i.url, publishedAt: i.publishedAt, text: i.text, freshness,
      claims: own.map((c) => ({ id: c.id, text: c.text, quote: c.quote, freshness: CLAIM[c.status], replacedBy: c.replacedBy })),
      skills: skills.filter((s) => skillIds.has(s.id)).map((s) => ({ id: s.id, title: s.title })),
    });
    entries.push(entry({
      key: `source:${i.id}`, kind: "source", title: i.title, body: [i.summary, i.text].filter(Boolean).join(" "),
      source: i.domain ?? "Texte importé", date: i.publishedAt, freshness, itemId: i.id,
    }));
    for (const c of own) {
      entries.push(entry({
        key: `claim:${c.id}`, kind: "claim", title: c.text, body: c.quote, source: origin(i.title, i.domain), date: i.publishedAt,
        freshness: CLAIM[c.status], itemId: i.id, quote: c.quote, skillId: skillOfClaim.get(c.id),
      }));
    }
  }

  for (const lesson of lessons) {
    let course: Course;
    try {
      course = Course.parse(JSON.parse(lesson.course));
    } catch {
      continue;
    }
    const d = await loadDossier(db, lesson.skillId);
    if (!d) continue;
    // Même règle que l'écran Leçon : un cours dont plus rien n'est prouvé est masqué.
    const proven = allProofs(course).filter((p) => p.claimIds.length > 0 || p.quote);
    if (proven.length > 0 && proven.every((p) => isUnsafe(p, d))) continue;
    const status = new Map(d.claims.map((c) => [c.id, c]));
    passages(course, d).forEach((p, n) => {
      const safe = p.proofs.filter((x) => !isUnsafe(x, d));
      if (p.proofs.length > 0 && safe.length === 0) return;
      const from = [...new Set(safe.flatMap((x) => [
        ...x.claimIds.flatMap((id) => status.get(id)?.itemId ?? []), ...(x.quote ? [x.quote.itemId] : []),
      ]))].flatMap((id) => itemById.get(id) ?? []);
      const toTest = safe.some((x) => x.claimIds.some((id) => status.get(id)?.status === "to_test"));
      entries.push(entry({
        key: `passage:${lesson.skillId}:${n}`, kind: "passage", title: `${d.skill.title} : ${p.heading}`, body: p.body,
        skillId: lesson.skillId, anchor: p.anchor,
        source: from.length === 0 ? "Sans source" : from.length === 1 ? origin(from[0]!.title, from[0]!.domain) : `${from.length} sources`,
        date: newest(from.map((i) => i.publishedAt)),
        freshness: from.length === 0 ? { color: "grey", label: "Sans source" } : toTest ? CLAIM.to_test : CLAIM.current,
      }));
    });
  }
  return { entries, sources };
}

export const KINDS: { kind: HitKind; label: string }[] = [
  { kind: "skill", label: "Compétences" },
  { kind: "claim", label: "Savoirs" },
  { kind: "source", label: "Sources" },
  { kind: "passage", label: "Passages de cours" },
];
export const PER_KIND = 6;

export interface Group {
  kind: HitKind;
  label: string;
  hits: Entry[];
  total: number;
}

/** Tous les mots doivent être présents ; ce qui les porte dans son titre passe devant. */
export function search(entries: Entry[], query: string): Group[] {
  const words = fold(query).split(" ").filter(Boolean);
  if (words.length === 0) return [];
  const score = (e: Entry) => words.reduce((n, w) => n + (e.foldedTitle.startsWith(w) ? 3 : e.foldedTitle.includes(w) ? 2 : 0), 0);
  const found = entries.filter((e) => words.every((w) => e.folded.includes(w)));
  return KINDS.flatMap(({ kind, label }) => {
    // Tri stable : à égalité, l'ordre de la base (imports les plus récents d'abord) est gardé.
    const all = found.filter((e) => e.kind === kind).map((e) => [e, score(e)] as const).sort((a, b) => b[1] - a[1]);
    return all.length ? [{ kind, label, total: all.length, hits: all.slice(0, PER_KIND).map(([e]) => e) }] : [];
  });
}

/** Lu par morceaux : un livre entier se parcourt sans figer l'écran, et la recherche s'arrête au passage trouvé. */
const CHUNK = 4096;
const BLANK = /\s/;

/** Position, dans le texte d'origine, du premier passage qui correspond à `needle` sans accents ni majuscules. */
export function locate(text: string, needle: string): [number, number] | null {
  const target = fold(needle).trim();
  if (!target) return null;
  let folded = "";
  let at: number[] = [];
  let blank = false;
  for (let i = 0; i < text.length;) {
    const out: string[] = [];
    for (const stop = i + CHUNK; i < stop && i < text.length;) {
      const code = text.charCodeAt(i);
      const char = code < 128 ? text[i]! : String.fromCodePoint(text.codePointAt(i)!);
      let f = code >= 128 ? fold(char) : BLANK.test(char) ? " " : char.toLowerCase();
      if (f === " " && blank) f = "";
      else if (f) blank = f === " ";
      for (let k = 0; k < f.length; k++) at.push(i);
      out.push(f);
      i += char.length;
    }
    folded += out.join("");
    const start = folded.indexOf(target);
    const end = start + target.length;
    // Fin du passage au bord du morceau : le caractère suivant dira où il s'arrête.
    if (start >= 0 && (end < at.length || i >= text.length)) return [at[start]!, at[end] ?? text.length];
    if (start >= 0) continue;
    const keep = Math.max(0, folded.length - target.length);
    folded = folded.slice(keep);
    at = at.slice(keep);
  }
  return null;
}

/** Quelques mots autour du premier mot trouvé dans le corps. */
export function snippet(body: string, query: string): string {
  let range: [number, number] | null = null;
  for (const word of fold(query).split(" ").filter(Boolean)) if ((range = locate(body, word))) break;
  const from = Math.max(0, (range?.[0] ?? 0) - 60);
  const cut = body.slice(from, from + 180).replace(/\s+/g, " ").trim();
  return `${from > 0 ? "…" : ""}${cut}${from + 180 < body.length ? "…" : ""}`;
}
