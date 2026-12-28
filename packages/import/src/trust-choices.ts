/**
 * Sources que l'utilisateur juge fiables (niveau B) et personnes du catalogue qu'il retire. Une source est reconnue
 * par une clé : le compte sur un hébergeur partagé, le site ailleurs. Rien ici ne donne le niveau A.
 */
import type { ClaimStatus } from "@bbl/contracts";
import { isPublisherPage } from "./catalog";
import { COMMENTS, PEOPLE, personFor, personForHandle, type Person } from "./people";
import { setStatus, type StatusDeps } from "./relations/apply";
import { corroborate, uncorroborate } from "./relations/corroborate";
import { trustDelta } from "./extractor/run";
import { effectiveTrust } from "./relations/trust";
import { CHOICE_SOURCE, KEY_SOURCE, MINE_SOURCE, PERSON_SOURCE, UNKEYED_SOURCE, type SqlDb } from "./repo";

/** Hébergeurs où le premier élément du chemin est l'auteur. */
const SHARED = ["github.com", "gist.github.com", "huggingface.co", "x.com", "medium.com", "dev.to"];
/** Tout le monde y écrit, ou BBL n'en lit jamais le texte : aucune clé. */
const NEVER = ["youtube.com", "youtu.be", "reddit.com", "news.ycombinator.com", "linkedin.com", "stackoverflow.com", "threadreaderapp.com"];

/** Premiers éléments de chemin qui ne sont pas des comptes. */
const RESERVED: Record<string, readonly string[]> = {
  "x.com": ["i", "home", "search", "intent", "hashtag"],
  "github.com": ["orgs", "sponsors", "topics", "collections", "marketplace", "features", "about", "blog", "resources", "solutions"],
  "huggingface.co": ["papers", "collections", "docs", "learn", "posts", "models", "organizations"],
  "dev.to": ["t", "search"],
};

/** Clé de confiance d'une adresse (page importée ou adresse saisie), ou null. */
export function trustKey(address: string): string | null {
  const raw = address.trim();
  const full = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  if (!URL.canParse(full)) return null;
  const u = new URL(full);
  let host = u.hostname.replace(/^(www|mobile)\./, "");
  if (host === "twitter.com") host = "x.com";
  if (!host.includes(".") || NEVER.includes(host) || COMMENTS.test(u.pathname)) return null;
  if (!SHARED.includes(host)) return host;
  let segments = u.pathname.split("/").filter(Boolean);
  // Jeux de données, Spaces et billets de Hugging Face : l'auteur vient après.
  if (host === "huggingface.co" && ["datasets", "spaces", "blog"].includes(segments[0]?.toLowerCase() ?? "")) segments = segments.slice(1);
  const [owner, , ...rest] = segments;
  const name = owner?.toLowerCase();
  // Sur Medium, seul « @compte » désigne un auteur : une publication en a plusieurs.
  if (!name || RESERVED[host]?.includes(name) || (host === "medium.com" && !name.startsWith("@"))) return null;
  // Comme pour le catalogue : ni issues, ni pull requests, ni discussions.
  if ((host === "github.com" || host === "huggingface.co") && !isPublisherPage(rest, true)) return null;
  return `${host}/${name}`;
}

/** Clé d'un contenu déjà importé, d'après l'adresse de sa source (`source.url`) et la sienne. */
export function importedKey(sourceUrl: string, pageUrl: string): string | null {
  if (sourceUrl === UNKEYED_SOURCE) return null;
  if (sourceUrl.startsWith(KEY_SOURCE)) return sourceUrl.slice(KEY_SOURCE.length);
  if (sourceUrl.startsWith(MINE_SOURCE)) return sourceUrl.slice(sourceUrl.lastIndexOf("#") + 1);
  // Importé avant les clés. Sur X, rien ne distingue un post lu par l'app d'un fil collé par-dessus : pas de clé.
  return new URL(pageUrl).hostname === "x.com" ? null : trustKey(pageUrl);
}

/** Personne du catalogue à laquelle appartient cette clé. */
function personOfKey(key: string, pageUrl: string): Person | null {
  return key.startsWith("x.com/") ? personForHandle(key.slice("x.com/".length)) : personFor(pageUrl);
}

type FindChoice = (key: string) => Promise<{ name: string; trusted: boolean } | null>;

/** Marque et niveau de la source d'une page qui n'est pas celle d'un éditeur. */
export async function sourceIdentity(person: Person | null, key: string | null, choice: FindChoice) {
  if (person) {
    const url = `${PERSON_SOURCE}${person.id}`;
    if ((await choice(url))?.trusted !== false) return { url, trustLevel: "B" as const, userTrusted: false };
  }
  const mine = key ? await choice(key) : null;
  if (mine?.trusted) return { url: `${MINE_SOURCE}${mine.name.trim().toLowerCase().replaceAll("#", "")}#${key}`, trustLevel: "C" as const, userTrusted: true };
  return { url: key ? `${KEY_SOURCE}${key}` : null, trustLevel: "C" as const, userTrusted: false };
}

export interface TrustedSource {
  key: string;
  name: string;
}

export async function listChoices(db: SqlDb): Promise<{ trusted: TrustedSource[]; removedPeople: string[] }> {
  const rows = await db.all(
    "SELECT url, domain, user_trusted FROM source WHERE kind = 'credible_catalog' AND url LIKE ? ORDER BY domain, url", [`${CHOICE_SOURCE}%`]);
  const all = rows.map((r) => ({ key: (r.url as string).slice(CHOICE_SOURCE.length), name: r.domain as string, trusted: Boolean(r.user_trusted) }));
  return {
    trusted: all.filter((c) => c.trusted && !c.key.startsWith(PERSON_SOURCE)).map(({ key, name }) => ({ key, name })),
    removedPeople: all.filter((c) => !c.trusted && c.key.startsWith(PERSON_SOURCE)).map((c) => c.key.slice(PERSON_SOURCE.length)),
  };
}

async function saveChoice(db: SqlDb, key: string, name: string, trusted: boolean, newId: () => string): Promise<void> {
  const url = CHOICE_SOURCE + key;
  await db.run("DELETE FROM source WHERE kind = 'credible_catalog' AND url = ?", [url]);
  await db.run("INSERT INTO source (id, kind, url, domain, product, trust_level, user_trusted) VALUES (?,?,?,?,?,?,?)",
    [newId(), "credible_catalog", url, name, null, trusted ? "B" : "C", trusted ? 1 : 0]);
}

/** Juge une adresse fiable ; le même nom sur plusieurs adresses désigne une seule personne. Null : adresse refusée. */
export async function trustSource(db: SqlDb, address: string, name: string, deps: StatusDeps): Promise<{ key: string; moved: number } | null> {
  const key = trustKey(address);
  if (!key) return null;
  await saveChoice(db, key, name.trim() || key, true, deps.newId);
  return { key, moved: await reclassify(db, deps) };
}

export async function untrustSource(db: SqlDb, key: string, deps: StatusDeps): Promise<number> {
  await db.run("DELETE FROM source WHERE kind = 'credible_catalog' AND url = ?", [CHOICE_SOURCE + key]);
  return reclassify(db, deps);
}

/** Retire une personne du catalogue, ou la remet. */
export async function setPersonTrusted(db: SqlDb, personId: string, trusted: boolean, deps: StatusDeps): Promise<number> {
  const person = PEOPLE.find((p) => p.id === personId);
  if (!person) return 0;
  // Le choix « remise » est gardé : il permet de reclasser ce qui avait été déclassé.
  await saveChoice(db, `${PERSON_SOURCE}${personId}`, person.name, trusted, deps.newId);
  return reclassify(db, deps);
}

/**
 * Applique les choix à ce qui est déjà importé, sans appel à Claude. Rejouable : relancé après une coupure,
 * il finit le travail. Retourne le nombre de contenus qui ont changé de source.
 */
export async function reclassify(db: SqlDb, deps: StatusDeps): Promise<number> {
  const choiceOf: FindChoice = async (key) => {
    const [r] = await db.all("SELECT domain, user_trusted FROM source WHERE kind = 'credible_catalog' AND url = ?", [CHOICE_SOURCE + key]);
    return r ? { name: r.domain as string, trusted: Boolean(r.user_trusted) } : null;
  };
  const items = await db.all(
    `SELECT k.id, k.canonical_url, s.id AS source_id, s.url, s.domain, s.trust_level, s.user_trusted
     FROM knowledge_item k JOIN source s ON s.id = k.source_id
     WHERE k.canonical_url IS NOT NULL AND s.product IS NULL AND s.kind = 'manual'`, []);
  const moved: string[] = [];
  for (const item of items) {
    const sourceUrl = (item.url as string | null) ?? "";
    const pageUrl = item.canonical_url as string;
    if (sourceUrl === UNKEYED_SOURCE) continue;
    const personId = sourceUrl.startsWith(PERSON_SOURCE) && !sourceUrl.startsWith(MINE_SOURCE) ? sourceUrl.slice(PERSON_SOURCE.length) : null;
    const fromPerson = personId ? PEOPLE.find((p) => p.id === personId) ?? null : null;
    // Un post de personne vient de son compte, quel que soit celui écrit dans le lien.
    const key = fromPerson?.x && new URL(pageUrl).hostname === "x.com" ? `x.com/${fromPerson.x.toLowerCase()}`
      : importedKey(sourceUrl, pageUrl);
    let person = fromPerson;
    if (!person && key) {
      const other = personOfKey(key, pageUrl);
      // Seule une personne sur laquelle un choix a été fait est reconnue après coup.
      if (other && await choiceOf(`${PERSON_SOURCE}${other.id}`)) person = other;
    }
    const to = await sourceIdentity(person, key, choiceOf);
    // Rien à changer pour une source d'avant les clés que l'utilisateur ne vise pas.
    if (!to.url || to.url === sourceUrl || (to.url.startsWith(KEY_SOURCE) && !sourceUrl.startsWith("bbl:"))) continue;
    const [found] = await db.all(
      "SELECT id FROM source WHERE kind = 'manual' AND url = ? AND domain IS ? AND product IS NULL", [to.url, item.domain as string | null]);
    const id = (found?.id as string | undefined) ?? deps.newId();
    if (!found) {
      await db.run("INSERT INTO source (id, kind, url, domain, product, trust_level, user_trusted) VALUES (?,?,?,?,?,?,?)",
        [id, "manual", to.url, item.domain as string | null, null, to.trustLevel, to.userTrusted ? 1 : 0]);
    }
    const delta = trustDelta(
      effectiveTrust(item.trust_level as "B" | "C", null, null, Boolean(item.user_trusted)),
      effectiveTrust(to.trustLevel, null, null, to.userTrusted));
    // Le score suit dans la même écriture, sans appel à Claude. Nul ou à 0 (rien à apprendre), il reste tel quel.
    await db.run("UPDATE knowledge_item SET source_id = ?, score = CASE WHEN score > 0 THEN ROUND(score + ?, 2) ELSE score END WHERE id = ?",
      [id, delta, item.id as string]);
    await db.run("DELETE FROM source WHERE id = ? AND NOT EXISTS (SELECT 1 FROM knowledge_item WHERE source_id = source.id)", [item.source_id as string]);
    moved.push(item.id as string);
  }
  await settleStatuses(db, deps);
  return moved.length;
}

/** « À tester » suit le niveau de la source ; la corroboration est refaite, ou défaite. */
async function settleStatuses(db: SqlDb, deps: StatusDeps): Promise<void> {
  const claims = await db.all(
    `SELECT c.id, c.status, c.sort, s.trust_level, s.user_trusted
     FROM claim c JOIN knowledge_item k ON k.id = c.item_id JOIN source s ON s.id = k.source_id
     WHERE s.product IS NULL AND s.url LIKE 'bbl:%'`, []);
  for (const c of claims) {
    if (c.sort !== "practice") continue;
    const low = c.trust_level === "C" && !c.user_trusted;
    const [last] = await db.all("SELECT old_status, new_status, cause FROM claim_event WHERE claim_id = ? ORDER BY rowid DESC LIMIT 1", [c.id as string]);
    // Un arbitrage ou une vérification de l'utilisateur ne sont jamais défaits.
    if (last && last.cause !== "source") continue;
    const to: ClaimStatus | null = c.status === "to_test" && !low ? "current"
      : c.status === "current" && low && (!last || (last.old_status === "to_test" && last.new_status === "current")) ? "to_test" : null;
    if (to) await setStatus(db, c.id as string, c.status as ClaimStatus, to, "source", deps);
  }
  await uncorroborate(db, deps);
  // Toutes les sources reconnues, pas seulement celles déplacées : un passage coupé doit pouvoir finir.
  await corroborate(db, claims.map((c) => c.id as string), deps);
}
