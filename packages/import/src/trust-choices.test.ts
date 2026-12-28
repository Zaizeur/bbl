import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { JSDOM } from "jsdom";
import { describe, expect, test } from "vitest";
import { importSource, listChoices, reclassify, setPersonTrusted, sqlImportRepo, trustKey, trustSource, untrustSource, type ImportDeps, type SqlDb } from "./index";

const migration = ["001_init", "002_relevance_reason", "006_item_part"]
  .map((f) => readFileSync(new URL(`../../contracts/migrations/${f}.sql`, import.meta.url), "utf8")).join("\n");

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migration);
  const db: SqlDb = {
    run: (sql, p) => sqlite.prepare(sql).run(...p),
    all: (sql, p) => sqlite.prepare(sql).all(...p) as Record<string, unknown>[],
  };
  let n = 0;
  const status = { newId: () => `s${++n}`, now: () => "2026-12-28T12:00:00.000Z", emit: () => {} };
  const deps: ImportDeps = {
    repo: sqlImportRepo(db),
    fetch: async (url) => ({ status: 200, finalUrl: url, body: `<html><head><title>T ${url}</title></head><body><article><h1>Titre</h1><p>${
      `Un texte assez long sur les agents, propre à la page ${url}, avec ses détails. `.repeat(8)}</p></article></body></html>` }),
    parseHtml: (html, url) => new JSDOM(html, { url }).window.document,
    extractPdf: async () => null,
    now: status.now,
    newId: () => `i${++n}`,
  };
  const add = async (url: string) => {
    const r = await importSource({ kind: "url", url }, deps);
    if (!("item" in r)) throw new Error(JSON.stringify(r));
    return r.item.id;
  };
  const source = (item: string) => sqlite.prepare(
    "SELECT s.url, s.trust_level AS level, s.user_trusted AS mine FROM knowledge_item k JOIN source s ON s.id = k.source_id WHERE k.id = ?").get(item) as
    { url: string; level: string; mine: number };
  const claim = (id: string, item: string, sort = "practice", state = "to_test") => sqlite.prepare(
    "INSERT INTO claim (id, item_id, text, quote, sort, product, status) VALUES (?,?,?,?,?,?,?)").run(id, item, id, id, sort, "Outil", state);
  const state = (id: string) => (sqlite.prepare("SELECT status FROM claim WHERE id = ?").get(id) as { status: string }).status;
  return { sqlite, db, deps, status, add, source, claim, state };
}

describe("clé d'une source", () => {
  test("par compte sur un hébergeur partagé, par site ailleurs", () => {
    expect(trustKey("https://github.com/Ada/outil")).toBe("github.com/ada");
    expect(trustKey("twitter.com/Ada")).toBe("x.com/ada");
    expect(trustKey("https://x.com/ada/status/1")).toBe("x.com/ada");
    expect(trustKey("www.exemple.dev/billet")).toBe("exemple.dev");
    expect(trustKey("huggingface.co/datasets/ada/jeu")).toBe("huggingface.co/ada");
    for (const refused of ["github.com", "github.com/orgs/x", "medium.com/publication/billet", "dev.to/t/ai", "huggingface.co/papers/1", "https://github.com/ada/outil/issues/1", "https://x.com/i/status/1",
      "https://youtube.com/watch?v=a", "reddit.com/r/x", "exemple.dev/comments/2", "pas une adresse"]) {
      expect(trustKey(refused), refused).toBeNull();
    }
  });
});

describe("choix de l'utilisateur", () => {
  test("juger fiable reclasse ce compte seulement, et se défait", async () => {
    const t = setup();
    const ada = await t.add("https://dev.to/ada/un");
    const bob = await t.add("https://dev.to/bob/deux");
    t.claim("p", ada);
    t.claim("q", bob);
    expect(await trustSource(t.db, "https://dev.to/ada", "Ada", t.status)).toEqual({ key: "dev.to/ada", moved: 1 });
    expect(t.source(ada)).toMatchObject({ level: "C", mine: 1 });
    expect(t.source(bob).mine).toBe(0);
    expect([t.state("p"), t.state("q")]).toEqual(["current", "to_test"]);
    // Un nouvel import du même compte hérite du choix.
    expect(t.source(await t.add("https://dev.to/ada/trois")).mine).toBe(1);
    expect((await listChoices(t.db)).trusted).toEqual([{ key: "dev.to/ada", name: "Ada" }]);
    await untrustSource(t.db, "dev.to/ada", t.status);
    expect(t.source(ada)).toMatchObject({ level: "C", mine: 0 });
    expect(t.state("p")).toBe("to_test");
    expect(await reclassify(t.db, t.status)).toBe(0);
  });

  test("un texte collé ne devient jamais fiable", async () => {
    const t = setup();
    const r = await importSource({ kind: "text", url: "https://x.com/ada/status/9", text: "Une astuce collée à la main, assez longue." }, t.deps);
    const id = (r as { item: { id: string } }).item.id;
    expect((await trustSource(t.db, "x.com/ada", "Ada", t.status))?.moved).toBe(0);
    expect(t.source(id)).toMatchObject({ url: "bbl:unkeyed", mine: 0 });
  });

  test("un post X importé avant les clés n'est pas reclassé : il peut avoir été recouvert d'un fil collé", async () => {
    const t = setup();
    t.sqlite.exec(`INSERT INTO source (id, kind, url, domain, trust_level) VALUES ('old','manual','https://x.com','x.com','C')`);
    t.sqlite.exec(`INSERT INTO knowledge_item (id, source_id, canonical_url, title, author, imported_at, text) VALUES ('k','old','https://x.com/ada/status/1','T','Ada','d','t')`);
    expect((await trustSource(t.db, "x.com/ada", "Ada", t.status))?.moved).toBe(0);
  });

  test("retirer puis remettre une personne du catalogue", async () => {
    const t = setup();
    const post = await t.add("https://simonwillison.net/2026/billet");
    t.claim("p", post, "practice", "current");
    expect(await setPersonTrusted(t.db, "simon-willison", false, t.status)).toBe(1);
    expect(t.source(post)).toMatchObject({ url: "bbl:key:simonwillison.net", level: "C" });
    expect(t.state("p")).toBe("to_test");
    expect((await listChoices(t.db)).removedPeople).toEqual(["simon-willison"]);
    await setPersonTrusted(t.db, "simon-willison", true, t.status);
    expect(t.source(post)).toMatchObject({ url: "bbl:person/simon-willison", level: "B" });
    expect(t.state("p")).toBe("current");
  });

  test("deux sources fiables corroborent sans rien rendre obsolète, et le retrait le défait", async () => {
    const t = setup();
    const a = await t.add("https://un.dev/a");
    const b = await t.add("https://deux.dev/b");
    const c = await t.add("https://trois.dev/c");
    t.claim("a", a, "fact", "contested");
    t.claim("b", b, "fact", "current");
    t.claim("c", c, "fact", "contested");
    t.sqlite.exec(`INSERT INTO claim_relation VALUES ('b','a','refines','[même] x'), ('c','a','contradicts','y')`);
    await trustSource(t.db, "un.dev", "Un", t.status);
    expect(t.state("a")).toBe("contested");
    await trustSource(t.db, "deux.dev", "Deux", t.status);
    expect([t.state("a"), t.state("c")]).toEqual(["current", "contested"]);
    await untrustSource(t.db, "deux.dev", t.status);
    expect([t.state("a"), t.state("c")]).toEqual(["contested", "contested"]);
  });

  test("deux adresses d'un même nom ne comptent qu'une fois", async () => {
    const t = setup();
    const a = await t.add("https://un.dev/a");
    const b = await t.add("https://deux.dev/b");
    const c = await t.add("https://trois.dev/c");
    t.claim("a", a, "fact", "contested");
    t.claim("b", b, "fact", "current");
    t.claim("c", c, "fact", "contested");
    t.sqlite.exec(`INSERT INTO claim_relation VALUES ('b','a','refines','[même] x'), ('c','a','contradicts','y')`);
    await trustSource(t.db, "un.dev", "Ada", t.status);
    await trustSource(t.db, "deux.dev", "ada", t.status);
    expect(t.state("a")).toBe("contested");
  });
});

describe("score des contenus déjà importés", () => {
  test("suit la confiance de la source, dans les deux sens, sans ressusciter un contenu à 0", async () => {
    const t = setup();
    const [ada, vide, attente] = [await t.add("https://dev.to/ada/un"), await t.add("https://dev.to/ada/deux"), await t.add("https://dev.to/ada/trois")];
    t.sqlite.prepare("UPDATE knowledge_item SET score = ? WHERE id = ?").run(0.63, ada);
    t.sqlite.prepare("UPDATE knowledge_item SET score = 0 WHERE id = ?").run(vide);
    const scores = () => [ada, vide, attente].map((id) => (t.sqlite.prepare("SELECT score FROM knowledge_item WHERE id = ?").get(id) as { score: number | null }).score);
    await trustSource(t.db, "dev.to/ada", "Ada", t.status);
    expect(scores()).toEqual([0.69, 0, null]);
    await reclassify(t.db, t.status);
    expect(scores()).toEqual([0.69, 0, null]);
    await untrustSource(t.db, "dev.to/ada", t.status);
    expect(scores()).toEqual([0.63, 0, null]);
  });
});
