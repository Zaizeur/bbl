import type { BblEvents, KnowledgeItem, LlmRoute, Provider, Source } from "@bbl/contracts";
import { attachSkill, runExtractor, saveExtraction, unattachedClaims } from "./extractor";
import { linkSkill } from "./extractor/links";
import { relateItemClaims } from "./relations";
import { effectiveTrust } from "./relations/trust";
import type { SqlDb } from "./repo";

/** Même forme que le HandlerResult de la file (apps/desktop/src/queue), sans en dépendre. */
export type ClassifyResult = { status: "done" } | { status: "rate_limited"; resumeAt?: string } | { status: "failed"; message: string };

export interface ClassifyDeps {
  db: SqlDb;
  provider: Provider;
  routes: { extractor: LlmRoute; relation_judge: LlmRoute };
  typologies: readonly [string, ...string[]];
  newId(): string;
  now(): string;
  emit<K extends keyof BblEvents>(name: K, data: BblEvents[K]): void;
}

/** Post remplacé par son fil : ancien texte, et affirmations déjà jugées (à ne pas rejuger : un arbitrage serait défait). */
export interface Replaced {
  text?: string;
  claimIds: string[];
  /** Affirmations d'une analyse allée au bout : sans compétence, c'est que l'utilisateur les a retirées de l'arbre. */
  settledIds?: string[];
}

const json = (v: unknown): string[] => {
  try {
    const a = JSON.parse(String(v ?? "[]"));
    return Array.isArray(a) ? a.map(String) : [];
  } catch {
    return [];
  }
};

const itemRow = async (db: SqlDb, itemId: string) => (await db.all(
  `SELECT k.*, s.trust_level, s.product AS source_product, s.user_trusted
   FROM knowledge_item k JOIN source s ON s.id = k.source_id WHERE k.id = ?`, [itemId]))[0];

/** Appelle l'Extracteur sur un contenu enregistré, avec le profil et les compétences actuels. */
async function extract(row: Record<string, unknown>, deps: ClassifyDeps) {
  const { db } = deps;
  const item: KnowledgeItem = {
    id: row.id as string, sourceId: row.source_id as string, canonicalUrl: (row.canonical_url as string) ?? null, title: row.title as string,
    author: (row.author as string) ?? null, publishedAt: (row.published_at as string) ?? null, importedAt: row.imported_at as string,
    text: row.text as string, summary: null, typology: null, simhash: (row.simhash as string) ?? null, score: null, relevanceReason: null,
    status: row.status as KnowledgeItem["status"],
  };
  const profileRow = (await db.all("SELECT typologies, level, tools, goal FROM user_profile WHERE id = 1", []))[0];
  const profile = {
    typologies: json(profileRow?.typologies), level: (profileRow?.level as string) ?? "beginner",
    tools: json(profileRow?.tools), goal: (profileRow?.goal as string) ?? null,
  };
  const skills = (await db.all("SELECT slug, title FROM skill ORDER BY slug", [])).map((s) => ({ slug: s.slug as string, title: s.title as string }));
  // Confiance de la source pour le score ; le niveau A par produit est réévalué affirmation par affirmation par le Juge.
  const sourceTrust = row.trust_level as Source["trustLevel"];
  const trust = sourceTrust === "A" ? "A" : effectiveTrust(sourceTrust, null, null, Boolean(row.user_trusted));
  const res = await runExtractor(item, trust, { profile, skills, typologies: deps.typologies },
    { provider: deps.provider, route: deps.routes.extractor });
  return { item, res };
}

/**
 * Rattrapage d'un contenu analysé avant que les imports ne remplissent l'arbre : l'Extracteur propose la compétence,
 * et seules les affirmations déjà enregistrées y sont rattachées (rien d'autre n'est réécrit).
 */
export async function attachItemSkill(itemId: string, deps: ClassifyDeps): Promise<ClassifyResult> {
  const { db } = deps;
  const row = await itemRow(db, itemId);
  if (!row || row.status !== "classified") return { status: "done" };
  const claims = await unattachedClaims(db, itemId);
  if (claims.length === 0) return { status: "done" };
  // Rattrapage coupé au milieu : la compétence est déjà choisie, on finit sans nouvel appel.
  const [begun] = await db.all("SELECT sc.skill_id FROM skill_claim sc JOIN claim c ON c.id = sc.claim_id WHERE c.item_id = ? LIMIT 1", [itemId]);
  if (begun) {
    for (const id of claims) await db.run("INSERT INTO skill_claim (skill_id, claim_id, weight) VALUES (?,?,1)", [begun.skill_id as string, id]);
    return { status: "done" };
  }
  if (!deps.routes.extractor.enabled) return { status: "failed", message: "L'Extracteur est désactivé dans les réglages." };
  const { res } = await extract(row, deps);
  if (!res.ok) {
    return res.error === "rate_limited" ? { status: "rate_limited", resumeAt: res.resumeAt } : { status: "failed", message: res.message };
  }
  const { slug, title } = res.output.skill;
  if (await attachSkill(db, res.output, claims, deps.newId)) {
    deps.emit("skill.proposed", { itemId, slug, title });
  }
  await linkSkill(db, slug, res.output.links);
  return { status: "done" };
}

/**
 * Tâche « classify » : Extracteur puis Juge de relations sur un contenu importé.
 * Rejouable : un contenu déjà classé ne repasse que par le Juge (relations et statuts sont idempotents).
 */
export async function classifyItem(itemId: string, deps: ClassifyDeps, replaced?: Replaced): Promise<ClassifyResult> {
  const { db } = deps;
  const row = await itemRow(db, itemId);
  if (!row) return { status: "failed", message: `Contenu introuvable : ${itemId}` };
  const status = row.status as KnowledgeItem["status"];
  if (status === "duplicate" || status === "error") return { status: "done" };

  if (status === "pending") {
    if (!deps.routes.extractor.enabled) return { status: "failed", message: "L'Extracteur est désactivé dans les réglages." };
    const { item, res } = await extract(row, deps);
    if (!res.ok) {
      if (res.error === "rate_limited") return { status: "rate_limited", resumeAt: res.resumeAt };
      if (res.error === "no_valid_claim") {
        // Un fil qui remplace un post garde les affirmations de celui-ci : le contenu reste exploitable.
        await db.run(`UPDATE knowledge_item SET status = CASE WHEN EXISTS (SELECT 1 FROM claim WHERE item_id = knowledge_item.id)
          THEN 'classified' ELSE 'error' END WHERE id = ?`, [itemId]);
        return { status: "done" };
      }
      return { status: "failed", message: res.message };
    }
    await saveExtraction(db, item, res, deps, replaced);
  }

  if (!deps.routes.relation_judge.enabled) return { status: "done" };
  const rel = await relateItemClaims(db, itemId, { ...deps, route: deps.routes.relation_judge }, replaced?.claimIds);
  if (rel.rateLimited) return { status: "rate_limited", resumeAt: rel.rateLimited.resumeAt };
  if (rel.failed.length > 0 && rel.judged === 0) {
    return { status: "failed", message: `Juge de relations en panne : ${rel.failed[0]!.message}` };
  }
  return { status: "done" };
}
