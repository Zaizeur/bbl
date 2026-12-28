import { JSDOM } from "jsdom";
import { expect, test } from "vitest";
import { extractArticle, sameWords } from "./extract";

const P = "Un outil MCP est une fonction que le modèle appelle et que le serveur exécute, avec des entrées et des sorties décrites par un schéma. ".repeat(3);
const read = (body: string) =>
  extractArticle(new JSDOM(`<html><head><title>Doc</title></head><body><main><article><h1>Doc</h1><p>${P}</p>${body}<p>${P}</p></article></main></body></html>`).window.document)!;
/** Habillage relevé sur modelcontextprotocol.io : Readability le retire avec le code. */
const framed = (code: string) => `<div class="code-block not-prose"><div class="floating-buttons"><button>Copy</button></div>
  <div role="presentation" data-component-part="code-block-root"><div tabindex="0" style="overflow:scroll" data-component-part="scroll-area-viewport">
  <pre class="shiki"><code>${code}</code></pre></div></div></div>`;

test("un exemple de code dans un cadre défilant est gardé, sans ses boutons", () => {
  const { text } = read(framed("<span>{</span>\n<span>  \"name\": \"searchFlights\"</span>\n<span>}</span>"));
  expect(text).toContain('{\n  "name": "searchFlights"\n}');
  expect(text).not.toContain("Copy");
});

test("onglets : seul le langage affiché est lu", () => {
  const { text } = read(`<div class="tabs"><div class="w-full hidden">${framed("const a = 1;")}</div><div class="w-full">${framed("a = 1  # python")}</div>
    <div hidden>${framed("a := 1")}</div></div>`);
  expect(text).toContain("a = 1 # python");
  expect(text).not.toMatch(/const a|:=/);
});

test("le retrait des lignes est gardé, sans celui que toutes partagent", () => {
  const { text } = read(framed("    def f(x):\n        if x:\n\t\t\treturn  1"));
  expect(text).toContain("def f(x):\n    if x:\n        return 1");
});

test("lignes numérotées dans des balises : une ligne par ligne, sans numéros", () => {
  const { text } = read("<pre><span><b>1</b>npm install</span><span><b>2</b>npm test</span></pre>");
  expect(text).toContain("npm install\nnpm test");
});

test("le texte voisin d'un bloc de code n'est jamais avalé", () => {
  const { text } = read(`<div class="step"><p>Lance la commande :</p>${framed("claude mcp list")}</div>`);
  expect(text).toMatch(/Lance la commande :\s+claude mcp list/);
});

test("une page relue avec son code en plus n'a pas changé de texte", () => {
  const { text, codes } = read(framed("claude mcp list"));
  const before = text.replace("claude mcp list\n", "");
  expect(before).not.toBe(text);
  expect(sameWords(text, before, codes)).toBe(true);
  expect(sameWords(text, before)).toBe(false);
  expect(sameWords(text, before.replace("modèle", "client"), codes)).toBe(false);
});
