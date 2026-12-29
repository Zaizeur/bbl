import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { JSDOM } from "jsdom";
import { describe, expect, test } from "vitest";
import { canonicalUrl, detectFormat, importSource, sqlImportRepo, type ImportDeps, type ImportInput } from "./index";

const migration = ["001_init", "002_relevance_reason", "006_item_part"]
  .map((f) => readFileSync(new URL(`../../contracts/migrations/${f}.sql`, import.meta.url), "utf8")).join("\n");

function setup(pages: Record<string, unknown> = {}) {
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
      const page = pages[url];
      if (page === undefined) throw new Error("hors ligne");
      if (typeof page === "number") return { status: page, body: "", finalUrl: url };
      return { status: 200, body: JSON.stringify(page), finalUrl: url };
    },
    parseHtml: (html) => new JSDOM(html).window.document,
    extractPdf: async () => null,
    now: () => "2026-12-23T12:00:00.000Z",
    newId: () => `id${++n}`,
  };
  const run = (input: ImportInput) => importSource(input, deps);
  const url = (u: string) => run({ kind: "url", url: u });
  const source = (id: string) => db.prepare("SELECT * FROM source WHERE id = ?").get(id) as Record<string, unknown>;
  return { run, url, source, fetched };
}

const API = "https://api.github.com/repos/anthropics/outil";
const README = "# Outil\n\n[![CI](https://x/badge.svg)](https://x/ci)\n<!-- caché -->\n<p align=\"center\">Un outil pour piloter des agents, écrit en français.</p>\n`Vec<String>`";
const repoPages = {
  [API]: { full_name: "anthropics/outil", html_url: "https://github.com/anthropics/outil", description: "Outil d'agents", owner: { login: "anthropics" } },
  [`${API}/readme`]: { path: "README.md", content: Buffer.from(README).toString("base64") },
  [`${API}/commits?per_page=1&path=README.md`]: [{ commit: { committer: { date: "2026-12-01T08:00:00Z" } } }],
};

const TWEET = "https://x.com/ada/status/123";
const OEMBED = `https://publish.x.com/oembed?omit_script=true&dnt=true&lang=en&url=${encodeURIComponent(TWEET)}`;
const tweet = (p: string) => ({
  author_name: "Ada",
  html: `<blockquote class="twitter-tweet"><p lang="fr" dir="ltr">${p}</p>&mdash; Ada (@ada) <a href="${TWEET}">December 3, 2026</a></blockquote>`,
});

describe("adresses", () => {
  test("une seule adresse par vidéo et par post", () => {
    for (const u of ["https://youtu.be/abc?si=z&t=30", "https://m.youtube.com/watch?v=abc&list=1", "https://youtube.com/shorts/abc"]) {
      expect(canonicalUrl(u)).toBe("https://youtube.com/watch?v=abc");
    }
    expect(canonicalUrl("https://mobile.twitter.com/ada/status/123/photo/1?s=20&t=x")).toBe(TWEET);
    expect(detectFormat("https://github.com/features/actions")).toBe("article");
  });
});

describe("GitHub", () => {
  test("dépôt : README lisible, date du README, éditeur officiel reconnu", async () => {
    const { url, source } = setup(repoPages);
    const r = await url("https://github.com/anthropics/outil.git");
    if (r.status !== "imported") throw new Error(JSON.stringify(r));
    expect(r.item).toMatchObject({ canonicalUrl: "https://github.com/anthropics/outil", title: "anthropics/outil", publishedAt: "2026-12-01T08:00:00.000Z" });
    expect(r.item.text).toContain("Un outil pour piloter des agents, écrit en français.");
    expect(r.item.text).toContain("Vec<String>");
    expect(r.item.text).not.toMatch(/badge|caché|<p/);
    expect(source(r.item.sourceId).trust_level).toBe("A");
    expect((await url("https://github.com/anthropics/outil")).status).toBe("already_imported");
  });

  test("dépôt : les cases d'un tableau HTML du README ne sont pas collées", async () => {
    const content = Buffer.from(`${README}\n<table><tr><td>Prix</td>\n<td>4 $</td></tr></table>`).toString("base64");
    const { url } = setup({ ...repoPages, [`${API}/readme`]: { path: "README.md", content } });
    const r = await url("https://github.com/anthropics/outil");
    expect(r.status === "imported" && r.item.text).toMatch(/Prix \|\s4 \$/);
  });

  test("date du README illisible : le dépôt s'importe sans date", async () => {
    const { url } = setup({ ...repoPages, [`${API}/commits?per_page=1&path=README.md`]: { message: "?" } });
    expect(await url("https://github.com/anthropics/outil")).toMatchObject({ status: "imported", item: { publishedAt: null } });
  });
  test("dépôt relu : une date manquée une fois revient au changement suivant du README", async () => {
    const pages: Record<string, unknown> = { ...repoPages };
    const { url, run } = setup(pages);
    await url("https://github.com/anthropics/outil");
    const change = (line: string, date: string | null) => {
      pages[`${API}/readme`] = { path: "README.md", content: Buffer.from(`${README}\n${line}`).toString("base64") };
      pages[`${API}/commits?per_page=1&path=README.md`] = date ? [{ commit: { committer: { date } } }] : 403;
      return run({ kind: "url", url: "https://github.com/anthropics/outil", refresh: true });
    };
    expect(await change("Nouvelle option une.", null)).toMatchObject({ status: "replaced", item: { publishedAt: null } });
    expect(await change("Nouvelle option deux.", "2026-12-26T08:00:00Z")).toMatchObject({ status: "replaced", item: { publishedAt: "2026-12-26T08:00:00.000Z" } });
  });


  test("notes d'une version", async () => {
    const { url } = setup({
      [`${API}/releases/tags/v2.0`]: { html_url: "https://github.com/anthropics/outil/releases/tag/v2.0", name: "v2.0",
        body: "Ajoute les sous-agents en arrière-plan.", published_at: "2026-12-10T00:00:00Z", author: { login: "ada" } },
    });
    const r = await url("https://github.com/anthropics/outil/releases/tag/v2.0");
    expect(r).toMatchObject({ status: "imported", item: { title: "anthropics/outil v2.0", publishedAt: "2026-12-10T00:00:00.000Z" } });
  });

  test("issues refusées sans réseau ; limite et dépôt absent expliqués", async () => {
    const issue = setup();
    expect(await issue.url("https://github.com/anthropics/outil/issues/1")).toMatchObject({ status: "unsupported", format: "github" });
    expect(issue.fetched).toEqual([]);
    expect(await setup({ [API]: 403 }).url("https://github.com/anthropics/outil")).toMatchObject({ message: expect.stringContaining("60 par heure") });
    expect(await setup({ [API]: 404 }).url("https://github.com/anthropics/outil")).toMatchObject({ message: expect.stringContaining("introuvable") });
    expect(await setup().url("https://github.com/anthropics/outil")).toMatchObject({ message: expect.stringMatching(/^Page injoignable/) });
  });
});

describe("X", () => {
  test("post court importé par oEmbed, avec auteur et date", async () => {
    const { url } = setup({ [OEMBED]: tweet("Les hooks sont là.<br>Essayez-les dès aujourd'hui.") });
    const r = await url("https://twitter.com/ada/status/123?s=20");
    expect(r).toMatchObject({ status: "imported", item: {
      canonicalUrl: TWEET, author: "Ada", publishedAt: "2026-12-03T00:00:00.000Z", text: "Les hooks sont là.\nEssayez-les dès aujourd'hui." } });
  });

  test("post tronqué, presque vide ou indisponible : collage proposé", async () => {
    for (const page of [tweet("Voici un long fil sur les agents… <a>https://t.co/abc</a>"), tweet("<a>https://t.co/abc</a>"), 404]) {
      expect(await setup({ [OEMBED]: page }).url(TWEET)).toMatchObject({ status: "error", message: expect.stringContaining("Colle le lien") });
    }
  });
});

describe("lien suivi d'un texte collé", () => {
  const transcript = "Dans cette vidéo nous montrons comment configurer les sous-agents. ".repeat(4);

  test("YouTube : le lien seul explique le collage, sans réseau", async () => {
    const { url, fetched } = setup();
    expect(await url("https://youtu.be/abc")).toMatchObject({ status: "unsupported", message: expect.stringContaining("transcription") });
    expect(fetched).toEqual([]);
  });

  test("YouTube : titre et auteur par oEmbed, import même s'il échoue", async () => {
    const oembed = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent("https://youtube.com/watch?v=abc")}`;
    const ok = await setup({ [oembed]: { title: "Les sous-agents", author_name: "Anthropic" } })
      .run({ kind: "text", url: "https://youtu.be/abc", text: transcript });
    expect(ok).toMatchObject({ status: "imported", item: { title: "Les sous-agents", author: "Anthropic", canonicalUrl: "https://youtube.com/watch?v=abc" } });
    expect((await setup().run({ kind: "text", url: "https://youtu.be/abc", text: transcript })).status).toBe("imported");
  });

  test("refusé pour toute autre adresse : pas de confiance d'éditeur sur un texte collé", async () => {
    for (const url of ["https://anthropic.com/news/x", "https://youtube.com/@chaine", "https://x.com/ada"]) {
      expect((await setup().run({ kind: "text", url, text: transcript })).status).toBe("error");
    }
  });

  test("deux posts courts presque identiques restent distincts", async () => {
    const { run } = setup();
    const a = await run({ kind: "text", url: TWEET, text: "La version 2.0 est disponible." });
    const b = await run({ kind: "text", url: "https://x.com/ada/status/124", text: "La version 2.0 est disponible !" });
    expect([a.status, b.status]).toEqual(["imported", "imported"]);
  });
});

describe("personnes du catalogue", () => {
  const post = "Les hooks sont là, essayez-les dès aujourd'hui.";
  const by = (handle: string) => ({ ...tweet(post), author_url: `https://twitter.com/${handle}` });

  test("un post est crédible selon l'auteur que X donne, pas selon le compte écrit dans le lien", async () => {
    const real = setup({ [OEMBED]: by("karpathy") });
    const r = await real.url(TWEET);
    if (r.status !== "imported") throw new Error(JSON.stringify(r));
    expect(real.source(r.item.sourceId)).toMatchObject({ trust_level: "B", url: "bbl:person/andrej-karpathy", product: null });

    const forged = TWEET.replace("/ada/", "/karpathy/");
    const other = setup({ [`https://publish.x.com/oembed?omit_script=true&dnt=true&lang=en&url=${encodeURIComponent(forged)}`]: by("quelquun") });
    const f = await other.url(forged);
    if (f.status !== "imported") throw new Error(JSON.stringify(f));
    expect(other.source(f.item.sourceId).trust_level).toBe("C");
  });

  test("un texte collé sous le lien d'une personne n'est pas crédible", async () => {
    const { run, source } = setup();
    const r = await run({ kind: "text", url: "https://x.com/karpathy/status/9", text: post });
    if (r.status !== "imported") throw new Error(JSON.stringify(r));
    expect(source(r.item.sourceId).trust_level).toBe("C");
  });

  test("un fil complet collé sur un post crédible perd ce niveau", async () => {
    const { url, run, source } = setup({ [OEMBED]: by("karpathy") });
    await url(TWEET);
    const r = await run({ kind: "text", url: TWEET, text: `${post}\n\nEt une suite collée par l'utilisateur.` });
    if (r.status !== "replaced") throw new Error(JSON.stringify(r));
    expect(source(r.item.sourceId).trust_level).toBe("C");
  });

  test("le README d'un fork n'est pas le texte de la personne qui l'a forké", async () => {
    for (const [fork, trust] of [[true, "C"], [false, "B"]] as const) {
      const api = "https://api.github.com/repos/simonw/outil";
      const { url, source } = setup({
        [api]: { full_name: "simonw/outil", html_url: "https://github.com/simonw/outil", description: "Un outil pour piloter des agents.", fork },
        [`${api}/readme`]: 404,
      });
      const r = await url("https://github.com/simonw/outil");
      if (r.status !== "imported") throw new Error(JSON.stringify(r));
      expect(source(r.item.sourceId).trust_level).toBe(trust);
    }
  });
});
