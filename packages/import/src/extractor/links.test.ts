import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, test } from "vitest";
import type { SqlDb } from "../repo";
import { linkSkill } from "./links";

let sqlite: DatabaseSync;
let db: SqlDb;
beforeEach(() => {
  sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../../../contracts/migrations/001_init.sql", import.meta.url), "utf8"));
  db = {
    all: async (sql, params) => sqlite.prepare(sql).all(...(params as never[])) as Record<string, unknown>[],
    run: async (sql, params) => void sqlite.prepare(sql).run(...(params as never[])),
  };
  for (const s of ["a", "b", "c", "d", "e"]) {
    sqlite.prepare("INSERT INTO skill (id, slug, title, typology, level) VALUES (?,?,?,'agents_tools','beginner')").run(s.toUpperCase(), s, s);
  }
});

const edges = () => sqlite.prepare("SELECT from_id || type || to_id AS e FROM skill_edge ORDER BY e").all().map((r) => r.e);
const needs = (slug: string) => ({ slug, relation: "needed_first" as const });
const unlocks = (slug: string) => ({ slug, relation: "builds_on_this" as const });
const near = (slug: string) => ({ slug, relation: "neighbor" as const });

describe("linkSkill", () => {
  test("oriente les prérequis dans les deux sens et garde le voisinage", async () => {
    await linkSkill(db, "b", [needs("a"), unlocks("c")]);
    await linkSkill(db, "b", [near("d")]);
    expect(edges()).toEqual(["AprerequisiteB", "BneighborD", "BprerequisiteC"]);
  });

  test("ignore slug inconnu et soi-même, s'arrête à deux liens, se rejoue", async () => {
    const links = [needs("inconnu"), near("a"), near("b"), near("c"), near("d"), near("e")];
    await linkSkill(db, "a", links);
    await linkSkill(db, "a", links);
    expect(edges()).toEqual(["AneighborB", "AneighborC"]);
  });

  test("un seul lien par paire, même proposé à l'envers", async () => {
    await linkSkill(db, "a", [unlocks("b")]);
    await linkSkill(db, "b", [unlocks("a"), near("a")]);
    expect(edges()).toEqual(["AprerequisiteB"]);
  });

  test("refuse une boucle de prérequis, même longue", async () => {
    await linkSkill(db, "a", [unlocks("b")]);
    await linkSkill(db, "b", [unlocks("c")]);
    await linkSkill(db, "c", [unlocks("a")]);
    expect(edges()).toEqual(["AprerequisiteB", "BprerequisiteC"]);
  });

  test("compétence absente : rien", async () => {
    await linkSkill(db, "inconnu", [near("a")]);
    expect(edges()).toEqual([]);
  });
});
