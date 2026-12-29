import type { KnowledgeItem, Source } from "@bbl/contracts";
import { readText } from "./extractor/parts";

/** Début de source.url pour la source d'une personne du catalogue (les autres gardent l'origine de la page). */
export const PERSON_SOURCE = "bbl:person/";
/** Une source ajoutée par l'utilisateur compte comme une personne : `…mine:<nom>#<clé>`. */
export const MINE_SOURCE = `${PERSON_SOURCE}mine:`;
/** Page lue par l'app, reconnue par sa clé (voir trust-choices). */
export const KEY_SOURCE = "bbl:key:";
/** Texte collé ou fork : ne peut jamais être jugé fiable. */
export const UNKEYED_SOURCE = "bbl:unkeyed";
/** Ligne de `source` qui garde un choix de l'utilisateur ; aucun contenu n'y est rattaché. */
export const CHOICE_SOURCE = "bbl:choice:";

/** Ce dont l'import a besoin côté base (WS3 en est propriétaire). */
export interface ImportRepo {
  findItemByUrl(canonicalUrl: string): Promise<KnowledgeItem | null>;
  /** Empreintes des contenus déjà importés (hors doublons). */
  listSimhashes(): Promise<{ id: string; simhash: string }[]>;
  /** `mark` : source.url exacte en `bbl:` ; sans elle, seules les sources sans marque conviennent. */
  findManualSource(domain: string | null, product: string | null, mark: string | null): Promise<Source | null>;
  /** Choix de l'utilisateur sur une clé : vrai = fiable, faux = retirée, null = aucun. */
  findChoice(key: string): Promise<{ name: string; trusted: boolean } | null>;
  insertSource(source: Source): Promise<void>;
  insertItem(item: KnowledgeItem): Promise<void>;
  /** Ce qui a vraiment été analysé de son texte (un contenu long peut n'être lu qu'en partie). */
  readText(item: KnowledgeItem): Promise<string>;
  /** Remplace texte, empreinte, date et statut d'un contenu ; ses affirmations restent. */
  replaceItemText(previous: KnowledgeItem, next: KnowledgeItem): Promise<void>;
}

type Param = string | number | null;
/** SQLite minimal et asynchrone : node:sqlite en test, tauri-plugin-sql dans l'app. */
export interface SqlDb {
  run(sql: string, params: Param[]): Promise<unknown> | unknown;
  all(sql: string, params: Param[]): Promise<Record<string, unknown>[]> | Record<string, unknown>[];
}

const ITEM_COLS = "id, source_id, canonical_url, title, author, published_at, imported_at, text, summary, typology, simhash, score, relevance_reason, status";

function toItem(r: Record<string, unknown>): KnowledgeItem {
  return {
    id: r.id as string, sourceId: r.source_id as string, canonicalUrl: (r.canonical_url as string) ?? null,
    title: r.title as string, author: (r.author as string) ?? null, publishedAt: (r.published_at as string) ?? null,
    importedAt: r.imported_at as string, text: r.text as string, summary: (r.summary as string) ?? null,
    typology: (r.typology as string) ?? null, simhash: (r.simhash as string) ?? null,
    score: (r.score as number) ?? null, relevanceReason: (r.relevance_reason as string) ?? null, status: r.status as KnowledgeItem["status"],
  };
}

/** Implémentation SQL de ImportRepo sur les migrations de @bbl/contracts (index FTS tenu à jour). */
export function sqlImportRepo(db: SqlDb): ImportRepo {
  return {
    async findItemByUrl(url) {
      // Un post X garde le même numéro quel que soit le compte écrit dans l'adresse (« i » depuis Thread Reader).
      const post = /^https:\/\/x\.com\/\w+(\/status\/\d+)$/.exec(url)?.[1];
      const rows = await db.all(
        `SELECT ${ITEM_COLS} FROM knowledge_item WHERE canonical_url = ?${post ? " OR canonical_url GLOB ?" : ""}`,
        post ? [url, `https://x.com/*${post}`] : [url]);
      return rows[0] ? toItem(rows[0]) : null;
    },
    async listSimhashes() {
      const rows = await db.all("SELECT id, simhash FROM knowledge_item WHERE simhash IS NOT NULL AND status <> 'duplicate'", []);
      return rows.map((r) => ({ id: r.id as string, simhash: r.simhash as string }));
    },
    async findChoice(key) {
      const [r] = await db.all("SELECT domain, user_trusted FROM source WHERE kind = 'credible_catalog' AND url = ?", [CHOICE_SOURCE + key]);
      return r ? { name: r.domain as string, trusted: Boolean(r.user_trusted) } : null;
    },
    async findManualSource(domain, product, mark) {
      const rows = await db.all(
        "SELECT id, kind, url, domain, product, trust_level, user_trusted FROM source WHERE kind = 'manual' AND domain IS ? AND product IS ? "
        + (mark ? "AND url = ?" : "AND (url IS NULL OR url NOT LIKE 'bbl:%')"),
        mark ? [domain, product, mark] : [domain, product]);
      const r = rows[0];
      return r ? { id: r.id as string, kind: "manual", url: (r.url as string) ?? null, domain: (r.domain as string) ?? null,
        product: (r.product as string) ?? null, trustLevel: r.trust_level as Source["trustLevel"], userTrusted: Boolean(r.user_trusted) } : null;
    },
    async insertSource(s) {
      await db.run("INSERT INTO source (id, kind, url, domain, product, trust_level, user_trusted) VALUES (?,?,?,?,?,?,?)",
        [s.id, s.kind, s.url, s.domain, s.product, s.trustLevel, s.userTrusted ? 1 : 0]);
    },
    readText: (item) => readText(db, item),
    async replaceItemText(previous, next) {
      // Les parties lues sont des positions dans l'ancien texte.
      await db.run("DELETE FROM item_part WHERE item_id = ?", [previous.id]);
      // Index FTS « content » : on retire l'ancienne ligne avec les valeurs indexées à l'insertion (résumé vide).
      await db.run("INSERT INTO knowledge_item_fts (knowledge_item_fts, rowid, title, text, summary) SELECT 'delete', rowid, title, ?, NULL FROM knowledge_item WHERE id = ?",
        [previous.text, previous.id]);
      await db.run("UPDATE knowledge_item SET text = ?, simhash = ?, published_at = ?, status = ?, source_id = ? WHERE id = ?",
        [next.text, next.simhash, next.publishedAt, next.status, next.sourceId, next.id]);
      await db.run("INSERT INTO knowledge_item_fts (rowid, title, text, summary) SELECT rowid, title, text, NULL FROM knowledge_item WHERE id = ?", [next.id]);
    },
    async insertItem(i) {
      await db.run(`INSERT INTO knowledge_item (${ITEM_COLS}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [i.id, i.sourceId, i.canonicalUrl, i.title, i.author, i.publishedAt, i.importedAt, i.text, i.summary, i.typology, i.simhash, i.score, i.relevanceReason, i.status]);
      await db.run("INSERT INTO knowledge_item_fts (rowid, title, text, summary) SELECT rowid, title, text, summary FROM knowledge_item WHERE id = ?", [i.id]);
    },
  };
}
