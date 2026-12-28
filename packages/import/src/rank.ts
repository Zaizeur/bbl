/** Tri des nouveautés de la veille, d'après les seuls titres et adresses : rien n'est lu ni envoyé à Claude. */
import { publisherFor } from "./catalog";
import { personFor } from "./people";
import type { SqlDb } from "./repo";
import { listChoices, trustKey } from "./trust-choices";
import type { WatchItem } from "./watch";

export interface WatchSignals {
  /** Compétences de l'arbre, avec les noms sous lesquels un titre peut les désigner. */
  skills: { title: string; terms: string[] }[];
  tools: string[];
  goal: string | null;
  trustedKeys: ReadonlySet<string>;
  removedPeople: ReadonlySet<string>;
}

export interface RankedWatchItem extends WatchItem {
  /** Pourquoi elle est proposée en tête, en quelques mots. */
  reasons: string[];
  /** La même annonce chez d'autres sources. */
  also: WatchItem[];
}

export async function watchSignals(db: SqlDb): Promise<WatchSignals> {
  const rows = await db.all(
    `SELECT s.title, s.slug, c.product FROM skill s
     LEFT JOIN skill_claim sc ON sc.skill_id = s.id
     LEFT JOIN claim c ON c.id = sc.claim_id AND c.status != 'rejected'`, []);
  const skills = new Map<string, Set<string>>();
  for (const r of rows) {
    const title = r.title as string;
    const terms = skills.get(title) ?? new Set([title, r.slug as string]);
    if (r.product) terms.add(r.product as string);
    skills.set(title, terms);
  }
  const [profile] = await db.all("SELECT tools, goal FROM user_profile WHERE id = 1", []);
  const { trusted, removedPeople } = await listChoices(db);
  return {
    skills: [...skills].map(([title, terms]) => ({ title, terms: [...terms] })),
    tools: profile ? (JSON.parse(profile.tools as string) as string[]) : [],
    goal: (profile?.goal as string | null) ?? null,
    trustedKeys: new Set(trusted.map((t) => t.key)),
    removedPeople: new Set(removedPeople),
  };
}

/** Mots comparables : sans accents ni pluriel ; « 5.5 » reste un seul numéro. */
function words(text: string): string[] {
  const found = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/\p{N}+(?:\.\p{N}+)*|\p{L}+/gu) ?? [];
  return found.filter((w) => w.length > 1 || /\p{N}/u.test(w)).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));
}

/** Vrai si les mots du terme se suivent dans le titre. */
function mentions(title: string[], term: string): boolean {
  const t = words(term);
  return t.length > 0 && title.some((_, i) => t.every((w, j) => title[i + j] === w));
}

/** Mots trop courants pour dire de quoi parle un objectif ou un titre. */
const COMMON = new Set(words(
  "le la les un une des de du et ou en au aux avec pour par sur dans mes mon ma ses son je veux apprendre savoir comprendre " +
  "utiliser faire creer mieux plus outil projet travail ia ai the an and or of to in on for with is are how what why your our " +
  "new now introducing announcing announcement here using use from"));

function score(item: WatchItem, signals: WatchSignals): { points: number; reasons: string[] } {
  const title = words(item.title);
  const found: [number, string][] = [];
  const skill = signals.skills.find((s) => s.terms.some((t) => mentions(title, t)));
  if (skill) found.push([4, `Ta compétence : ${skill.title}`]);
  const tool = signals.tools.find((t) => mentions(title, t));
  if (tool) found.push([3, `Ton outil : ${tool}`]);
  const aim = (signals.goal?.split(/[^\p{L}\p{N}]+/u) ?? []).find((w) => words(w).some((x) => x.length > 3 && !COMMON.has(x) && title.includes(x)));
  if (aim) found.push([1, `Ton objectif : ${aim.toLowerCase()}`]);
  const publisher = publisherFor(item.url);
  const key = trustKey(item.url);
  if (publisher) found.push([2, `Source officielle : ${publisher.name}`]);
  else if (key && signals.trustedKeys.has(key)) found.push([2, "Source de confiance"]);
  else {
    const person = personFor(item.url);
    if (person && !signals.removedPeople.has(person.id)) found.push([1, `Catalogue : ${person.name}`]);
  }
  return { points: found.reduce((sum, [p]) => sum + p, 0), reasons: found.map(([, r]) => r) };
}

const SAME_DAYS = 5;

/** Titres proches, mêmes numéros, deux sources différentes, à quelques jours d'écart. */
function sameNews(a: WatchItem, b: WatchItem): boolean {
  if (a.source === b.source || Math.abs(Date.parse(a.publishedAt) - Date.parse(b.publishedAt)) > SAME_DAYS * 86_400_000) return false;
  const [x, y] = [a, b].map((i) => new Set(words(i.title).filter((w) => !COMMON.has(w)))) as [Set<string>, Set<string>];
  const numbers = (s: Set<string>) => [...s].filter((w) => /\p{N}/u.test(w)).sort().join(" ");
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared >= 2 && numbers(x) === numbers(y) && shared / (x.size + y.size - shared) >= 0.6;
}

/** Les plus utiles d'abord, puis les plus récentes ; une annonce reprise ailleurs n'occupe qu'une ligne. */
export function rankWatch(items: readonly WatchItem[], signals: WatchSignals): RankedWatchItem[] {
  const scored = items.map((item) => ({ item, ...score(item, signals) }))
    .sort((a, b) => b.points - a.points || b.item.publishedAt.localeCompare(a.item.publishedAt));
  const out: RankedWatchItem[] = [];
  for (const { item, reasons } of scored) {
    const at = out.findIndex((o) => sameNews(o, item));
    const head = out[at];
    if (!head) out.push({ ...item, reasons, also: [] });
    // L'annonce officielle tient la ligne, même si une reprise a autant ou plus de points.
    else if (publisherFor(item.url) && !publisherFor(head.url)) {
      const { reasons: _, also, ...repost } = head;
      out[at] = { ...item, reasons, also: [repost, ...also] };
    } else head.also.push(item);
  }
  return out;
}
