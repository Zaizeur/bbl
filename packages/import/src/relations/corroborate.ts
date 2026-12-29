import type { ClaimStatus } from "@bbl/contracts";
import { bareQuote, normalizeForQuote } from "../extractor/quotes";
import { PERSON_SOURCE, type SqlDb } from "../repo";
import { setStatus, type StatusDeps } from "./apply";
import { effectiveTrust, type Trust } from "./trust";

/** Préfixe de claim_relation.evidence : les deux affirmations disent la même chose (seul cas qui corrobore). */
export const SAME_MARK = "[même] ";

interface Node {
  id: string;
  status: ClaimStatus;
  trust: Trust;
  domain: string | null;
  /** Source d'une personne du catalogue. */
  person: string | null;
  url: string | null;
  text: string;
  published: string | null;
  /** La page la dit encore : sinon la date de la page, relue depuis, n'est pas la sienne. */
  stated: boolean;
}

/** X ne donne que des liens raccourcis : un post qui en contient un cite peut-être l'autre post. */
const hidesLink = (a: Node, b: Node) => a.domain === "x.com" && b.domain === "x.com" && a.text.includes("https://t.co/");

/**
 * Deux sources B indépendantes : domaines différents, aucune ne citant l'autre. Entre deux personnes du catalogue,
 * c'est la personne qui compte (deux comptes X se valent, le blog et le post d'une même personne non).
 */
const independent = (a: Node, b: Node) => !(hidesLink(a, b) || hidesLink(b, a)) && Boolean(a.domain && b.domain && (a.person && b.person ? a.person !== b.person : a.domain !== b.domain)
  && !(b.url && a.text.includes(b.url)) && !(a.url && b.text.includes(a.url)));

/** Un côté tranche avec une source A, ou deux sources B indépendantes. */
function isStrong(side: Node[]): boolean {
  if (side.some((n) => n.trust === "A")) return true;
  const b = side.filter((n) => n.trust === "B");
  return b.some((x, i) => b.slice(i + 1).some((y) => independent(x, y)));
}

/** Affirmations vivantes, leurs contradictions et les « côtés » qui disent la même chose. */
async function graph(db: SqlDb) {
  const rows = await db.all(
    `SELECT c.id, c.item_id, c.quote, c.status, c.product, s.trust_level, s.product AS source_product, s.user_trusted, s.domain, s.url AS source_url, k.canonical_url, k.text, k.published_at
     FROM claim c JOIN knowledge_item k ON k.id = c.item_id JOIN source s ON s.id = k.source_id
     WHERE c.status NOT IN ('rejected','obsolete')`, []);
  // Un long contenu a des centaines d'affirmations : son texte n'est préparé qu'une fois.
  const prepared = new Map<string, string>();
  const textOf = (r: Record<string, unknown>) => {
    const id = r.item_id as string;
    if (!prepared.has(id)) prepared.set(id, normalizeForQuote(r.text as string));
    return prepared.get(id)!;
  };
  const nodes = new Map<string, Node>(rows.map((r) => [r.id as string, {
    id: r.id as string, status: r.status as ClaimStatus, domain: (r.domain as string) ?? null,
    // Les adresses d'une même source de l'utilisateur (avant « # ») comptent pour une seule personne.
    person: (r.source_url as string | null)?.startsWith(PERSON_SOURCE) ? (r.source_url as string).split("#")[0]! : null, url: (r.canonical_url as string) ?? null,
    text: r.text as string, published: (r.published_at as string) ?? null,
    stated: textOf(r).includes(bareQuote(r.quote as string)),
    trust: effectiveTrust(r.trust_level as Trust, (r.source_product as string) ?? null, (r.product as string) ?? null, Boolean(r.user_trusted)),
  }]));
  const rels = (await db.all("SELECT from_id, to_id, type, evidence FROM claim_relation", []))
    .map((r) => ({ from: r.from_id as string, to: r.to_id as string, type: r.type as string, evidence: (r.evidence as string) ?? "" }))
    .filter((r) => nodes.has(r.from) && nodes.has(r.to));
  const same = rels.filter((r) => r.type === "refines" && r.evidence.startsWith(SAME_MARK));
  const conflicts = rels.filter((r) => r.type !== "refines");

  const side = (id: string): Node[] => {
    const seen = new Set([id]);
    for (const x of seen) {
      for (const r of same) {
        if (r.from === x) seen.add(r.to);
        if (r.to === x) seen.add(r.from);
      }
    }
    return [...seen].map((x) => nodes.get(x)!);
  };
  /** Vrai si ce côté l'emporte sur chacune de ses contradictions. */
  const wins = (mine: Node[]) => {
    const ids = new Set(mine.map((n) => n.id));
    const against = conflicts.flatMap((r) => (ids.has(r.from) ? [r.to] : ids.has(r.to) ? [r.from] : [])).filter((x) => !ids.has(x));
    return isStrong(mine) && against.every((x) => !isStrong(side(x)));
  };

  return { nodes, conflicts, side, wins };
}

/**
 * Corroboration automatique (code, sans LLM) des contradictions que touchent ces affirmations.
 * Le côté seul à être assez appuyé repasse « current ». L'autre ne devient obsolète que si une source
 * officielle, publiée après lui, appuie le gagnant ; sinon il reste contesté, à arbitrer.
 */
export async function corroborate(db: SqlDb, claimIds: string[], deps: StatusDeps): Promise<number> {
  const { nodes, conflicts, side, wins } = await graph(db);
  const touched = new Set(claimIds);
  let changes = 0;
  const set = async (n: Node, to: ClaimStatus) => {
    await setStatus(db, n.id, n.status, to, "source", deps);
    n.status = to;
    changes++;
  };
  for (const r of conflicts) {
    for (const [winnerId, loserId] of [[r.from, r.to], [r.to, r.from]] as const) {
      const winner = side(winnerId);
      const loser = side(loserId);
      if (![...winner, ...loser].some((n) => touched.has(n.id))) continue;
      const lost = nodes.get(loserId)!;
      if (lost.status !== "contested" && nodes.get(winnerId)!.status !== "contested") continue;
      if (winner.includes(lost) || !wins(winner)) continue;
      for (const n of winner) if (n.status === "contested") await set(n, "current");
      const official = winner.find((n) => n.trust === "A" && n.stated && n.published && lost.published && n.published > lost.published);
      if (official && lost.status === "contested") {
        await set(lost, "obsolete");
        await db.run("UPDATE claim SET superseded_by = ? WHERE id = ?", [official.id, lost.id]);
      }
    }
  }
  return changes;
}

/**
 * Une source perd la confiance de l'utilisateur : une affirmation que seule la corroboration avait remise « current »
 * redevient contestée si son côté ne l'emporte plus. Un arbitrage ou une vérification ne sont jamais défaits.
 */
export async function uncorroborate(db: SqlDb, deps: StatusDeps): Promise<number> {
  const { nodes, conflicts, side, wins } = await graph(db);
  let changes = 0;
  for (const id of new Set(conflicts.flatMap((r) => [r.from, r.to]))) {
    const n = nodes.get(id)!;
    if (n.status !== "current" || wins(side(id))) continue;
    const [last] = await db.all("SELECT old_status, new_status, cause FROM claim_event WHERE claim_id = ? ORDER BY rowid DESC LIMIT 1", [id]);
    if (last?.cause !== "source" || last.old_status !== "contested" || last.new_status !== "current") continue;
    await setStatus(db, id, "current", "contested", "source", deps);
    n.status = "contested";
    changes++;
  }
  return changes;
}
