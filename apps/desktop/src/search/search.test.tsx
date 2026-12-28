import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { App } from "../App";
import { Capture } from "../capture/Capture";
import type { Db } from "../queue/task-queue";
import { loadTree } from "../tree/tree-data";
import { fold, loadIndex, locate, search } from "./search";
import { Search } from "./Search";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const TEXT = "Intro. Le cache RÉUTILISE un préfixe déjà calculé. L'œuvre dure une heure.";

function database() {
  const sqlite = new DatabaseSync(":memory:");
  const dir = join(__dirname, "../../../../packages/contracts/migrations");
  for (const m of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(dir, m), "utf8"));
  const db: Db = {
    all: async <T,>(sql: string, params: (string | number | null)[]) => sqlite.prepare(sql).all(...params) as T[],
    run: async (sql, params) => void sqlite.prepare(sql).run(...params),
  };
  const passage = (text: string, claimIds: string[]) => ({ text, claimIds, quote: null });
  const course = {
    objectives: ["a"], why: [passage("Le préfixe coûte moins cher.", ["c1"]), passage("Ancienne durée d'une heure.", ["c2"])],
    concept: [], beforeAfter: [], pitfalls: [], essentials: [],
  };
  sqlite.exec(`
    INSERT INTO source (id, kind, domain, trust_level) VALUES ('s','manual','exemple.dev','C');
    INSERT INTO skill (id, slug, title, typology, level) VALUES ('cache','cache','Cache de prompt','models','beginner');
    INSERT INTO knowledge_item (id, source_id, title, published_at, imported_at, text, status) VALUES
      ('k','s','Guide du cache','2026-11-02','2026-12-20T10:00:00Z','${TEXT.replaceAll("'", "''")}','classified'),
      ('d','s','Doublon du cache',NULL,'2026-12-21T10:00:00Z','cache','duplicate');
    INSERT INTO claim (id, item_id, text, quote, sort, status) VALUES
      ('c1','k','Le cache réutilise un préfixe.','le cache réutilise un préfixe','fact','current'),
      ('c2','k','Le cache dure une heure.','dure une heure','fact','obsolete'),
      ('c3','k','Le cache est gratuit.','gratuit','fact','rejected');
    INSERT INTO skill_claim (skill_id, claim_id) VALUES ('cache','c1'), ('cache','c2');`);
  sqlite.prepare("INSERT INTO lesson (id, skill_id, version, course, claim_ids, prompt_version, model) VALUES ('l','cache',1,?,'[]','v','m')")
    .run(JSON.stringify(course));
  return db;
}

const keys = (groups: ReturnType<typeof search>) => groups.flatMap((g) => g.hits.map((h) => h.key));

test("ignore accents, majuscules, ligatures et apostrophes", () => {
  expect(fold("L’Œuvre  RÉUTILISÉE")).toBe("l'oeuvre reutilisee");
  const at = locate(TEXT, "reutilise un prefixe")!;
  expect(TEXT.slice(...at)).toBe("RÉUTILISE un préfixe");
  expect(TEXT.slice(...locate(TEXT, "l’oeuvre")!)).toBe("L'œuvre");
});

test("trouve compétence, savoirs, source et passage, sans ce qui est écarté, en doublon ou masqué", async () => {
  const { entries } = await loadIndex(database());
  const found = keys(search(entries, "CACHE"));
  expect(found).toEqual(expect.arrayContaining(["skill:cache", "claim:c1", "claim:c2", "source:k"]));
  expect(found).not.toContain("claim:c3");
  expect(found).not.toContain("source:d");
  expect(keys(search(entries, "moins cher"))).toEqual(["passage:cache:0"]);
  // Le passage fondé sur une affirmation obsolète est masqué dans le cours.
  expect(search(entries, "ancienne duree")).toEqual([]);
  expect(entries.find((e) => e.key === "claim:c2")).toMatchObject({ freshness: { label: "Obsolète" }, date: "2026-11-02", source: "Guide du cache · exemple.dev" });
  expect(entries.find((e) => e.key === "source:k")!.freshness.label).toBe("En partie obsolète");
  expect(search(entries, "cache introuvable")).toEqual([]);
});

test("Ctrl+K, clavier, fiche de la source puis compétence", async () => {
  const db = database();
  const opened: string[] = [];
  render(<Search load={() => loadIndex(db)} openSkill={(id) => opened.push(id)} openPassage={() => {}} />);
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  const field = screen.getByRole("combobox");
  expect(document.activeElement).toBe(field);
  fireEvent.change(field, { target: { value: "prefixe" } });
  await screen.findByRole("option", { name: /Le cache réutilise un préfixe/ });
  fireEvent.keyDown(field, { key: "Enter" });
  const sheet = screen.getByRole("region", { name: "Fiche de la source" });
  expect(sheet.querySelector("mark")!.textContent).toBe("Le cache RÉUTILISE un préfixe");
  fireEvent.keyDown(sheet, { key: "Escape" });
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "cache de prompt" } });
  fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
  expect(opened).toEqual(["cache"]);
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("fermeture : le focus revient au bouton, la fiche est oubliée, rien ne s'empile", async () => {
  const db = database();
  render(<><Search load={() => loadIndex(db)} openSkill={() => {}} openPassage={() => {}} /><Capture /></>);
  const button = screen.getByRole("button", { name: "Rechercher (Ctrl+K)" });
  button.focus();
  fireEvent.click(button);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "prefixe" } });
  fireEvent.click(await screen.findByRole("option", { name: /Le cache réutilise un préfixe/ }));
  fireEvent.paste(document.body, { clipboardData: { getData: () => "https://exemple.dev", files: [] } });
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  fireEvent.mouseDown(screen.getByRole("dialog").parentElement!);
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Rechercher (Ctrl+K)" }));
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  expect(screen.getByRole("combobox")).toBeTruthy();
});

test("depuis un autre écran, ouvre la compétence dans l'arbre", async () => {
  localStorage.setItem("bbl.onboarding.v1", JSON.stringify({ done: true, demoMode: true, profile: null }));
  const db = database();
  render(<App search={() => loadIndex(db)} tree={() => loadTree(db)} />);
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "cache de prompt" } });
  fireEvent.click(await screen.findByRole("option", { name: /^Cache de prompt\s*Pas commencée/ }));
  expect(screen.getByRole("heading", { name: "Arbre" })).toBeTruthy();
  expect(await screen.findByRole("heading", { name: "Cache de prompt" })).toBeTruthy();
});
