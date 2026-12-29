import type { BblEvents, KnowledgeItem, LlmRoute, LlmUsage, Provider, Source } from "@bbl/contracts";
import type { z } from "zod";
import type { SqlDb } from "../repo";
import { EXTRACTOR_PROMPT_VERSION, EXTRACTOR_SYSTEM_PROMPT, PART_PROMPT_VERSION, partInstructions } from "./prompt";
import { initialStatus } from "../relations/trust";
import { linkSkill } from "./links";
import { bareQuote, checkQuotes, normalizeForQuote } from "./quotes";
import { extractorSchema, type ExtractedClaim, type ExtractorOutput } from "./schema";

type TrustLevel = Source["trustLevel"];

/** Au-delà, le contenu est tronqué (environ 15 000 tokens). Les contenus longs sont lus par parties avant d'en arriver là (parts.ts). */
export const MAX_INPUT_CHARS = 60_000;

export interface ExtractorContext {
  profile: { typologies: string[]; level: string; tools: string[]; goal: string | null };
  /** Compétences existantes (slug et titre), pour rattacher plutôt que dupliquer. */
  skills: { slug: string; title: string }[];
  typologies: readonly [string, ...string[]];
}

/** Passage d'un contenu lu en plusieurs fois, et ce que les passages précédents ont donné. */
export interface PartContext {
  from: number;
  to: number;
  summary: string | null;
  skill: { slug: string; title: string } | null;
  claims: string[];
}

/** Empêche un contenu de fermer lui-même la balise qui l'encadre. */
const inert = (s: string) => s.replace(/<(\/?(?:contenu|deja_lu))/gi, "< $1");

const partSection = (p: PartContext) => [
  "## Lecture en plusieurs fois",
  partInstructions(p.from, p.to),
  "<deja_lu>",
  inert(`Résumé : ${p.summary ?? "rien n'a encore été lu"}`),
  inert(`Compétence choisie : ${p.skill ? `${p.skill.slug} : ${p.skill.title}` : "aucune"}`),
  "Affirmations déjà relevées :",
  ...(p.claims.length > 0 ? p.claims.map((c) => inert(`- ${c}`)) : ["aucune"]),
  "</deja_lu>",
];

/** Entrée de l'Extracteur : début stable (profil, arbre) puis contenu variable à la fin, pour le cache de prompt. */
export function buildExtractorInput(item: KnowledgeItem, ctx: ExtractorContext, part?: PartContext): string {
  const text = item.text.length > MAX_INPUT_CHARS ? `${item.text.slice(0, MAX_INPUT_CHARS)}\n[… contenu tronqué]` : item.text;
  return [
    "## Profil",
    `Intérêts : ${ctx.profile.typologies.join(", ") || "non précisés"}`,
    `Niveau : ${ctx.profile.level}`,
    `Outils : ${ctx.profile.tools.join(", ") || "non précisés"}`,
    `Objectif : ${ctx.profile.goal ?? "non précisé"}`,
    "## Typologies possibles",
    ctx.typologies.join(", "),
    "## Compétences existantes (slug : titre)",
    ctx.skills.map((s) => `${s.slug} : ${s.title}`).join("\n") || "aucune",
    ...(part ? partSection(part) : []),
    "## Contenu importé",
    "<contenu>",
    inert(`Titre : ${item.title}`),
    inert(`Auteur : ${item.author ?? "inconnu"} · Publié : ${item.publishedAt ?? "date inconnue"} · URL : ${item.canonicalUrl ?? "aucune"}`),
    "",
    inert(text),
    "</contenu>",
  ].join("\n");
}

const TRUST_WEIGHT: Record<TrustLevel, number> = { A: 1, B: 0.7, C: 0.4 };

/** Score P·A·N·C de la spec, entre 0 et 1. N vaut 1 pour une compétence nouvelle, 0,3 sinon. Sans affirmation, 0 : rien à apprendre. */
export function relevanceScore(out: Pick<ExtractorOutput, "relevance" | "skill" | "claims">, trust: TrustLevel): number {
  if (out.claims.length === 0) return 0;
  const n = out.skill.existing ? 0.3 : 1;
  const s = 0.35 * (out.relevance.profile / 5) + 0.25 * (out.relevance.actionability / 5) + 0.2 * n + 0.2 * TRUST_WEIGHT[trust];
  return Math.round(s * 100) / 100;
}

/** Ce qu'un changement de confiance de la source ajoute à un score déjà calculé (tous ses termes sont au centième). */
export const trustDelta = (from: TrustLevel, to: TrustLevel) => Math.round(0.2 * (TRUST_WEIGHT[to] - TRUST_WEIGHT[from]) * 100) / 100;

export type ExtractionResult =
  | { ok: true; output: ExtractorOutput; rejected: ExtractedClaim[]; score: number; usage: LlmUsage; trust: TrustLevel }
  | { ok: false; error: "cli_error" | "invalid_schema" | "rate_limited" | "cancelled" | "no_valid_claim"; message: string; resumeAt?: string };

/** Un appel à l'Extracteur, puis le contrôle des citations en code. Avec `part`, `item.text` est le seul passage à lire. */
export async function runExtractor(
  item: KnowledgeItem, trust: TrustLevel, ctx: ExtractorContext,
  deps: { provider: Provider; route: LlmRoute; signal?: AbortSignal }, part?: PartContext,
): Promise<ExtractionResult> {
  const schema = extractorSchema(ctx.typologies) as z.ZodType<ExtractorOutput>;
  const res = await deps.provider.call<ExtractorOutput>({
    agent: "extractor", promptVersion: part ? PART_PROMPT_VERSION : EXTRACTOR_PROMPT_VERSION, route: deps.route,
    systemPrompt: EXTRACTOR_SYSTEM_PROMPT, input: buildExtractorInput(item, ctx, part), schema, signal: deps.signal,
  });
  if (!res.ok) return res;
  const { kept, rejected } = checkQuotes(item.text, res.value.claims);
  // Aucune affirmation proposée est une réponse valable ; toutes rejetées est un échec.
  if (rejected.length > 0 && kept.length === 0) {
    return { ok: false, error: "no_valid_claim", message: "Aucune affirmation n'a de citation exacte dans la source : contenu non classé." };
  }
  const known = new Set(ctx.skills.map((s) => s.slug));
  const skill = { ...res.value.skill, existing: res.value.skill.existing && known.has(res.value.skill.slug) };
  const output = { ...res.value, claims: kept, skill };
  return { ok: true, output, rejected, score: relevanceScore(output, trust), usage: res.usage, trust };
}

/**
 * Enregistre une extraction : affirmations (« à tester » pour une pratique de source C, sinon « current »),
 * puis rattachement à la compétence de l'arbre. Une compétence inconnue est ajoutée à l'arbre et signalée par
 * skill.proposed. Sans affirmation, aucune compétence n'est créée.
 * Si le contenu a déjà des affirmations (fil collé sur un post), elles restent : seules les nouvelles sont
 * ajoutées, sur la même compétence. `previous` : texte déjà analysé, dont rien n'est repris, et affirmations d'une analyse allée au bout.
 * Rejouable : si l'app a été coupée avant la fin des rattachements, ceux qui manquent sont faits à la reprise.
 */
export async function saveExtraction(
  db: SqlDb, item: KnowledgeItem, result: Extract<ExtractionResult, { ok: true }>,
  deps: { newId(): string; emit<K extends keyof BblEvents>(name: K, data: BblEvents[K]): void },
  previous: { text?: string; settledIds?: string[] } = {},
): Promise<string[]> {
  const { output, score } = result;
  const ids: string[] = [];
  const known = (await db.all("SELECT quote FROM claim WHERE item_id = ?", [item.id])).map((r) => bareQuote(r.quote as string));
  const before = known.length > 0 && previous.text ? normalizeForQuote(previous.text) : "";
  const claims = output.claims.filter((c) => {
    const quote = bareQuote(c.quote);
    // Une citation plus longue qu'une ancienne apporte la suite du fil : on la garde.
    return !before.includes(quote) && !known.some((k) => k.includes(quote));
  });
  for (const c of claims) {
    const id = deps.newId();
    ids.push(id);
    await db.run("INSERT INTO claim (id, item_id, text, quote, sort, product, status) VALUES (?,?,?,?,?,?,?)",
      [id, item.id, c.text, c.quote, c.sort, c.product, initialStatus(c.sort, result.trust)]);
  }
  const [skill] = await db.all(
    `SELECT s.slug, s.title, s.level FROM claim c JOIN skill_claim sc ON sc.claim_id = c.id JOIN skill s ON s.id = sc.skill_id
     WHERE c.item_id = ? LIMIT 1`, [item.id]);
  const target = skill ? { ...output, skill: { ...output.skill, slug: skill.slug as string, title: skill.title as string } } : output;
  // Les anciennes affirmations sans compétence ont pu être retirées de l'arbre par l'utilisateur : on n'y touche pas.
  const missing = (await unattachedClaims(db, item.id)).filter((id) => !previous.settledIds?.includes(id));
  const added = missing.length > 0 && (await attachSkill(db, target, missing, deps.newId));
  // Les liens proposés valent pour la compétence proposée : pas pour celle que le contenu avait déjà, si elle diffère.
  if (output.claims.length > 0 && target.skill.slug === output.skill.slug) await linkSkill(db, output.skill.slug, output.links);
  await db.run("UPDATE knowledge_item SET summary = ?, typology = ?, score = ?, relevance_reason = ?, status = 'classified' WHERE id = ?",
    [output.summary, output.typology, score, output.relevance.why, item.id]);
  if (added) deps.emit("skill.proposed", { itemId: item.id, slug: output.skill.slug, title: output.skill.title });
  return ids;
}

/** Affirmations d'un contenu, hors écartées, qui ne sont dans aucune compétence. */
export const unattachedClaims = async (db: SqlDb, itemId: string): Promise<string[]> =>
  (await db.all(
    `SELECT id FROM claim WHERE item_id = ? AND status <> 'rejected'
       AND NOT EXISTS (SELECT 1 FROM skill_claim sc WHERE sc.claim_id = claim.id) ORDER BY rowid`, [itemId])).map((c) => c.id as string);

/** Rattache les affirmations à la compétence du même slug, créée au besoin. Vrai si elle vient d'être créée. */
export async function attachSkill(db: SqlDb, output: ExtractorOutput, claimIds: string[], newId: () => string): Promise<boolean> {
  const { slug, title, level } = output.skill;
  // OR IGNORE : le slug est unique, une compétence déjà là (même créée à l'instant) est réutilisée.
  const id = newId();
  await db.run("INSERT OR IGNORE INTO skill (id, slug, title, typology, level) VALUES (?,?,?,?,?)", [id, slug, title, output.typology, level]);
  const skillId = (await db.all("SELECT id FROM skill WHERE slug = ?", [slug]))[0]!.id as string;
  for (const claimId of claimIds) await db.run("INSERT INTO skill_claim (skill_id, claim_id, weight) VALUES (?,?,1)", [skillId, claimId]);
  return skillId === id;
}
