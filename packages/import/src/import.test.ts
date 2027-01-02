import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { JSDOM } from "jsdom";
import { describe, expect, test } from "vitest";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { canonicalUrl, detectFormat, hamming, importSource, listReadings, PDF_HELP, pdfDate, pdfExtractor, simhash, sqlImportRepo, type ImportDeps } from "./index";

const migration = ["001_init", "002_relevance_reason", "006_item_part"]
  .map((f) => readFileSync(new URL(`../../contracts/migrations/${f}.sql`, import.meta.url), "utf8")).join("\n");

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

/** PDF minimal valide (une ligne de texte par phrase), avec métadonnées. */
function makePdf(lines: string[], info: string): Uint8Array {
  const esc = (t: string) => t.replace(/[\\()]/g, "\\$&");
  const stream = `BT /F1 10 Tf 40 800 Td 12 TL ${lines.map((l) => `(${esc(l)}) Tj T*`).join(" ")} ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    info,
  ];
  let out = "%PDF-1.4\n";
  const offsets = objs.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}

const ASCII = ["Les sous-agents travaillent en parallele sur des taches independantes.",
  "Chaque sous-agent a son propre contexte et ne pollue pas la conversation principale.",
  "On les declare dans un fichier Markdown avec un nom, une description et des outils.",
  "Un modele plus petit suffit souvent pour lire des fichiers ou chercher dans la doc."];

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
    extractPdf: pdfExtractor(getDocument),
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

  test("un lien vers un PDF ou un autre fichier, sans extension, n'est pas lu comme une page", async () => {
    const pdf = "https://arxiv.org/pdf/2210.03629";
    const zip = "https://a.dev/telecharger";
    const { db, deps } = setup({ [pdf]: { body: "%PDF-1.5\n%\uFFFD\uFFFD\n4 0 obj" }, [zip]: { body: "PK\u0003\u0004\u0000\u0000" } });
    expect(await importSource({ kind: "url", url: pdf }, deps)).toMatchObject({ status: "unsupported", format: "pdf", message: PDF_HELP });
    expect(await importSource({ kind: "url", url: zip }, deps)).toMatchObject({ status: "error" });
    expect(db.prepare("SELECT count(*) AS n FROM knowledge_item").get()).toEqual({ n: 0 });
  });

  test("une adresse du catalogue donne une source A, sans la partager avec le reste du domaine", async () => {
    const official = "https://github.com/anthropics";
    const other = "https://github.com/quelquun";
    const { db, deps } = setup({
      [official]: { body: page("Anthropic", PARA) },
      [other]: { body: page("Autre", "Les modèles de diffusion génèrent des images à partir de bruit gaussien, étape par étape. ".repeat(4)) },
    });
    await importSource({ kind: "url", url: official }, deps);
    await importSource({ kind: "url", url: other }, deps);
    expect(db.prepare("SELECT product, trust_level FROM source ORDER BY trust_level").all()).toEqual([
      { product: "Anthropic", trust_level: "A" }, { product: null, trust_level: "C" },
    ]);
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

  test("un PDF devient un contenu avec titre, auteur et date des métadonnées", async () => {
    const { deps } = setup();
    const data = makePdf(ASCII, "<< /Title (Guide des sous-agents) /Author (Ada) /CreationDate (D:20261210093000Z) >>");
    const r = await importSource({ kind: "pdf", fileName: "guide.pdf", data }, deps);
    expect(r).toMatchObject({ status: "imported", item: { title: "Guide des sous-agents", author: "Ada", canonicalUrl: null,
      publishedAt: "2026-12-10T09:30:00.000Z" } });
    if (r.status === "imported") expect(r.item.text).toContain("propre contexte");
  });

  test("PDF sans titre : nom du fichier ; PDF vide ou corrompu : message clair", async () => {
    const { deps } = setup();
    const r = await importSource({ kind: "pdf", fileName: "notes.PDF", data: makePdf(ASCII, "<< >>") }, deps);
    expect(r).toMatchObject({ item: { title: "notes", author: null } });
    expect(await importSource({ kind: "pdf", fileName: "vide.pdf", data: makePdf(["Court."], "<< >>") }, deps))
      .toMatchObject({ status: "error", message: expect.stringContaining("scanné") });
    expect(await importSource({ kind: "pdf", fileName: "x.pdf", data: new TextEncoder().encode("pas un pdf") }, deps))
      .toMatchObject({ message: "Ce fichier n'est pas un PDF lisible." });
    expect(pdfDate("D:2026")).toBe("2026-01-01T00:00:00.000Z");
    expect(pdfDate(42)).toBeNull();
  });
});

describe("page relue", () => {
  const URL_A = "https://anthropic.com/a";
  const setupPage = async () => {
    const pages: Record<string, { body: string; finalUrl?: string }> = { [URL_A]: { body: page("Sous-agents", ARTICLE) } };
    const env = setup(pages);
    await importSource({ kind: "url", url: URL_A }, env.deps);
    env.db.exec("UPDATE knowledge_item SET status = 'classified'");
    const refresh = () => importSource({ kind: "url", url: URL_A, refresh: true }, env.deps);
    const row = () => env.db.prepare("SELECT source_id, text, status FROM knowledge_item").all();
    return { ...env, pages, refresh, row };
  };

  test("identique : rien ne change", async () => {
    const { refresh, row } = await setupPage();
    const before = row();
    expect((await refresh()).status).toBe("unchanged");
    expect(row()).toEqual(before);
  });

  test("même texte, code mieux lu qu'à l'import : les retraits sont repris sans nouvelle analyse, les parties lues suivent", async () => {
    const { pages, refresh, db } = await setupPage();
    const code = "def f(x):\n    if x:\n        return 1";
    pages[URL_A] = { body: page("Sous-agents", ARTICLE).replace("</article>", `<pre>${code}</pre><p>La fin de la page.</p></article>`) };
    await refresh();
    const flat = (db.prepare("SELECT text FROM knowledge_item").get() as { text: string }).text.replace(/\n +/g, "\n");
    const cut = flat.indexOf("La fin");
    db.prepare("UPDATE knowledge_item SET status = 'classified', text = ?").run(flat);
    const id = (db.prepare("SELECT id FROM knowledge_item").get() as { id: string }).id;
    db.prepare("INSERT INTO item_part (item_id, start_at, end_at, state) VALUES (?,0,?,'read'), (?,?,?,'read')").run(id, cut, id, cut, flat.length);
    expect((await refresh()).status).toBe("unchanged");
    const { text, status } = db.prepare("SELECT text, status FROM knowledge_item").get() as { text: string; status: string };
    expect(text).toContain(code);
    expect(status).toBe("classified");
    const parts = db.prepare("SELECT start_at AS a, end_at AS b FROM item_part ORDER BY start_at").all() as { a: number; b: number }[];
    expect(parts.map((p) => [p.a, p.b])).toEqual([[0, text.indexOf("La fin")], [text.indexOf("La fin"), text.length]]);
  });

  test("code mieux lu dans une longue page analysée avant la lecture par parties : rien n'est à relire", async () => {
    const { pages, refresh, db } = await setupPage();
    const code = Array.from({ length: 1_600 }, (_, i) => `    ligne numéro ${1000 + i} de ce programme`).join("\n");
    pages[URL_A] = { body: page("Sous-agents", ARTICLE).replace("</article>", `<pre>def f():\n${code}</pre></article>`) };
    await refresh();
    db.exec("UPDATE knowledge_item SET status = 'classified', text = replace(text, char(10) || '    ', char(10))");
    db.exec("DELETE FROM item_part");
    const sql = { run: (q: string, p: (string | number | null)[]) => db.prepare(q).run(...p), all: (q: string, p: (string | number | null)[]) => db.prepare(q).all(...p) };
    expect((await refresh()).status).toBe("unchanged");
    expect([...(await listReadings(sql)).values()]).toMatchObject([{ percent: 100, left: 0 }]);
  });

  test("modifiée : même entrée, même source, analyse à refaire", async () => {
    const { pages, refresh, row, db } = await setupPage();
    const [before] = row();
    pages[URL_A] = { body: page("Sous-agents", `${ARTICLE}\nDepuis la version 3, un sous-agent peut aussi en lancer un autre.`) };
    expect(await refresh()).toMatchObject({ status: "replaced", analyzed: true, previousText: before!.text });
    expect(row()).toMatchObject([{ source_id: before!.source_id, status: "pending", text: expect.stringContaining("version 3") }]);
    expect(db.prepare("SELECT count(*) AS n FROM knowledge_item_fts WHERE knowledge_item_fts MATCH 'version'").get()).toEqual({ n: 1 });
  });

  test("tableaux mieux lus qu'à l'import : analyse à refaire, date gardée", async () => {
    const { pages, refresh, db } = await setupPage();
    pages[URL_A] = { body: page("Sous-agents", ARTICLE).replace("</article>", "<table><tr><td>medium</td><td>high</td></tr></table></article>") };
    await refresh();
    db.exec("UPDATE knowledge_item SET published_at = '2026-01-10T00:00:00.000Z', text = replace(text, 'medium | high', 'mediumhigh')");
    expect((await refresh()).status).toBe("replaced");
    expect(db.prepare("SELECT published_at AS at FROM knowledge_item WHERE text LIKE '%medium | high%'").get()).toEqual({ at: "2026-01-10T00:00:00.000Z" });
  });

  test("exemples de code retrouvés : date gardée, sauf si la page en affiche une plus récente", async () => {
    const { pages, refresh, db } = await setupPage();
    const old = db.prepare("SELECT text FROM knowledge_item").get() as { text: string };
    const html = page("Sous-agents", ARTICLE).replace("</article>", "<div class='code'><button>Copy</button><pre>claude agents list</pre></div></article>");
    const relire = async (body: string) => {
      db.prepare("UPDATE knowledge_item SET text = ?, published_at = '2026-01-10T00:00:00.000Z'").run(old.text);
      pages[URL_A] = { body };
      expect((await refresh()).status).toBe("replaced");
      return db.prepare("SELECT published_at AS at FROM knowledge_item WHERE text LIKE '%claude agents list%'").get();
    };
    expect(await relire(html.replace("2026-12-10", "2026-01-05"))).toEqual({ at: "2026-01-10T00:00:00.000Z" });
    expect(await relire(html)).toEqual({ at: "2026-12-10T09:00:00.000Z" });
  });

  test("modifiée : la date suit la page, ou devient inconnue quand la page n'en donne pas de plus récente", async () => {
    const { pages, refresh, db } = await setupPage();
    const dated = (extra: string, date?: string) =>
      page("Sous-agents", `${ARTICLE}\n${extra}`).replace("</head>", `${date ? `<meta property="article:published_time" content="${date}">` : ""}</head>`);
    const published = () => db.prepare("SELECT published_at AS at FROM knowledge_item").get();
    db.exec("UPDATE knowledge_item SET published_at = '2026-01-10T00:00:00.000Z'");
    pages[URL_A] = { body: dated("Depuis la version 3, un sous-agent peut aussi en lancer un autre.", "2026-11-02T00:00:00.000Z") };
    await refresh();
    expect(published()).toEqual({ at: "2026-11-02T00:00:00.000Z" });
    pages[URL_A] = { body: dated("Depuis la version 4, chacun garde aussi sa propre mémoire.", "2026-11-02T00:00:00.000Z") };
    await refresh();
    expect(published()).toEqual({ at: null });
    // La même vieille date ne revient pas à la modification suivante.
    pages[URL_A] = { body: dated("Depuis la version 5, chacun choisit son modèle et son effort.", "2026-11-02T00:00:00.000Z") };
    expect((await refresh()).status).toBe("replaced");
    expect(published()).toEqual({ at: null });
  });

  test("déplacée ou incomplète : le texte connu est gardé", async () => {
    const { pages, refresh, row } = await setupPage();
    const before = row();
    pages[URL_A] = { body: page("Sous-agents", ARTICLE), finalUrl: "https://exemple.org/a" };
    expect(await refresh()).toMatchObject({ status: "error", message: expect.stringContaining("déménagé") });
    pages[URL_A] = { body: page("Cookies", PARA) };
    expect(await refresh()).toMatchObject({ status: "error", message: expect.stringContaining("incomplète") });
    expect(row()).toEqual(before);
  });
});
