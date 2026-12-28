import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { arbitrate, corroborate, listConflicts, SAME_MARK, type StatusDeps } from "./index";

const migration = readFileSync(new URL("../../../contracts/migrations/001_init.sql", import.meta.url), "utf8");

/** o (ancienne) contredite par n (nouvelle) ; s redit n depuis une autre source. */
function setup(opts: { trustS?: string; domainS?: string; textS?: string } = {}) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migration);
  const add = (id: string, trust: string, domain: string, date: string, status: string, text = "x") => {
    sqlite.prepare("INSERT INTO source (id, kind, domain, product, trust_level) VALUES (?, 'manual', ?, 'Claude', ?)").run(`s-${id}`, domain, trust);
    sqlite.prepare("INSERT INTO knowledge_item (id, source_id, canonical_url, title, published_at, imported_at, text) VALUES (?,?,?,?,?,?,?)")
      .run(`i-${id}`, `s-${id}`, `https://${domain}/${id}`, `Titre ${id}`, date, date, `${text} q`);
    sqlite.prepare("INSERT INTO claim (id, item_id, text, quote, sort, product, status) VALUES (?,?,?,'q','fact','Claude',?)")
      .run(id, `i-${id}`, `Affirmation ${id}`, status);
  };
  add("o", "B", "a.dev", "2026-01-01T00:00:00Z", "contested");
  add("n", "B", "b.dev", "2026-06-01T00:00:00Z", "contested");
  add("s", opts.trustS ?? "B", opts.domainS ?? "c.dev", "2026-07-01T00:00:00Z", "current", opts.textS);
  sqlite.exec(`INSERT INTO claim_relation (from_id, to_id, type) VALUES ('n','o','contradicts');
    INSERT INTO claim_relation (from_id, to_id, type, evidence) VALUES ('s','n','refines','${SAME_MARK}pareil');`);
  const db = { run: (q: string, p: (string | number | null)[]) => sqlite.prepare(q).run(...p), all: (q: string, p: (string | number | null)[]) => sqlite.prepare(q).all(...p) as Record<string, unknown>[] };
  let k = 0;
  const deps: StatusDeps = { newId: () => `e${++k}`, now: () => "2026-12-23T12:00:00Z", emit: () => {} };
  const status = () => Object.fromEntries(sqlite.prepare("SELECT id, status FROM claim").all().map((r) => [r.id, r.status]));
  return { sqlite, db, deps, status };
}

test("deux sources B indépendantes confirment : le gagnant redevient actuel, l'autre reste contesté", async () => {
  const { db, deps, status } = setup();
  expect(await corroborate(db, ["s"], deps)).toBe(1);
  expect(status()).toEqual({ o: "contested", n: "current", s: "current" });
  expect(await listConflicts(db)).toHaveLength(1);
});

test("même domaine, source qui cite l'autre ou source C : rien ne tranche", async () => {
  for (const opts of [{ domainS: "b.dev" }, { textS: "vu sur https://b.dev/n" }, { trustS: "C" }]) {
    const { db, deps, status } = setup(opts);
    expect(await corroborate(db, ["s"], deps)).toBe(0);
    expect(status().n).toBe("contested");
  }
});

test("une source officielle plus récente rend l'autre côté obsolète", async () => {
  const { db, deps, status, sqlite } = setup({ trustS: "A" });
  await corroborate(db, ["s"], deps);
  expect(status()).toEqual({ o: "obsolete", n: "current", s: "current" });
  expect(sqlite.prepare("SELECT superseded_by AS by FROM claim WHERE id = 'o'").get()).toEqual({ by: "s" });
});

test("arbitrage : garder, adopter ou les deux, puis annuler", async () => {
  for (const [choice, after] of [["keep_old", { o: "current", n: "rejected" }], ["adopt_new", { o: "rejected", n: "current" }], ["both", { o: "current", n: "current" }]] as const) {
    const { db, deps, status } = setup();
    const [conflict] = await listConflicts(db);
    expect(conflict).toMatchObject({ old: { id: "o", domain: "a.dev" }, fresh: { id: "n", title: "Titre n" } });
    const undo = await arbitrate(db, "o", "n", choice, deps);
    expect(status()).toMatchObject(after);
    expect(await listConflicts(db)).toHaveLength(0);
    await undo();
    expect(status()).toMatchObject({ o: "contested", n: "contested" });
    expect(await listConflicts(db)).toHaveLength(1);
  }
});

test("écarter une version écarte aussi ce qui la redit, et l'annulation le rend", async () => {
  const { db, deps, status } = setup();
  await corroborate(db, ["s"], deps);
  const undo = await arbitrate(db, "o", "n", "keep_old", deps);
  expect(status()).toEqual({ o: "current", n: "rejected", s: "rejected" });
  await undo();
  expect(status()).toEqual({ o: "contested", n: "current", s: "current" });
});

test("entre personnes du catalogue, c'est la personne qui compte, pas le domaine", async () => {
  for (const [a, b, resolved] of [["ada", "bob", 1], ["ada", "ada", 0]] as const) {
    const { db, deps, sqlite } = setup({ domainS: a === b ? "c.dev" : "b.dev" });
    sqlite.prepare("UPDATE source SET url = ? WHERE id = 's-n'").run(`bbl:person/${a}`);
    sqlite.prepare("UPDATE source SET url = ? WHERE id = 's-s'").run(`bbl:person/${b}`);
    expect(await corroborate(db, ["s"], deps)).toBe(resolved);
  }
});

test("un post X avec un lien raccourci ne compte pas comme indépendant d'un autre post", async () => {
  const { db, deps, sqlite } = setup({ domainS: "x.com", textS: "vu ici https://t.co/abc" });
  sqlite.exec("UPDATE source SET domain = 'x.com', url = 'bbl:person/' || id WHERE id IN ('s-n','s-s')");
  expect(await corroborate(db, ["s"], deps)).toBe(0);
});

test("avec une preuve officielle : l'ancienne démentie est obsolète, une nouvelle démentie seulement écartée, annulable", async () => {
  const proof = { url: "https://claude.com/pricing", quote: "included in the Pro plan" };
  for (const [choice, after, kept] of [["adopt_new", { o: "obsolete", n: "current" }, "n"], ["keep_old", { o: "current", n: "rejected" }, null]] as const) {
    const { db, deps, status, sqlite } = setup();
    const undo = await arbitrate(db, "o", "n", choice, deps, proof);
    expect(status()).toMatchObject(after);
    expect(sqlite.prepare("SELECT superseded_by AS by FROM claim WHERE id = 'o'").get()).toEqual({ by: kept });
    expect(sqlite.prepare("SELECT evidence FROM claim_relation WHERE type = 'contradicts'").get()).toMatchObject({ evidence: expect.stringContaining(proof.url) });
    expect(sqlite.prepare("SELECT DISTINCT cause FROM claim_event WHERE claim_id = ?").all(choice === "adopt_new" ? "o" : "n")).toEqual([{ cause: "verification" }]);
    await undo();
    expect(status()).toMatchObject({ o: "contested", n: "contested" });
    expect(sqlite.prepare("SELECT evidence, superseded_by FROM claim_relation, claim WHERE type = 'contradicts' AND claim.id = 'o'").get())
      .toEqual({ evidence: null, superseded_by: null });
  }
});

test("« les deux » avec preuve sur une paire déjà liée : la preuve est gardée, puis retirée à l'annulation", async () => {
  const { db, deps, sqlite } = setup();
  sqlite.exec(`INSERT INTO claim_relation (from_id, to_id, type, evidence) VALUES ('n','o','refines','${SAME_MARK}déjà')`);
  const evidence = () => sqlite.prepare("SELECT evidence FROM claim_relation WHERE type = 'refines' AND from_id = 'n' AND to_id = 'o'").get();
  const undo = await arbitrate(db, "o", "n", "both", deps, { url: "https://claude.com/p", quote: "les deux" });
  expect(evidence()).toMatchObject({ evidence: expect.stringMatching(/^\[même\] déjà Vérifié.*claude\.com/) });
  await undo();
  expect(evidence()).toEqual({ evidence: `${SAME_MARK}déjà` });
});
