import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { JSDOM } from "jsdom";
import { describe, expect, test } from "vitest";
import { canonicalUrl, detectFormat, hamming, importSource, simhash, sqlImportRepo, type ImportDeps } from "./index";

const migration = readFileSync(new URL("../../contracts/migrations/001_init.sql", import.meta.url), "utf8");

const PARA = "Claude Code permet de lancer des sous-agents qui travaillent en parallèle sur des tâches indépendantes. "
  + "Chaque sous-agent a son propre contexte, ce qui évite de polluer la conversation principale avec des recherches longues. "
  + "On les déclare dans un fichier Markdown avec un nom, une description et la liste des outils autorisés.";

/** Article réaliste (plusieurs paragraphes) : le SimHash n'est pertinent qu'au-delà de quelques phrases. */
const ARTICLE = [PARA,
  "Un sous-agent peut utiliser un modèle plus petit et moins cher, par exemple pour lire beaucoup de fichiers ou chercher dans la documentation.",
  "Le résultat revient à l'agent principal sous forme de résumé, ce qui garde la fenêtre de contexte disponible pour la suite du travail.",
  "Les sous-agents personnalisés se rangent dans le dossier du projet pour être partagés avec l'équipe, ou dans le dossier personnel pour soi.",
  "Une bonne description indique quand déléguer : l'agent principal s'en sert pour choisir le bon sous-agent sans qu'on le lui demande.",
  "Limiter les outils d'un sous-agent réduit les risques : un relecteur de code n'a pas besoin d'écrire des fichiers ni de lancer des commandes.",
].join("\n");

function page(title: string, body: string): string {
  return `<html><head><title>${title}</title><meta property="article:published_time" content="2026-12-10T09:00:00Z"></head>
<body><nav>Menu · Accueil · Blog</nav><article><h1>${title}</h1><p class="byline">Par Ada Lovelace</p>
${body.split("\n").map((p) => `<p>${p}</p>`).join("")}</article><footer>© 2026</footer></body></html>`;
}

function setup(pages: Record<string, { status?: number; body: string; finalUrl?: string }> = {}) {
  const db = new DatabaseSync(":memory:");
  db.exec(migration);
  let n = 0;
  const fetched: string[] = [];
  const deps: ImportDeps = {
    repo: sqlImportRepo({
      run: (sql, p) => db.prepare(sql).run(...p),
      all: (sql, p) => db.prepare(sql).all(...p) as Record<string, unknown>[],
    }),
    fetch: async (url) => {
      fetched.push(url);
      const p = pages[url];
      if (!p) throw new Error("hors ligne");
      return { status: p.status ?? 200, body: p.body, finalUrl: p.finalUrl ?? url };
    },
    parseHtml: (html, url) => new JSDOM(html, { url }).window.document,
    now: () => "2026-12-21T17:00:00.000Z",
    newId: () => `id-${++n}`,
  };
  return { db, deps, fetched };
}

describe("URL canonique et format", () => {
  test("retire www, fragment, suivi et / final ; trie les paramètres", () => {
    expect(canonicalUrl("http://WWW.Example.com/blog/post/?utm_source=x&b=2&a=1#top")).toBe("https://example.com/blog/post?a=1&b=2");
    expect(canonicalUrl("https://example.com/")).toBe("https://example.com");
    expect(() => canonicalUrl("ftp://example.com/f")).toThrow();
  });
  test("reconnaît YouTube, X, GitHub, PDF et article", () => {
    expect(detectFormat("https://youtu.be/abc")).toBe("youtube");
    expect(detectFormat("https://m.youtube.com/watch?v=abc")).toBe("youtube");
    expect(detectFormat("https://x.com/user/status/1")).toBe("x");
    expect(detectFormat("https://github.com/anthropics/claude-code")).toBe("github");
    expect(detectFormat("https://github.com/features")).toBe("article");
    expect(detectFormat("https://arxiv.org/pdf/2501.1.pdf")).toBe("pdf");
    expect(detectFormat("https://anthropic.com/news/x")).toBe("article");
  });
});

describe("SimHash", () => {
  test("stable, proche pour une petite retouche, éloigné pour un autre texte", () => {
    const a = simhash(PARA);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(simhash(PARA)).toBe(a);
    expect(hamming(a, simhash(PARA.replace("indépendantes.", "indépendantes !")))).toBeLessThanOrEqual(3);
    expect(hamming(a, simhash("Les modèles de diffusion génèrent des images à partir de bruit gaussien, étape par étape, guidés par un texte."))).toBeGreaterThan(10);
  });
});

describe("importSource", () => {
  const url = "https://blog.example.com/sous-agents";

  test("une URL d'article devient un contenu en attente, avec source manuelle de niveau C", async () => {
    const { db, deps } = setup({ [url]: { body: page("Les sous-agents", `${PARA}\n${PARA.toUpperCase()}`) } });
    const r = await importSource({ kind: "url", url: `${url}?utm_source=tw` }, deps);
    expect(r.status).toBe("imported");
    if (r.status !== "imported") return;
    expect(r.item).toMatchObject({ canonicalUrl: url, title: "Les sous-agents", author: "Par Ada Lovelace", status: "pending",
      publishedAt: "2026-12-10T09:00:00.000Z" });
    expect(r.item.text).toContain("sous-agents qui travaillent");
    expect(r.item.text).not.toContain("Menu");
    expect(db.prepare("SELECT kind, domain, trust_level FROM source").all()).toEqual([{ kind: "manual", domain: "blog.example.com", trust_level: "C" }]);
    expect(db.prepare("SELECT count(*) AS n FROM knowledge_item_fts WHERE knowledge_item_fts MATCH 'parallele OR parallèle'").get()).toEqual({ n: 1 });
  });

  test("réimporter la même URL ne refait ni réseau ni insertion", async () => {
    const { db, deps, fetched } = setup({ [url]: { body: page("Les sous-agents", PARA) } });
    await importSource({ kind: "url", url }, deps);
    const again = await importSource({ kind: "url", url: `${url}/#suite` }, deps);
    expect(again.status).toBe("already_imported");
    expect(fetched).toHaveLength(1);
    expect(db.prepare("SELECT count(*) AS n FROM knowledge_item").get()).toEqual({ n: 1 });
  });

  test("une redirection vers une URL connue est reconnue", async () => {
    const { deps } = setup({ [url]: { body: page("A", PARA) }, "https://example.com/court": { body: "", finalUrl: url } });
    await importSource({ kind: "url", url }, deps);
    expect((await importSource({ kind: "url", url: "https://example.com/court" }, deps)).status).toBe("already_imported");
  });

  test("le même texte collé ailleurs est un quasi-doublon, la source est réutilisée", async () => {
    const other = "https://blog.example.com/copie";
    const { db, deps } = setup({ [url]: { body: page("Original", ARTICLE) }, [other]: { body: page("Copie", ARTICLE) } });
    const first = await importSource({ kind: "url", url }, deps);
    const dup = await importSource({ kind: "url", url: other }, deps);
    expect(dup).toMatchObject({ status: "duplicate", duplicateOf: first.status === "imported" ? first.item.id : "" });
    expect(db.prepare("SELECT count(*) AS n FROM source").get()).toEqual({ n: 1 });
    expect((await importSource({ kind: "text", text: ARTICLE }, deps)).status).toBe("duplicate");
  });

  test("texte libre : titre tiré de la première ligne, refus si trop court", async () => {
    const { deps } = setup();
    const r = await importSource({ kind: "text", text: `Note sur les sous-agents\n\n${PARA}` }, deps);
    expect(r).toMatchObject({ status: "imported", item: { title: "Note sur les sous-agents", canonicalUrl: null } });
    expect((await importSource({ kind: "text", text: "trop court" }, deps)).status).toBe("error");
  });

  test("formats pas encore pris en charge et erreurs réseau donnent un message en français", async () => {
    const { deps, fetched } = setup({ "https://example.com/404": { status: 404, body: "" }, "https://example.com/vide": { body: "<p>Rien</p>" } });
    const yt = await importSource({ kind: "url", url: "https://www.youtube.com/watch?v=abc" }, deps);
    expect(yt).toMatchObject({ status: "unsupported", format: "youtube" });
    expect(fetched).toHaveLength(0);
    expect(await importSource({ kind: "url", url: "pas une url" }, deps)).toMatchObject({ status: "error" });
    expect(await importSource({ kind: "url", url: "https://example.com/404" }, deps)).toMatchObject({ message: "La page a répondu 404." });
    expect(await importSource({ kind: "url", url: "https://example.com/vide" }, deps)).toMatchObject({ status: "error" });
    expect(await importSource({ kind: "url", url: "https://example.com/hors-ligne" }, deps)).toMatchObject({ message: "Page injoignable : hors ligne" });
  });
});
