import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { rankWatch, watchSignals, type WatchSignals } from "./rank";

const signals = (over: Partial<WatchSignals> = {}): WatchSignals =>
  ({ skills: [], tools: [], goal: null, trustedKeys: new Set(), removedPeople: new Set(), ...over });
const item = (title: string, url: string, source = url, day = 20) => ({ title, url, source, publishedAt: `2026-12-${day}T00:00:00.000Z` });

test("compétence, outil et source passent avant la date, avec la raison", () => {
  const out = rankWatch([
    item("Divers", "https://exemple.fr/divers", "a", 27),
    item("Agents in Cursor", "https://exemple.fr/cursor"),
    item("Notes on context engineering", "https://exemple.fr/contexte"),
    item("Une annonce", "https://openai.com/index/annonce"),
    item("Une autre", "https://fiable.fr/billet"),
  ], signals({
    skills: [{ title: "Ingénierie de contexte", terms: ["Ingénierie de contexte", "context-engineering"] }],
    tools: ["Cursor"], trustedKeys: new Set(["fiable.fr"]),
  }));
  expect(out.map((i) => i.reasons)).toEqual([
    ["Ta compétence : Ingénierie de contexte"], ["Ton outil : Cursor"], ["Source officielle : OpenAI"], ["Source de confiance"], [],
  ]);
});

test("un terme de plusieurs mots doit se suivre ; une personne retirée ne compte plus", () => {
  const [a] = rankWatch([item("Claude writes the code", "https://exemple.fr/a")], signals({ tools: ["Claude Code"] }));
  expect(a!.reasons).toEqual([]);
  const post = item("Billet", "https://simonwillison.net/2026/billet");
  expect(rankWatch([post], signals())[0]!.reasons).toEqual(["Catalogue : Simon Willison"]);
  expect(rankWatch([post], signals({ removedPeople: new Set(["simon-willison"]) }))[0]!.reasons).toEqual([]);
});

test("une même annonce est regroupée sous la source officielle ; les versions voisines restent séparées", () => {
  const out = rankWatch([
    item("Claude Opus 5.5", "https://simonwillison.net/2026/opus", "Simon", 21),
    item("Introducing Claude Opus 5.5", "https://anthropic.com/news/opus", "Anthropic"),
    item("Claude Opus 5", "https://exemple.fr/opus-5", "Autre"),
    item("Claude Opus 5.5", "https://exemple.fr/vieux", "Vieux", 10),
  ], signals());
  expect(out.map((i) => [i.url, i.also.map((o) => o.source)])).toEqual([
    ["https://anthropic.com/news/opus", ["Simon"]],
    ["https://exemple.fr/opus-5", []],
    ["https://exemple.fr/vieux", []],
  ]);
});

test("une reprise plus récente d'une source de confiance ne passe pas devant l'annonce officielle", () => {
  const [head] = rankWatch([
    item("Claude Opus 5.5", "https://fiable.fr/opus", "Fiable", 22),
    item("Introducing Claude Opus 5.5", "https://anthropic.com/news/opus", "Anthropic", 21),
  ], signals({ trustedKeys: new Set(["fiable.fr"]) }));
  expect([head!.url, head!.reasons, head!.also.map((o) => o.source)]).toEqual(["https://anthropic.com/news/opus", ["Source officielle : Anthropic"], ["Fiable"]]);
});

test("les repères viennent de la base : compétences et leurs produits, profil", async () => {
  const sqlite = new DatabaseSync(":memory:");
  for (const f of ["001_init", "002_relevance_reason"]) sqlite.exec(readFileSync(new URL(`../../contracts/migrations/${f}.sql`, import.meta.url), "utf8"));
  sqlite.exec(`INSERT INTO user_profile (id, tools, goal) VALUES (1, '["Cursor"]', 'Automatiser mes revues');
    INSERT INTO skill (id, slug, title, typology, level) VALUES ('k', 'context-engineering', 'Contexte', 'agents', 'beginner');
    INSERT INTO source (id, kind, trust_level) VALUES ('s', 'manual', 'C');
    INSERT INTO knowledge_item (id, source_id, title, imported_at, text) VALUES ('i', 's', 't', 'x', 'x');
    INSERT INTO claim (id, item_id, text, quote, sort, product) VALUES ('c', 'i', 't', 'q', 'fact', 'Claude Code');
    INSERT INTO skill_claim (skill_id, claim_id) VALUES ('k', 'c');`);
  const got = await watchSignals({ run: () => {}, all: (sql, p) => sqlite.prepare(sql).all(...p) as Record<string, unknown>[] });
  expect(got).toMatchObject({ tools: ["Cursor"], goal: "Automatiser mes revues",
    skills: [{ title: "Contexte", terms: ["Contexte", "context-engineering", "Claude Code"] }] });
});
