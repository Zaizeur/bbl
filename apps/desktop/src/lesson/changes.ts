import { bareQuote, LEGACY_READ_CHARS, normalizeForQuote, sameGroup } from "@bbl/import";
import { staleCards } from "../review/follow";
import type { Db } from "../queue/task-queue";
import { allProofs, Course, frenchSpaces, type Passage, type Proof } from "./course";
import { excludedClaims, isUsable, loadDossier, MAX_CLAIMS, overlaps, type Dossier, type DossierClaim } from "./dossier";
import { isUnsafe } from "./lessons";

/** Affirmation d'une source, avec de quoi dire d'où elle vient. */
export interface Fact {
  id: string;
  text: string;
  quote: string;
  source: string;
}

/** Pourquoi un passage n'est plus sûr. */
export interface Cause {
  kind: "obsolete" | "rejected" | "contested" | "removed";
  /** Ce que disait l'affirmation ; null si sa source a été supprimée. */
  claim: string | null;
  /** Ce qui la remplace ou la conteste. */
  by: Fact | null;
}

/** Un passage ou un schéma du cours qui a perdu une preuve. */
export interface Touched {
  where: string;
  text: string;
  causes: Cause[];
  /** Ce que la mise à jour en fait. « redraw » : schéma à redessiner par Claude. « wait » : rien ne le remplace pour l'instant, il reste masqué. */
  fate: "replaced" | "merged" | "redraw" | "wait";
  /** Texte qui le remplacera. */
  next: string | null;
}

export interface Changes {
  touched: Touched[];
  /** Affirmations arrivées depuis l'écriture, que le cours n'enseigne pas. */
  fresh: Fact[];
  /** Remplaçants des schémas dépassés : Claude peut les redessiner avec une nouvelle partie. */
  redraw: Fact[];
  /** Cartes de révision à remplacer par une question sur la nouvelle version. */
  cards: number;
}

export interface Plan extends Changes {
  /** Le cours une fois ses passages remplacés. */
  course: Course;
  /** Affirmations que le cours connaît une fois mis à jour. */
  seen: string[];
}

interface FactRow {
  id: string; text: string; quote: string; status: string; next: string | null;
  title: string; domain: string | null; publishedAt: string | null;
}
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("fr-FR") : "date inconnue");
const label = (r: { title: string; domain: string | null; publishedAt: string | null }) => [r.title, r.domain, day(r.publishedAt)].filter(Boolean).join(" · ");
const fact = (r: FactRow): Fact => ({ id: r.id, text: r.text, quote: r.quote, source: label(r) });

/** Suit « remplacée par » jusqu'à une affirmation actuelle. Un remplaçant contesté à son tour ne remplace plus rien. */
export async function successors(db: Db, claims: DossierClaim[]): Promise<Map<string, Fact>> {
  const read = async (id: string) => (await db.all<FactRow>(
    `SELECT c.id, c.text, c.quote, c.status, c.superseded_by AS next, k.title, s.domain, k.published_at AS publishedAt
     FROM claim c JOIN knowledge_item k ON k.id = c.item_id JOIN source s ON s.id = k.source_id WHERE c.id = ?`, [id]))[0];
  const found = new Map<string, Fact>();
  for (const { id, status } of claims) {
    if (status !== "obsolete" && status !== "rejected") continue;
    const seen = new Set([id]);
    let row = await read(id);
    while (row?.next && !seen.has(row.next) && (row.status === "obsolete" || row.status === "rejected")) {
      seen.add(row.next);
      row = await read(row.next);
    }
    if (row && row.id !== id && (row.status === "current" || row.status === "to_test")) found.set(id, fact(row));
  }
  return found;
}

/** Affirmations en cause derrière une preuve : null pour celle dont la source n'est plus là. */
export function culprits(p: Proof, d: Dossier): (DossierClaim | null)[] {
  const byId = new Map(d.claims.map((c) => [c.id, c]));
  const lost = p.claimIds.map((id) => byId.get(id) ?? null).filter((c) => !c || !isUsable(c));
  const { quote } = p;
  if (!quote) return lost;
  if (!d.items.some((i) => i.id === quote.itemId)) return [...lost, null];
  return isUnsafe({ claimIds: [], quote }, d) ? [...lost, ...excludedClaims(d).filter((c) => overlaps(quote.text, c.quote))] : lost;
}

function causesOf(list: (DossierClaim | null)[], d: Dossier, next: Map<string, Fact>): Cause[] {
  const causes = list.map((c): Cause => {
    if (!c) return { kind: "removed", claim: null, by: null };
    if (c.status === "contested") {
      const pair = d.conflicts.find((x) => x.old.id === c.id || x.fresh.id === c.id);
      const other = pair && (pair.old.id === c.id ? pair.fresh : pair.old);
      return { kind: "contested", claim: c.text, by: other ? { ...other, source: label(other) } : null };
    }
    return { kind: c.status === "obsolete" ? "obsolete" : "rejected", claim: c.text, by: next.get(c.id) ?? null };
  });
  return [...new Map(causes.map((c) => [`${c.kind} ${c.claim}`, c])).values()];
}

const ESSENTIALS = "L’essentiel";
const sentence = (s: string) => (/[.!?…]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

/**
 * Remplace, en code et sans appel à Claude, chaque passage dont toutes les preuves perdues ont un remplaçant : le nouveau
 * texte est celui des affirmations elles-mêmes, donc jamais plus que ce que disent les sources. Un passage contesté ou
 * sans remplaçant reste tel quel : il est masqué à la lecture, et revient si sa preuve redevient sûre.
 */
export function replacePassages(course: Course, d: Dossier, next: Map<string, Fact>, at: string): { course: Course; touched: Touched[]; taught: string[]; redraw: Fact[] } {
  const texts = new Map([...d.claims.map((c) => [c.id, c.text] as const), ...[...next.values()].map((f) => [f.id, f.text] as const)]);
  const touched: Touched[] = [];
  const taught = new Set<string>();
  const redraw = new Map<string, Fact>();
  const keyOf = (ids: string[]) => [...ids].sort().join();
  /** Déjà dit dans le concept : le même changement ne se répète pas de section en section. */
  const said = course.concept.flatMap((c) => c.passages.filter((p) => !isUnsafe(p, d)).map((p) => p.claimIds));

  const update = (list: Passage[], where: string, inConcept: boolean, own = new Set<string>()): Passage[] => list.map((p) => {
    if (!isUnsafe(p, d) || p.merged) return p;
    const lost = culprits(p, d);
    const entry = { where, text: p.text, causes: causesOf(lost, d, next) };
    // Le remplaçant a disparu et l'ancienne preuve est redevenue sûre : on revient au texte d'origine.
    if (p.was && !isUnsafe(p.was, d)) {
      touched.push({ ...entry, fate: "replaced", next: p.was.text });
      return { ...p, ...p.was, was: null, at };
    }
    const facts = lost.map((c) => (c && next.get(c.id)) ?? null);
    if (lost.length === 0 || facts.some((f) => !f)) {
      touched.push({ ...entry, fate: "wait", next: null });
      return p;
    }
    facts.forEach((f) => taught.add(f!.id));
    const kept = p.claimIds.map((id) => next.get(id)?.id ?? id);
    const claimIds = [...new Set([...kept, ...facts.map((f) => f!.id)])];
    const key = keyOf(claimIds);
    if (own.has(key) || (!p.before && where !== ESSENTIALS && said.some((ids) => claimIds.every((id) => ids.includes(id))))) {
      touched.push({ ...entry, fate: "merged", next: null });
      return { ...p, merged: true };
    }
    own.add(key);
    if (inConcept) said.push(claimIds);
    const text = frenchSpaces(claimIds.map((id) => sentence(texts.get(id) ?? "")).join(" "));
    touched.push({ ...entry, fate: "replaced", next: text });
    return {
      text, claimIds, quote: null, example: null, at, was: { text: p.text, claimIds: p.claimIds, quote: p.quote, example: p.example, before: p.before },
      before: p.before ? frenchSpaces(sentence(lost[0]!.text)) : null,
    };
  });

  const concept = course.concept.map((c) => {
    // Un schéma ne se redessine pas en code : il reste masqué, et ses remplaçants peuvent faire l'objet d'une nouvelle partie.
    if (c.figure && !c.figure.merged && isUnsafe(c.figure, d)) {
      const lost = culprits(c.figure, d);
      const facts = lost.map((x) => (x && next.get(x.id)) ?? null);
      const replaced = lost.length > 0 && facts.every((f) => f);
      if (replaced) facts.forEach((f) => redraw.set(f!.id, f!));
      touched.push({ where: c.heading, text: `Schéma : ${c.figure.title}`, causes: causesOf(lost, d, next), fate: replaced ? "redraw" : "wait", next: null });
    }
    return { ...c, passages: update(c.passages, c.heading, true) };
  });
  return {
    course: {
      ...course, concept,
      why: update(course.why, "Pourquoi c’est utile pour toi", false),
      beforeAfter: update(course.beforeAfter, "Avant / après", false),
      pitfalls: update(course.pitfalls, "Pièges", false),
      essentials: update(course.essentials, ESSENTIALS, false),
    },
    touched, taught: [...taught], redraw: [...redraw.values()],
  };
}

/** Affirmations sûres arrivées depuis l'écriture, sans celles qui redisent un point déjà connu du cours. */
async function freshClaims(db: Db, d: Dossier, seen: string[], known: Set<string>): Promise<DossierClaim[]> {
  const before = new Set(seen);
  const fresh: DossierClaim[] = [];
  for (const c of d.claims) {
    if (!isUsable(c) || before.has(c.id) || known.has(c.id)) continue;
    if ((await sameGroup(db, c.id)).some((id) => id !== c.id && (before.has(id) || known.has(id)))) continue;
    fresh.push(c);
  }
  return fresh;
}

/** Première version de l'Auteur dont tous les cours notent chaque affirmation connue, sans plafond. */
const NOTES_ALL = 3;

/** Citations situées dans la suite d'une source longue, que BBL ne lisait pas du temps de ces cours. */
function readLater(d: Dossier): (c: DossierClaim) => boolean {
  const texts = new Map(d.items.filter((i) => i.text.length > LEGACY_READ_CHARS)
    .map((i) => [i.id, [normalizeForQuote(i.text.slice(0, LEGACY_READ_CHARS)), normalizeForQuote(i.text)] as const]));
  return (c) => {
    const [start, all] = texts.get(c.itemId) ?? [];
    const quote = bareQuote(c.quote);
    return start !== undefined && !start.includes(quote) && all!.includes(quote);
  };
}

/** Les cours d'avant ne notaient que les 60 affirmations transmises : le reste d'une source déjà représentée n'est pas une nouveauté. */
function allSeen(d: Dossier, seen: string[], promptVersion: string): string[] {
  if (seen.length !== MAX_CLAIMS || Number(promptVersion.split("@")[1]) >= NOTES_ALL) return seen;
  const items = new Set(d.claims.filter((c) => seen.includes(c.id)).map((c) => c.itemId));
  const late = readLater(d);
  return [...new Set([...seen, ...d.claims.filter((c) => items.has(c.itemId) && !late(c)).map((c) => c.id)])];
}

/** Ce qui a changé pour ce cours, et ce qu'une mise à jour en ferait. */
export async function planUpdate(db: Db, d: Dossier, course: Course, noted: string[], promptVersion: string, at = new Date().toISOString()): Promise<Plan> {
  const seen = allSeen(d, noted, promptVersion);
  const next = await successors(db, excludedClaims(d));
  const plan = replacePassages(course, d, next, at);
  const known = new Set([...allProofs(plan.course).flatMap((p) => p.claimIds), ...plan.taught]);
  const items = new Map(d.items.map((i) => [i.id, i]));
  const fresh = (await freshClaims(db, d, seen, known)).map((c): Fact =>
    ({ id: c.id, text: c.text, quote: c.quote, source: items.has(c.itemId) ? label(items.get(c.itemId)!) : "" }));
  return { ...plan, fresh, seen: [...new Set([...seen, ...plan.taught])], cards: (await staleCards(db, d)).length };
}

export const isReplaceable = (t: Touched) => t.fate === "replaced" || t.fate === "merged";

/** Dernier cours de chaque compétence dont au moins un passage a un remplaçant : combien de passages. */
export async function coursesToUpdate(db: Db): Promise<Map<string, number>> {
  const rows = await db.all<{ skillId: string; course: string; claimIds: string }>(
    `SELECT l.skill_id AS skillId, l.course, l.claim_ids AS claimIds FROM lesson l
     WHERE l.course IS NOT NULL AND l.stale = 0
       AND l.version = (SELECT MAX(version) FROM lesson WHERE skill_id = l.skill_id AND course IS NOT NULL)
       AND EXISTS (SELECT 1 FROM skill_claim sc JOIN claim c ON c.id = sc.claim_id WHERE sc.skill_id = l.skill_id AND c.superseded_by IS NOT NULL)`, []);
  const found = new Map<string, number>();
  for (const r of rows) {
    const course = parseCourse(r.course);
    const dossier = course && (await loadDossier(db, r.skillId));
    if (!course || !dossier) continue;
    const { touched } = replacePassages(course, dossier, await successors(db, excludedClaims(dossier)), "");
    const count = touched.filter(isReplaceable).length;
    if (count > 0) found.set(r.skillId, count);
  }
  return found;
}

export function parseCourse(json: string | null): Course | null {
  try {
    return Course.parse(JSON.parse(json ?? "null"));
  } catch {
    return null;
  }
}
