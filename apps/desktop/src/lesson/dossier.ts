import { effectiveTrust, listConflicts, normalizeForQuote, SINGLE_CHARS, type Conflict, type Trust } from "@bbl/import";
import type { ClaimStatus } from "@bbl/contracts";
import type { Db } from "../queue/task-queue";
import { excerptAround } from "./excerpt";

export interface DossierClaim {
  id: string;
  itemId: string;
  text: string;
  quote: string;
  status: ClaimStatus;
  trust: Trust;
  /** Ce qui remplace une affirmation obsolète. */
  replacedBy: string | null;
}

export interface DossierItem {
  id: string;
  title: string;
  domain: string | null;
  url: string | null;
  publishedAt: string | null;
  text: string;
}

/** Dossier de connaissances d'une compétence : tout ce que l'Auteur a le droit de savoir, et ce qu'il ne doit pas affirmer. */
export interface Dossier {
  skill: { id: string; title: string; level: string };
  profile: { level: string; tools: string[]; goal: string | null };
  claims: DossierClaim[];
  items: DossierItem[];
  conflicts: Conflict[];
}

/** Au-delà, les textes des sources sont coupés, pour un coût prévisible (environ 15 000 tokens). */
export const MAX_SOURCE_CHARS = 60_000;
export const MAX_CLAIMS = 60;

export const isUsable = (c: DossierClaim) => c.status === "current" || c.status === "to_test";
/**
 * Affirmations transmises pour écrire un cours ou un projet, les plus récentes d'abord. Au-delà du plafond, la place est
 * partagée entre les sources et chacune est échantillonnée du début à la fin : une longue doc récente n'efface pas les autres.
 * Le choix change avec le dossier : pour un contenu déjà écrit, se fier au statut (`isUsable`), pas à cette liste.
 */
export function usableClaims(d: Dossier): DossierClaim[] {
  const usable = d.claims.filter(isUsable);
  if (usable.length <= MAX_CLAIMS) return usable;
  const bySource = new Map<string, DossierClaim[]>();
  for (const c of usable) bySource.set(c.itemId, [...(bySource.get(c.itemId) ?? []), c]);
  const groups = [...bySource.values()];
  const share = shareChars(groups.map((g) => g.length), MAX_CLAIMS);
  return groups.flatMap((g, i) => Array.from({ length: share[i]! }, (_, n) => g[Math.floor((n * g.length) / share[i]!)]!));
}
/** Affirmations contestées, obsolètes ou écartées : jamais enseignées comme un fait. */
export const excludedClaims = (d: Dossier) => d.claims.filter((c) => !isUsable(c));
/** Sources d'au moins une affirmation enseignable. */
export const usableItems = (d: Dossier) => {
  const ids = new Set(usableClaims(d).map((c) => c.itemId));
  return d.items.filter((i) => ids.has(i.id));
};

const parseList = (v: string | null | undefined): string[] => {
  try {
    const a: unknown = JSON.parse(v ?? "[]");
    return Array.isArray(a) ? a.map(String) : [];
  } catch {
    return [];
  }
};

/**
 * Affirmations d'une compétence, avec celles qui en ont remplacé une. Le remplaçant n'est pas rattaché pour autant :
 * sa source garde son propre classement, et un remplacement annulé ne laisse rien derrière lui.
 */
export const SKILL_CLAIMS = `WITH RECURSIVE linked(skill_id, claim_id, weight) AS (
  SELECT skill_id, claim_id, weight FROM skill_claim
  UNION SELECT l.skill_id, c.superseded_by, l.weight FROM linked l JOIN claim c ON c.id = l.claim_id
    WHERE c.superseded_by IS NOT NULL AND c.status IN ('obsolete','rejected')
), skill_facts AS (SELECT skill_id, claim_id, MAX(weight) AS weight FROM linked GROUP BY skill_id, claim_id)`;

export async function loadDossier(db: Db, skillId: string): Promise<Dossier | null> {
  const [skill] = await db.all<Dossier["skill"]>("SELECT id, title, level FROM skill WHERE id = ?", [skillId]);
  if (!skill) return null;
  const rows = await db.all<{
    id: string; itemId: string; text: string; quote: string; status: ClaimStatus; product: string | null; replacedBy: string | null;
    trust: Trust; sourceProduct: string | null; userTrusted: number;
  }>(
    `${SKILL_CLAIMS} SELECT c.id, c.item_id AS itemId, c.text, c.quote, c.status, c.product, n.text AS replacedBy,
       s.trust_level AS trust, s.product AS sourceProduct, s.user_trusted AS userTrusted
     FROM skill_facts sc JOIN claim c ON c.id = sc.claim_id JOIN knowledge_item k ON k.id = c.item_id
       JOIN source s ON s.id = k.source_id LEFT JOIN claim n ON n.id = c.superseded_by
     WHERE sc.skill_id = ? ORDER BY COALESCE(k.published_at, k.imported_at) DESC, c.rowid`, [skillId]);
  const items = await db.all<DossierItem>(
    `${SKILL_CLAIMS} SELECT k.id, k.title, s.domain, k.canonical_url AS url, k.published_at AS publishedAt, k.text
     FROM knowledge_item k JOIN source s ON s.id = k.source_id
     WHERE k.id IN (SELECT c.item_id FROM skill_facts sc JOIN claim c ON c.id = sc.claim_id WHERE sc.skill_id = ?)
     ORDER BY COALESCE(k.published_at, k.imported_at) DESC`, [skillId]);
  const [p] = await db.all<{ level: string; tools: string; goal: string | null }>("SELECT level, tools, goal FROM user_profile WHERE id = 1", []);
  const ids = new Set(rows.map((r) => r.id));
  return {
    skill, items,
    profile: { level: p?.level ?? "beginner", tools: parseList(p?.tools), goal: p?.goal ?? null },
    claims: rows.map(({ product, trust, sourceProduct, userTrusted, ...c }) => ({
      ...c, trust: effectiveTrust(trust, sourceProduct, product, Boolean(userTrusted)),
    })),
    conflicts: (await listConflicts(db)).filter((c) => ids.has(c.old.id) || ids.has(c.fresh.id)),
  };
}

/** Partage la place (caractères ou affirmations) entre les sources : les courtes entières, les longues coupées à parts égales. */
export function shareChars(lengths: number[], total: number): number[] {
  const out = lengths.map(() => 0);
  let left = total;
  lengths.map((n, i) => [n, i] as const).sort((a, b) => a[0] - b[0]).forEach(([n, i], rank) => {
    out[i] = Math.min(n, Math.floor(left / (lengths.length - rank)));
    left -= out[i]!;
  });
  return out;
}

/** Empêche un texte importé de fermer lui-même la balise qui l'encadre. */
const inert = (s: string) => s.replace(/<(\/?source)/gi, "< $1");
/** Rend sa vraie forme à une balise recopiée de l'entrée. */
export const uninert = (s: string) => s.replace(/< (\/?source)/gi, "<$1");
const TRUST_LABEL: Record<Trust, string> = { A: "source officielle", B: "source crédible", C: "source non vérifiée" };

/** Une source lue par parties a des affirmations jusqu'à sa fin : son texte suit ses citations. Les autres sont coupées après leur début. */
const sourceText = (item: DossierItem, claims: DossierClaim[], room: number) =>
  item.text.length > room && item.text.length > SINGLE_CHARS
    ? excerptAround(item.text, claims.filter((c) => c.itemId === item.id).map((c) => c.quote), room) : item.text.slice(0, room);

/** Entrée de l'Auteur. Le numéro d'une affirmation est son rang dans `usableClaims`. */
export function buildAuthorInput(d: Dossier): string {
  const items = usableItems(d);
  const share = shareChars(items.map((i) => i.text.length), MAX_SOURCE_CHARS);
  const sourceNo = new Map(items.map((i, n) => [i.id, n + 1]));
  const excluded = excludedClaims(d);
  return [
    "## Compétence",
    `${inert(d.skill.title)} (niveau ${d.skill.level})`,
    "## Profil",
    `Niveau : ${d.profile.level} · Outils : ${d.profile.tools.join(", ") || "non précisés"} · Objectif : ${d.profile.goal ?? "non précisé"}`,
    "## Affirmations du dossier",
    ...usableClaims(d).map((c, i) =>
      `A${i + 1} [source ${sourceNo.get(c.itemId)}, ${TRUST_LABEL[c.trust]}${c.status === "to_test" ? ", à tester" : ""}] ${inert(c.text)}\n   Citation : « ${inert(c.quote)} »`),
    "## Points à ne pas affirmer",
    ...(excluded.length > 0 ? excluded.map((c) => `- ${inert(c.text)}`) : ["aucun"]),
    "## Textes des sources",
    ...items.flatMap((item, i) => [
      `<source numero="${i + 1}">`,
      inert(`Titre : ${item.title} · Site : ${item.domain ?? "inconnu"} · Publié : ${item.publishedAt ?? "date inconnue"}`),
      "",
      inert(sourceText(item, usableClaims(d), share[i]!)) + (share[i]! < item.text.length ? "\n[… texte coupé]" : ""),
      "</source>",
    ]),
  ].join("\n");
}

/** Nombre de mots consécutifs communs à partir duquel deux extraits parlent du même endroit de la source. */
const RUN = 8;

/** Vrai si l'un contient l'autre, ou s'ils partagent une suite de 8 mots. */
export function overlaps(a: string, b: string): boolean {
  const [x, y] = [a, b].map((s) => normalizeForQuote(s).toLowerCase()) as [string, string];
  if (x.includes(y) || y.includes(x)) return true;
  const words = x.split(" ");
  return words.some((_, i) => i + RUN <= words.length && ` ${y} `.includes(` ${words.slice(i, i + RUN).join(" ")} `));
}

/** Un extrait qui recoupe un point à ne pas affirmer, sans qu'une affirmation sûre couvre le même endroit. */
export const isBlockedQuote = (quote: string, d: Dossier) =>
  excludedClaims(d).some((c) => overlaps(quote, c.quote)) && !d.claims.some((c) => isUsable(c) && overlaps(quote, c.quote));

const bare = (s: string) => normalizeForQuote(s).replace(/\s+/g, "");
/** Suites de lignes d'un extrait, entre deux coupures « … ». */
const runsOf = (example: string) => example.split(/^[ \t]*(?:…|\.{3})[ \t]*$/m).filter((r) => r.trim());
/** Longueur, sans espaces, à partir de laquelle une suite de lignes prouve une copie. */
const MIN_RUN = 12;

/** Vrai si l'exemple est recopié d'une source : chaque suite de lignes s'y trouve, aux espaces près. */
export function isCopied(example: string, d: Dossier): boolean {
  const runs = runsOf(example).map(bare);
  return runs.some((r) => r.length >= MIN_RUN) && usableItems(d).some((i) => {
    const text = bare(i.text);
    return runs.every((r) => text.includes(r));
  });
}

/** Vrai si une partie de l'extrait recoupe un point à ne pas affirmer dont aucune affirmation sûre ne couvre la citation. */
export const isBlockedExample = (example: string, d: Dossier) => {
  const risky = excludedClaims(d).filter((c) => !d.claims.some((u) => isUsable(u) && overlaps(u.quote, c.quote)));
  return runsOf(example).some((r) => bare(r).length >= MIN_RUN && risky.some((c) => overlaps(r, c.quote)));
};
