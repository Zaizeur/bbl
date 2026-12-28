import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, test } from "vitest";
import { PRESETS } from "@bbl/contracts";
import { FakeProvider } from "@bbl/demo";
import { arbitrate, decide, effectiveTrust, initialStatus, JUDGE_PROMPT_VERSION, judgeInput, nearbyClaims, relateItemClaims, undoStatusEvent, type Judgement } from "./index";

const migration = readFileSync(new URL("../../../contracts/migrations/001_init.sql", import.meta.url), "utf8");
const route = PRESETS.balanced.relation_judge;

describe("règles de confiance (code)", () => {
  test("A seulement sur les produits de l'éditeur", () => {
    expect(effectiveTrust("A", "Claude", "Claude Code")).toBe("A");
    expect(effectiveTrust("A", "Claude", "claude")).toBe("A");
    expect(effectiveTrust("A", "GPT", "Claude")).toBe("B");
    expect(effectiveTrust("A", null, "Claude")).toBe("B");
    expect(effectiveTrust("C", "Claude", "Claude")).toBe("C");
    expect(effectiveTrust("C", null, "Claude", true)).toBe("B");
    expect(effectiveTrust("A", "Claude", "Claude", true)).toBe("A");
  });
  test("tableau de la spec : seul A rend obsolète, B et C contestent", () => {
    expect(decide("replaces", "A", "B")).toEqual({ oldStatus: "obsolete", supersede: true, stored: "replaces" });
    expect(decide("contradicts", "A", "A")).toMatchObject({ oldStatus: "obsolete" });
    expect(decide("contradicts", "C", "A")).toEqual({ newStatus: "contested", supersede: false, stored: "contradicts" });
    expect(decide("replaces", "B", "C")).toEqual({ newStatus: "contested", oldStatus: "contested", supersede: false, stored: "replaces" });
    expect(decide("refines", "C", "A")).toEqual({ supersede: false, stored: "refines" });
    expect(decide("same", "A", "C")).toEqual({ supersede: false, stored: "refines" });
    expect(decide("unrelated", "A", "C").stored).toBeNull();
  });
  test("une pratique de source C est à tester", () => {
    expect(initialStatus("practice", "C")).toBe("to_test");
    expect(initialStatus("practice", "B")).toBe("current");
    expect(initialStatus("fact", "C")).toBe("current");
  });
});

test("paires proches : autre contenu, mots en commun, quel que soit le nom du produit", () => {
  const fresh = { id: "n", itemId: "i2", text: "La fenêtre de contexte de Claude Sonnet passe à un million de tokens", product: "Claude" };
  const known = [
    { id: "o1", itemId: "i1", text: "La fenêtre de contexte de Claude Sonnet est de 200 000 tokens", product: "Claude" },
    { id: "o2", itemId: "i1", text: "La fenêtre de contexte de GPT est de 400 000 tokens", product: "GPT" },
    { id: "o3", itemId: "i2", text: "La fenêtre de contexte de Claude Sonnet est grande", product: "Claude" },
    { id: "o4", itemId: "i1", text: "Les sous-agents ont leurs propres outils", product: "Claude" },
  ];
  expect(nearbyClaims(fresh, known).map((c) => c.id)).toEqual(["o1", "o2"]);
  // Audit B3 : un même produit nommé à deux niveaux de précision est comparé.
  const precise = { ...fresh, product: "Claude Sonnet 5.6" };
  expect(nearbyClaims(precise, [known[0]!]).map((c) => c.id)).toEqual(["o1"]);
});

describe("Juge de relations et journal des statuts", () => {
  const DATE_OLD = "2026-01-10T00:00:00Z";
  const DATE_NEW = "2026-12-10T00:00:00Z";
  const OLD = "La fenêtre de contexte de Claude Sonnet est de 200 000 tokens";
  const NEW = "La fenêtre de contexte de Claude Sonnet passe à un million de tokens";

  function setup(oldTrust: string, newTrust: string, judgement: Judgement | null, rateLimitAfter?: number,
    opts: { newPublished?: string; oldTrusted?: number } = {}) {
    const newDate = opts.newPublished ?? DATE_NEW;
    const [earlier, later] = newDate < DATE_OLD
      ? [{ id: "c-new", text: NEW, date: newDate }, { id: "c-old", text: OLD, date: DATE_OLD }]
      : [{ id: "c-old", text: OLD, date: DATE_OLD }, { id: "c-new", text: NEW, date: newDate }];
    const sqlite = new DatabaseSync(":memory:");
    sqlite.exec(migration);
    sqlite.exec(`INSERT INTO source (id, kind, product, trust_level, user_trusted) VALUES ('s-old','manual','Claude','${oldTrust}',${opts.oldTrusted ?? 0}), ('s-new','manual','Claude','${newTrust}',0);
      INSERT INTO knowledge_item (id, source_id, title, published_at, imported_at, text, status) VALUES
        ('i-old','s-old','a','${DATE_OLD}','${DATE_OLD}','${OLD}','classified'), ('i-new','s-new','b','${newDate}','${DATE_NEW}','${NEW}','classified');
      INSERT INTO claim (id, item_id, text, quote, sort, product) VALUES ('c-old','i-old','${OLD}','${OLD}','fact','Claude'), ('c-new','i-new','${NEW}','${NEW}','fact','Claude');`);
    const provider = new FakeProvider(judgement ? [{ agent: "relation_judge", promptVersion: JUDGE_PROMPT_VERSION,
      input: judgeInput(earlier, later), output: judgement }] : [], { rateLimitAfter });
    const events: unknown[] = [];
    let n = 0;
    const deps = { provider, route, newId: () => `e${++n}`, now: () => "2026-12-21T18:00:00Z", emit: (_: string, d: unknown) => events.push(d) };
    const sql = { run: (q: string, p: (string | number | null)[]) => sqlite.prepare(q).run(...p), all: (q: string, p: (string | number | null)[]) => sqlite.prepare(q).all(...p) as Record<string, unknown>[] };
    const claim = (id: string) => sqlite.prepare("SELECT status, superseded_by FROM claim WHERE id = ?").get(id);
    return { sqlite, sql, deps, events, claim };
  }
  const replaces: Judgement = { relation: "replaces", evidence: "Nouvelle limite annoncée." };

  test("l'éditeur (A) rend l'ancienne obsolète, avec lien, journal et événement", async () => {
    const { sql, deps, events, claim, sqlite } = setup("B", "A", replaces);
    expect(await relateItemClaims(sql, "i-new", deps)).toMatchObject({ pairs: 1, judged: 1, changes: 1 });
    expect(claim("c-old")).toEqual({ status: "obsolete", superseded_by: "c-new" });
    expect(claim("c-new")).toMatchObject({ status: "current" });
    expect(sqlite.prepare("SELECT type, evidence FROM claim_relation").get()).toEqual({ type: "replaces", evidence: "Nouvelle limite annoncée." });
    expect(events).toEqual([{ claimId: "c-old", from: "current", to: "obsolete", cause: "source" }]);
  });

  test("une source C contre l'éditeur : seule la nouvelle est contestée", async () => {
    const { sql, deps, claim } = setup("A", "C", { relation: "contradicts", evidence: "Chiffres incompatibles." });
    await relateItemClaims(sql, "i-new", deps);
    expect(claim("c-old")).toMatchObject({ status: "current" });
    expect(claim("c-new")).toMatchObject({ status: "contested" });
  });

  test("B contre C : les deux sont contestées ; « précise » ne change aucun statut", async () => {
    const a = setup("C", "B", replaces);
    await relateItemClaims(a.sql, "i-new", a.deps);
    expect([a.claim("c-old"), a.claim("c-new")]).toMatchObject([{ status: "contested" }, { status: "contested" }]);
    const b = setup("C", "B", { relation: "refines", evidence: "Autre version." });
    expect(await relateItemClaims(b.sql, "i-new", b.deps)).toMatchObject({ changes: 0 });
    expect(b.sqlite.prepare("SELECT type FROM claim_relation").get()).toEqual({ type: "refines" });
  });

  test("annuler restaure l'état précédent et retire le lien, une seule fois", async () => {
    const { sql, deps, claim, sqlite } = setup("B", "A", replaces);
    await relateItemClaims(sql, "i-new", deps);
    const ev = sqlite.prepare("SELECT id FROM claim_event WHERE claim_id = 'c-old'").get() as { id: string };
    expect(await undoStatusEvent(sql, ev.id, deps)).toBe(true);
    expect(claim("c-old")).toEqual({ status: "current", superseded_by: null });
    expect(await undoStatusEvent(sql, ev.id, deps)).toBe(false);
    expect(sqlite.prepare("SELECT cause, undoable FROM claim_event ORDER BY rowid DESC LIMIT 1").get()).toEqual({ cause: "arbitration", undoable: 0 });
  });

  test("la limite d'abonnement arrête le juge sans rien changer", async () => {
    const { sql, deps, claim } = setup("B", "A", replaces, 0);
    expect(await relateItemClaims(sql, "i-new", deps)).toMatchObject({ judged: 0, changes: 0, rateLimited: { resumeAt: "2026-01-01T05:00:00Z" } });
    expect(claim("c-old")).toMatchObject({ status: "current" });
  });

  test("audit B10 : un article officiel sans date de publication ne rend pas obsolète une information datée", async () => {
    const { sql, deps, claim, sqlite } = setup("B", "A", replaces);
    sqlite.exec("UPDATE knowledge_item SET published_at = NULL WHERE id = 'i-new'"); // page sans date lisible, importée après coup
    await relateItemClaims(sql, "i-new", deps);
    expect(claim("c-old")).toMatchObject({ superseded_by: null });
    expect(claim("c-old")).not.toMatchObject({ status: "obsolete" });
  });

  test("audit B2 : un vieil article officiel importé tard ne rend pas obsolète l'information plus récente", async () => {
    const { sql, deps, claim } = setup("B", "A", replaces, undefined, { newPublished: "2025-06-01T00:00:00Z" });
    await relateItemClaims(sql, "i-new", deps);
    // Le vieil article officiel devient l'« ancienne » : rien n'est obsolète, la plus récente (B) est seulement contestée.
    expect(claim("c-old")).toEqual({ status: "contested", superseded_by: null });
    expect(claim("c-new")).toMatchObject({ status: "current" });
  });

  test.each(["A", "B"])("page officielle relue : ce qu'elle ne dit plus n'est pas daté de sa dernière version, donc ne rend rien obsolète (face à %s)", async (trust) => {
    const { sql, deps, claim, sqlite } = setup("A", trust, replaces, undefined, { newPublished: "2025-06-01T00:00:00Z" });
    // « i-old », datée après « i-new », a été relue depuis : sa phrase n'y est plus.
    sqlite.exec("UPDATE knowledge_item SET text = 'La page parle maintenant d''autre chose.' WHERE id = 'i-old'");
    await relateItemClaims(sql, "i-new", deps);
    expect(claim("c-new")).toEqual({ status: trust === "A" ? "current" : "contested", superseded_by: null });
    expect(claim("c-old")).toMatchObject({ status: trust === "A" ? "contested" : "current" });
  });

  test("une source marquée fiable compte comme B : contre une C, les deux sont contestées", async () => {
    const { sql, deps, claim } = setup("C", "C", { relation: "contradicts", evidence: "x" }, undefined, { oldTrusted: 1 });
    await relateItemClaims(sql, "i-new", deps);
    expect([claim("c-old"), claim("c-new")]).toMatchObject([{ status: "contested" }, { status: "contested" }]);
  });

  test("une panne du Juge est relancée une fois puis rendue avec sa cause", async () => {
    const { sql, deps } = setup("B", "A", null);
    const r = await relateItemClaims(sql, "i-new", deps);
    expect(r).toMatchObject({ judged: 0, changes: 0, failed: [{ newId: "c-new", oldId: "c-old", error: "cli_error" }] });
    expect(deps.provider.calls).toHaveLength(2);
  });

  test.each(["keep_old", "both"] as const)("l'analyse reprise après une coupure ne défait pas l'arbitrage « %s » et ne repaie pas la paire jugée", async (choice) => {
    const { sql, deps, claim } = setup("C", "B", { relation: "contradicts", evidence: "Chiffres incompatibles." });
    await relateItemClaims(sql, "i-new", deps);
    await arbitrate(sql, "c-old", "c-new", choice, deps);
    await relateItemClaims(sql, "i-new", deps);
    expect(claim("c-old")).toMatchObject({ status: "current" });
    expect(claim("c-new")).toMatchObject({ status: choice === "both" ? "current" : "rejected" });
    expect(deps.provider.calls).toHaveLength(1);
  });

  test("un contenu supprimé pendant l'appel du Juge est ignoré, sans faire échouer l'analyse", async () => {
    const { sqlite, sql, deps, claim } = setup("B", "A", replaces);
    const call = deps.provider.call.bind(deps.provider);
    const provider = { ...deps.provider, call: (async (r: never) => {
      sqlite.exec("DELETE FROM claim WHERE id = 'c-old'");
      return call(r);
    }) as typeof call } as unknown as typeof deps.provider;
    expect(await relateItemClaims(sql, "i-new", { ...deps, provider })).toMatchObject({ judged: 1, changes: 0, failed: [] });
    expect(claim("c-new")).toMatchObject({ status: "current" });
  });

  test("coupure entre la relation et les statuts : la reprise les applique, sans nouvel appel", async () => {
    const { sql, sqlite, deps, claim } = setup("B", "A", null);
    sqlite.exec("INSERT INTO claim_relation (from_id, to_id, type, evidence) VALUES ('c-new','c-old','replaces','Nouvelle limite.')");
    expect(await relateItemClaims(sql, "i-new", deps)).toMatchObject({ judged: 1, changes: 1 });
    expect(claim("c-old")).toEqual({ status: "obsolete", superseded_by: "c-new" });
    expect(deps.provider.calls).toHaveLength(0);
  });
});

describe("page relue : ce qu'elle ne dit plus face à ce qu'elle dit", () => {
  const BEFORE = "La fenêtre de contexte de Claude Sonnet est de 200 000 tokens";
  const AFTER = "La fenêtre de contexte de Claude Sonnet passe à un million de tokens";

  async function revise(trust: "A" | "C", relation: Judgement["relation"]) {
    const sqlite = new DatabaseSync(":memory:");
    sqlite.exec(migration);
    // Sans date de publication : l'ordre des deux versions d'une même page est tout de même connu.
    sqlite.exec(`INSERT INTO source (id, kind, product, trust_level) VALUES ('s','manual','Claude','${trust}');
      INSERT INTO knowledge_item (id, source_id, title, imported_at, text, status) VALUES ('i','s','a','2026-01-01T00:00:00Z','${AFTER}.','classified');
      INSERT INTO claim (id, item_id, text, quote, sort, product) VALUES ('c-old','i','${BEFORE}','${BEFORE}','fact','Claude'), ('c-new','i','${AFTER}','${AFTER}','fact','Claude');
      INSERT INTO skill (id, slug, title, typology, level) VALUES ('k','k','K','agents','beginner');
      INSERT INTO skill_claim (skill_id, claim_id, weight) VALUES ('k','c-old',1), ('k','c-new',1);`);
    const provider = new FakeProvider([{ agent: "relation_judge", promptVersion: JUDGE_PROMPT_VERSION,
      input: judgeInput({ id: "c-old", text: BEFORE, date: "2026-01-01T00:00:00Z" }, { id: "c-new", text: AFTER, date: "2026-01-01T00:00:00Z" }),
      output: { relation, evidence: "Raison." } }]);
    let n = 0;
    const sql = { run: (q: string, p: (string | number | null)[]) => sqlite.prepare(q).run(...p), all: (q: string, p: (string | number | null)[]) => sqlite.prepare(q).all(...p) as Record<string, unknown>[] };
    const result = await relateItemClaims(sql, "i", { provider, route, newId: () => `e${++n}`, now: () => "2026-12-21T18:00:00Z", emit: () => {} });
    const claims = sqlite.prepare("SELECT id, status, quote, superseded_by AS by FROM claim ORDER BY rowid").all();
    return { result, claims, sqlite };
  }

  test("éditeur du produit : l'ancienne devient obsolète", async () => {
    expect((await revise("A", "replaces")).claims).toMatchObject([{ id: "c-old", status: "obsolete", by: "c-new" }, { id: "c-new", status: "current" }]);
  });

  test("autre source : l'ancienne est seulement contestée", async () => {
    expect((await revise("C", "contradicts")).claims).toMatchObject([{ id: "c-old", status: "contested", by: null }, { id: "c-new", status: "current" }]);
  });

  test("redite et contradiction à la fois : ce que la page dit encore n'est pas mis en cause", async () => {
    const sqlite = new DatabaseSync(":memory:");
    sqlite.exec(migration);
    const OTHER = "La fenêtre de contexte de Claude Sonnet reste un million de tokens pour les entreprises";
    sqlite.exec(`INSERT INTO source (id, kind, product, trust_level) VALUES ('s','manual','Claude','A');
      INSERT INTO knowledge_item (id, source_id, title, imported_at, text, status) VALUES ('i','s','a','2026-01-01','${AFTER}. ${OTHER}.','classified');
      INSERT INTO claim (id, item_id, text, quote, sort, product) VALUES ('c-old','i','${BEFORE}','${BEFORE}','fact','Claude'),
        ('c-new','i','${AFTER}','${AFTER}','fact','Claude'), ('c-other','i','${OTHER}','${OTHER}','fact','Claude');`);
    const old = { id: "c-old", text: BEFORE, date: "2026-01-01" };
    const answer = (id: string, text: string, relation: Judgement["relation"]) => ({ agent: "relation_judge" as const, promptVersion: JUDGE_PROMPT_VERSION,
      input: judgeInput(old, { id, text, date: "2026-01-01" }), output: { relation, evidence: "Raison." } });
    const provider = new FakeProvider([answer("c-new", AFTER, "same"), answer("c-other", OTHER, "replaces")]);
    const sql = { run: (q: string, p: (string | number | null)[]) => sqlite.prepare(q).run(...p), all: (q: string, p: (string | number | null)[]) => sqlite.prepare(q).all(...p) as Record<string, unknown>[] };
    await relateItemClaims(sql, "i", { provider, route, newId: () => "e", now: () => "2026-12-21", emit: () => {} });
    expect(sqlite.prepare("SELECT id, status FROM claim ORDER BY rowid").all()).toEqual([{ id: "c-old", status: "current" }, { id: "c-other", status: "current" }]);
  });

  test("redite : l'ancienne reste avec la citation actuelle, sans doublon", async () => {
    const { claims, sqlite } = await revise("A", "same");
    expect(claims).toMatchObject([{ id: "c-old", status: "current", quote: AFTER }]);
    expect(claims).toHaveLength(1);
    expect(sqlite.prepare("SELECT claim_id FROM skill_claim").all()).toEqual([{ claim_id: "c-old" }]);
  });
});
