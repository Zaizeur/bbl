import type { LlmRequest, LlmResult, Provider } from "@bbl/contracts";
import { expect, test } from "vitest";
import type { SqlDb } from "../repo";
import { checkProposals, linksInput, proposeLinks, type SkillInfo } from "./propose";

const skills: SkillInfo[] = ["a", "b", "c", "d"].map((s) => ({ id: s.toUpperCase(), slug: s, title: `Titre\n${s}`, typology: "evals", level: "beginner" }));
const need = (from: string, to: string) => ({ from, to, relation: "prerequisite" as const, why: "parce que" });
const near = (from: string, to: string) => ({ from, to, relation: "neighbor" as const, why: "parce que" });
const short = (p: { fromId: string; toId: string; type: string }[]) => p.map((l) => `${l.fromId} ${l.type} ${l.toId}`);

test("trie : slug inconnu, soi-même, paire déjà reliée ou répétée", () => {
  const edges = [{ fromId: "A", toId: "B", type: "neighbor" as const }];
  const links = [near("a", "zzz"), near("a", "a"), need("b", "a"), near("c", "a"), need("a", "c"), need("c", "d")];
  expect(short(checkProposals(skills, edges, links))).toEqual(["C neighbor A", "C prerequisite D"]);
});

test("refuse une boucle et un prérequis déjà couvert, propositions retenues comprises", () => {
  const edges = [{ fromId: "A", toId: "B", type: "prerequisite" as const }];
  const links = [need("b", "c"), need("c", "a"), need("a", "c"), near("a", "c")];
  expect(short(checkProposals(skills, edges, links))).toEqual(["B prerequisite C", "A neighbor C"]);
});

test("garde douze propositions au plus", () => {
  const many = Array.from({ length: 8 }, (_, i) => ({ ...skills[0]!, id: `S${i}`, slug: `s${i}` }));
  const links = many.flatMap((x, i) => many.slice(i + 1).map((y) => near(x.slug, y.slug)));
  expect(checkProposals(many, [], links)).toHaveLength(12);
});

test("l'entrée donne une ligne par compétence et les liens déjà posés", () => {
  const input = linksInput(skills, [{ fromId: "A", toId: "B", type: "prerequisite" }, { fromId: "C", toId: "D", type: "replaces" }]);
  expect(input).toContain("a : Titre a (evals, beginner)\nb : Titre b");
  expect(input).toContain("a → (prérequis de) b\nc — (reliée à) d");
  expect(linksInput(skills, [])).toContain("## Liens déjà posés\naucun");
});

test("un appel, sans rien écrire ; désactivé ou limité, il le dit", async () => {
  const written: string[] = [];
  const db: SqlDb = { all: async (sql) => (sql.includes("skill_edge") ? [] : sql.includes("refused") ? [{ aId: "B", bId: "C" }] : (skills as unknown as Record<string, unknown>[])), run: async (sql) => void written.push(sql) };
  const calls: string[] = [];
  const provider = (result: unknown) => ({
    call: async <T,>(req: LlmRequest<T>) => {
      calls.push(`${req.agent} ${req.promptVersion} ${req.route.model}`);
      return result as LlmResult<T>;
    },
  }) as Provider;
  const route = { model: "sonnet", effort: "medium", enabled: true } as const;
  const res = await proposeLinks(db, { provider: provider({ ok: true, value: { links: [need("c", "b"), need("a", "b")] } }), route });
  expect(res).toEqual({ status: "done", proposals: [{ fromId: "A", toId: "B", type: "prerequisite", why: "parce que" }] });
  expect(await proposeLinks(db, { provider: provider({ ok: false, error: "rate_limited", message: "x", resumeAt: "t" }), route: { ...route, model: "haiku" } })).toEqual({ status: "rate_limited", resumeAt: "t" });
  expect(calls).toEqual(["extractor links@1 sonnet", "extractor links@1 sonnet"]);
  expect(await proposeLinks(db, { provider: provider(null), route: { ...route, enabled: false } })).toEqual({ status: "disabled" });
  expect(calls).toHaveLength(2);
  expect(written).toEqual([]);
});

test("un lien posé ou refusé pendant l'appel n'est pas proposé", async () => {
  let edges: unknown[] = [], refused: unknown[] = [];
  const db: SqlDb = { all: async (sql) => (sql.includes("skill_edge") ? edges : sql.includes("refused") ? refused : skills) as Record<string, unknown>[], run: async () => {} };
  const provider = {
    call: async <T,>() => {
      edges = [{ fromId: "A", toId: "B", type: "neighbor" }];
      refused = [{ aId: "B", bId: "C" }];
      return { ok: true, value: { links: [need("a", "b"), need("b", "c"), need("c", "d")] } } as unknown as LlmResult<T>;
    },
  } as unknown as Provider;
  const res = await proposeLinks(db, { provider, route: { model: "sonnet", effort: "medium", enabled: true } });
  expect(res.status === "done" && short(res.proposals)).toEqual(["C prerequisite D"]);
});
