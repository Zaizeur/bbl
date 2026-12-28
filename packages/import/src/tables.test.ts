import { JSDOM } from "jsdom";
import { expect, test } from "vitest";
import { extractArticle, sameWords } from "./extract";

const prose = `<p>${"Un paragraphe d'article assez long pour être lu en mode lecture. ".repeat(8)}</p>`;
const textOf = (inner: string) =>
  extractArticle(new JSDOM(`<html><body><article><h1>Titre</h1>${prose}${inner}${prose}</article></body></html>`).window.document)!.text;

test("les cases d'un tableau ne sont plus collées, une ligne par rangée", () => {
  const text = textOf(`<table><thead><tr><th>Effort demandé</th><th>Effort réel</th></tr></thead><tbody>
    <tr><td><code>medium</code></td><td>high</td></tr>
    <tr>
      <td>Entrée<br>(hors cache)</td>
      <td><p>0,15 $</p><p>par million</p></td>
    </tr></tbody></table>`);
  const lines = text.split("\n");
  expect(lines).toContain("Effort demandé | Effort réel");
  expect(lines).toContain("medium | high");
  expect(lines).toContain("Entrée (hors cache) | 0,15 $ par million");
});

test("un tableau de mise en page garde ses paragraphes et ses listes", () => {
  const text = textOf("<table><tr><td><ul><li>Premier point</li><li>Second point</li></ul></td><td><p>À côté</p></td></tr></table>");
  expect(text).toContain("Premier point\nSecond point");
  expect(text).not.toContain("|");
});

test("sameWords ignore la mise en texte, pas les mots", () => {
  expect(sameWords("mediumhigh", "medium | high\n")).toBe(true);
  expect(sameWords("medium | high", "medium | max")).toBe(false);
});

test("une case fusionnée sur plusieurs rangées est recopiée sur chacune", () => {
  const table = `<table><thead><tr><th>Modèle</th><th>Effort</th><th>Prix</th></tr></thead><tbody>
    <tr><td rowspan="3">Sonnet</td><td>low</td><td rowspan="2">3 $</td></tr>
    <tr><td>medium</td></tr>
    <tr><td>high</td><td>5 $</td></tr>
    <tr><td>Haiku</td><td colspan="2">sans effort</td></tr></tbody></table>`;
  const lines = textOf(table).split("\n");
  for (const line of ["Sonnet | low | 3 $", "Sonnet | medium | 3 $", "Sonnet | high | 5 $", "Haiku | sans effort"]) expect(lines).toContain(line);
  const page = extractArticle(new JSDOM(`<article><h1>Titre</h1>${prose}${table}${prose}</article>`).window.document)!;
  expect(page.unrepeated).toContain("\nmedium\n");
  const mixed = textOf(`<table><tbody><tr><td rowspan="2">Sonnet</td><td>low</td></tr>
    <tr><td><ul><li>note</li></ul></td></tr><tr><td>Haiku</td><td>1 $</td></tr></tbody></table>`);
  expect(mixed.split("\n")).toContain("Haiku | 1 $");
  expect(textOf("<table><tr><td>a</td><td>b</td></tr></table>")).toContain("a | b");
});
