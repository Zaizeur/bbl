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
