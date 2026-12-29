import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { PRESETS } from "@bbl/contracts";
import { FakeProvider, TYPOLOGIES } from "@bbl/demo";
import fixture from "./extractor/fixtures/subagents.json";
import { attachItemSkill, buildExtractorInput, classifyItem, EXTRACTOR_PROMPT_VERSION, type ClassifyDeps } from "./index";

const migration = ["001_init", "002_relevance_reason", "005_skill_link_refused", "006_item_part"]
  .map((f) => readFileSync(new URL(`../../contracts/migrations/${f}.sql`, import.meta.url), "utf8")).join("\n");
const typologies = Object.keys(TYPOLOGIES) as [string, ...string[]];

const fixtureItem = { id: "i1", sourceId: "s", canonicalUrl: fixture.item.url, title: fixture.item.title, author: fixture.item.author,
  publishedAt: null, importedAt: "2026-12-21T17:00:00.000Z", text: fixture.item.text, summary: null, typology: null, simhash: null, score: null, relevanceReason: null, status: "pending" as const };
const replayInput = (sqlite: DatabaseSync) => {
  const skills = sqlite.prepare("SELECT slug, title FROM skill").all() as { slug: string; title: string }[];
  return buildExtractorInput({ ...fixtureItem, status: "pending" }, { profile: { typologies: [], level: "beginner", tools: [], goal: null }, skills, typologies });
};

function setup(opts: { rateLimitAfter?: number; output?: unknown } = {}) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migration);
  sqlite.prepare("INSERT INTO source (id, kind, product, trust_level) VALUES ('s','manual','Claude','A')").run();
  sqlite.prepare("INSERT INTO knowledge_item (id, source_id, canonical_url, title, author, imported_at, text, status) VALUES (?,?,?,?,?,?,?,'pending')")
    .run("i1", "s", fixture.item.url, fixture.item.title, fixture.item.author, "2026-12-21T17:00:00.000Z", fixture.item.text);
  const item = fixtureItem;
  const ctx = { profile: { typologies: [], level: "beginner", tools: [], goal: null }, skills: [], typologies };
  const provider = new FakeProvider([{ agent: "extractor", promptVersion: EXTRACTOR_PROMPT_VERSION, input: buildExtractorInput(item, ctx),
    output: opts.output ?? fixture.output }], { rateLimitAfter: opts.rateLimitAfter });
  let n = 0;
  const events: string[] = [];
  const deps: ClassifyDeps = {
    db: { run: (q, p) => sqlite.prepare(q).run(...p), all: (q, p) => sqlite.prepare(q).all(...p) as Record<string, unknown>[] },
    provider, routes: { extractor: PRESETS.balanced.extractor, relation_judge: PRESETS.balanced.relation_judge }, typologies,
    newId: () => `id${++n}`, now: () => "2026-12-23T10:00:00Z", emit: (name) => events.push(name),
  };
  const status = () => (sqlite.prepare("SELECT status FROM knowledge_item WHERE id = 'i1'").get() as { status: string }).status;
  return { sqlite, deps, events, status, provider };
}

test("un contenu en attente est extrait, enregistré et classé ; rejouer ne relance pas l'Extracteur", async () => {
  const { deps, events, status, sqlite, provider } = setup();
  expect(await classifyItem("i1", deps)).toEqual({ status: "done" });
  expect(status()).toBe("classified");
  expect(sqlite.prepare("SELECT count(*) AS n FROM claim").get()).toEqual({ n: 4 });
  expect(events).toContain("skill.proposed");
  expect(await classifyItem("i1", deps)).toEqual({ status: "done" });
  expect(provider.calls.filter((c) => c.agent === "extractor")).toHaveLength(1);
});

test("la limite d'abonnement rend rate_limited avec l'heure de reprise, sans rien écrire", async () => {
  const { deps, status } = setup({ rateLimitAfter: 0 });
  expect(await classifyItem("i1", deps)).toEqual({ status: "rate_limited", resumeAt: "2026-01-01T05:00:00Z" });
  expect(status()).toBe("pending");
});

test("aucune citation valide : contenu marqué en erreur, tâche terminée ; contenu inconnu : échec", async () => {
  const claims = fixture.output.claims.map((c) => ({ ...c, quote: "citation absente de la source, inventée" }));
  const { deps, status } = setup({ output: { ...fixture.output, claims } });
  expect(await classifyItem("i1", deps)).toEqual({ status: "done" });
  expect(status()).toBe("error");
  expect(await classifyItem("nope", deps)).toMatchObject({ status: "failed" });
});

test("Extracteur désactivé dans les réglages : échec explicite", async () => {
  const { deps } = setup();
  const r = await classifyItem("i1", { ...deps, routes: { ...deps.routes, extractor: { ...deps.routes.extractor, enabled: false } } });
  expect(r).toEqual({ status: "failed", message: "L'Extracteur est désactivé dans les réglages." });
});

test("rattrapage : la compétence proposée reçoit les affirmations déjà là, sans en ajouter", async () => {
  const { sqlite, deps, events, provider } = setup();
  sqlite.exec(`UPDATE knowledge_item SET status = 'classified', summary = 'Ancien résumé.' WHERE id = 'i1';
    INSERT INTO claim (id, item_id, text, quote, sort) VALUES ('vieux','i1','a','a','fact');`);
  expect(await attachItemSkill("i1", deps)).toEqual({ status: "done" });
  expect(sqlite.prepare("SELECT claim_id FROM skill_claim").all()).toEqual([{ claim_id: "vieux" }]);
  expect(sqlite.prepare("SELECT count(*) AS n FROM claim").get()).toEqual({ n: 1 });
  expect(sqlite.prepare("SELECT summary FROM knowledge_item").get()).toEqual({ summary: "Ancien résumé." });
  expect(events).toContain("skill.proposed");
  // Déjà rattaché : plus aucun appel.
  expect(await attachItemSkill("i1", deps)).toEqual({ status: "done" });
  expect(provider.calls).toHaveLength(1);
});

test("rattrapage : la compétence retrouvée est aussi reliée à l'arbre", async () => {
  const links = [{ slug: "contexte", relation: "neighbor" }];
  const { sqlite, deps, provider } = setup({ output: { ...fixture.output, links } });
  sqlite.exec(`INSERT INTO skill (id, slug, title, typology, level) VALUES ('sk','contexte','Contexte','prompting','beginner');
    UPDATE knowledge_item SET status = 'classified' WHERE id = 'i1';
    INSERT INTO claim (id, item_id, text, quote, sort) VALUES ('vieux','i1','a','a','fact');`);
  // La liste des compétences n'est plus vide : réponse enregistrée pour cette entrée-là.
  const replay = new FakeProvider([{ agent: "extractor", promptVersion: EXTRACTOR_PROMPT_VERSION, input: replayInput(sqlite), output: { ...fixture.output, links } }]);
  expect(await attachItemSkill("i1", { ...deps, provider: replay })).toEqual({ status: "done" });
  expect(provider.calls).toHaveLength(0);
  expect(sqlite.prepare("SELECT to_id, type FROM skill_edge").all()).toEqual([{ to_id: "sk", type: "neighbor" }]);
});

test("rattrapage : la limite d'abonnement ne change rien", async () => {
  const { sqlite, deps } = setup({ rateLimitAfter: 0 });
  sqlite.exec(`UPDATE knowledge_item SET status = 'classified' WHERE id = 'i1';
    INSERT INTO claim (id, item_id, text, quote, sort) VALUES ('vieux','i1','a','a','fact');`);
  expect(await attachItemSkill("i1", deps)).toMatchObject({ status: "rate_limited" });
  expect(sqlite.prepare("SELECT count(*) AS n FROM skill").get()).toEqual({ n: 0 });
});

/** Coupe l'app au nième rattachement : la base garde ce qui était déjà écrit. */
const cutAtLink = (deps: ClassifyDeps, nth: number): ClassifyDeps => {
  let links = 0;
  return { ...deps, db: { ...deps.db, run: (q, p) => {
    if (q.includes("INTO skill_claim") && ++links === nth) throw new Error("coupure");
    return deps.db.run(q, p);
  } } };
};
const unlinked = "SELECT count(*) AS n FROM claim WHERE id NOT IN (SELECT claim_id FROM skill_claim)";

test.each([1, 3])("analyse coupée au rattachement n° %i : la reprise rattache tout, sans doublon", async (nth) => {
  const { sqlite, deps, status } = setup();
  await expect(classifyItem("i1", cutAtLink(deps, nth))).rejects.toThrow("coupure");
  expect(status()).toBe("pending");
  // La compétence créée avant la coupure change l'entrée de l'Extracteur : on rend la même réponse.
  const again = { ...deps, provider: new FakeProvider([{ agent: "extractor", promptVersion: EXTRACTOR_PROMPT_VERSION, input: replayInput(sqlite), output: fixture.output }]) };
  expect(await classifyItem("i1", again)).toEqual({ status: "done" });
  expect(sqlite.prepare("SELECT count(*) AS n FROM claim").get()).toEqual({ n: 4 });
  expect(sqlite.prepare(unlinked).get()).toEqual({ n: 0 });
});

test("rattrapage coupé en plein rattachement : la reprise finit, sans nouvel appel", async () => {
  const { sqlite, deps, provider } = setup();
  sqlite.exec(`UPDATE knowledge_item SET status = 'classified' WHERE id = 'i1';
    INSERT INTO claim (id, item_id, text, quote, sort, status) VALUES ('v1','i1','a','a','fact','current'), ('v2','i1','b','b','fact','current'), ('v3','i1','c','c','fact','rejected');`);
  await expect(attachItemSkill("i1", cutAtLink(deps, 2))).rejects.toThrow("coupure");
  expect(await attachItemSkill("i1", deps)).toEqual({ status: "done" });
  expect(sqlite.prepare("SELECT claim_id FROM skill_claim ORDER BY claim_id").all()).toEqual([{ claim_id: "v1" }, { claim_id: "v2" }]);
  expect(provider.calls).toHaveLength(1);
});

test("un fil collé ne rattache pas les anciennes affirmations que l'utilisateur a retirées de l'arbre", async () => {
  const { sqlite, deps } = setup();
  sqlite.exec("INSERT INTO claim (id, item_id, text, quote, sort) VALUES ('vieux','i1','a','ancienne citation du post','fact')");
  await classifyItem("i1", deps, { text: "ancienne citation du post", claimIds: ["vieux"], settledIds: ["vieux"] });
  expect(sqlite.prepare("SELECT id FROM claim WHERE id NOT IN (SELECT claim_id FROM skill_claim)").all()).toEqual([{ id: "vieux" }]);
});

test("une citation déjà connue, rendue entre guillemets ou suivie de points de suspension, n'est pas ajoutée deux fois", async () => {
  const [first, second, third] = fixture.output.claims;
  const claims = [{ ...first!, quote: `« ${first!.quote} »` }, { ...second!, quote: `${second!.quote}…` }, third!];
  const { sqlite, deps } = setup({ output: { ...fixture.output, claims } });
  const add = sqlite.prepare("INSERT INTO claim (id, item_id, text, quote, sort, status) VALUES (?,'i1','a',?,'fact','rejected')");
  add.run("v1", first!.quote);
  add.run("v2", second!.quote);
  add.run("v3", `${third!.quote}...`);
  await classifyItem("i1", deps, { claimIds: ["v1", "v2", "v3"] });
  expect(sqlite.prepare("SELECT id FROM claim ORDER BY id").all()).toEqual([{ id: "v1" }, { id: "v2" }, { id: "v3" }]);
});
