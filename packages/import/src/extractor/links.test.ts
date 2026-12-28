import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, test } from "vitest";
import type { SqlDb } from "../repo";
import { linkSkill, setLink } from "./links";

let sqlite: DatabaseSync;
let db: SqlDb;
beforeEach(() => {
  sqlite = new DatabaseSync(":memory:");
  for (const m of ["001_init", "005_skill_link_refused"]) sqlite.exec(readFileSync(new URL(`../../../contracts/migrations/${m}.sql`, import.meta.url), "utf8"));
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

describe("setLink", () => {
  test("pose, inverse, change de type et retire le lien d'une paire", async () => {
    await setLink(db, "B", "A", "needed_first");
    expect(edges()).toEqual(["AprerequisiteB"]);
    await setLink(db, "B", "A", "builds_on_this");
    expect(edges()).toEqual(["BprerequisiteA"]);
    await setLink(db, "B", "A", "neighbor");
    await setLink(db, "B", "A", "neighbor");
    expect(edges()).toEqual(["BneighborA"]);
    // Une fusion peut laisser plusieurs liens sur la même paire.
    sqlite.exec("INSERT INTO skill_edge VALUES ('A','B','prerequisite'), ('A','B','neighbor'), ('A','B','variant_of')");
    await setLink(db, "A", "B", "builds_on_this");
    expect(edges()).toEqual(["AprerequisiteB", "Avariant_ofB"]);
    await setLink(db, "A", "B", null);
    expect(edges()).toEqual(["Avariant_ofB"]);
  });

  test("un lien retiré ne revient pas par un import, sauf si on le repose à la main", async () => {
    await setLink(db, "B", "A", "needed_first");
    await setLink(db, "B", "A", null);
    await linkSkill(db, "a", [unlocks("b"), near("c")]);
    await linkSkill(db, "b", [near("a")]);
    expect(edges()).toEqual(["AneighborC"]);
    await setLink(db, "A", "B", "neighbor");
    sqlite.exec("DELETE FROM skill_edge");
    await linkSkill(db, "b", [near("a")]);
    expect(edges()).toEqual(["BneighborA"]);
  });

  test("sans remplacement, garde le lien déjà là", async () => {
    await setLink(db, "B", "A", "needed_first", false);
    await expect(setLink(db, "A", "B", "neighbor", false)).rejects.toThrow("entre-temps");
    expect(edges()).toEqual(["AprerequisiteB"]);
  });

  test("refuse la boucle, soi-même et une compétence disparue, sans rien changer", async () => {
    await setLink(db, "B", "A", "needed_first");
    await setLink(db, "C", "B", "needed_first");
    await setLink(db, "A", "C", "neighbor");
    await expect(setLink(db, "A", "C", "needed_first")).rejects.toThrow("boucle");
    await expect(setLink(db, "A", "A", "neighbor")).rejects.toThrow("elle-même");
    await expect(setLink(db, "A", "Z", "neighbor")).rejects.toThrow("introuvable");
    expect(edges()).toEqual(["AneighborC", "AprerequisiteB", "BprerequisiteC"]);
  });
});
