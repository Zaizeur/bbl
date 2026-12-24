import { JSDOM } from "jsdom";
import { expect, test } from "vitest";
import { runWatch, WATCH_PER_SOURCE, followedSource, type WatchDeps, type WatchSource } from "./watch";

const RSS = `<rss><channel><title>Blog</title>
  <item><title>Nouveau</title><link>https://exemple.fr/a?utm_source=rss</link><pubDate>Tue, 22 Dec 2026 10:00:00 GMT</pubDate></item>
  <item><title>Trop vieux</title><link>https://exemple.fr/b</link><pubDate>Sun, 01 Nov 2026 10:00:00 GMT</pubDate></item>
  <item><title>Sans date</title><link>https://exemple.fr/c</link></item>
  <item><title>Vidéo</title><link>https://youtube.com/watch?v=x</link><pubDate>Tue, 22 Dec 2026 10:00:00 GMT</pubDate></item>
</channel></rss>`;
const ATOM = `<feed xmlns="http://www.w3.org/2005/Atom">
  <entry><title>Billet</title><link rel="self" href="https://exemple.org/self"/><link rel="alternate" href="/billet"/>
    <published>2026-12-23T09:00:00Z</published></entry>
</feed>`;
const RELEASES = JSON.stringify([
  { html_url: "https://github.com/o/r/releases/tag/v2", name: "v2", published_at: "2026-12-24T08:00:00Z" },
  { html_url: "https://github.com/o/r/releases/tag/v3-rc", name: "v3-rc", prerelease: true, published_at: "2026-12-24T09:00:00Z" },
]);

const source = (id: string, kind: WatchSource["kind"] = "feed"): WatchSource => ({ id, label: id, kind, url: `https://exemple.org/${id}` });

function deps(pages: Record<string, string>, known: string[] = []): WatchDeps {
  return {
    async fetch(url) {
      const body = pages[url.split("/").pop()!];
      return { status: body === undefined ? 500 : 200, body: body ?? "", finalUrl: url };
    },
    parseXml: (xml) => new new JSDOM().window.DOMParser().parseFromString(xml, "application/xml"),
    known: async (url) => known.includes(url),
    now: () => "2026-12-24T12:00:00Z",
  };
}

test("RSS, Atom et versions GitHub : récents, datés, du plus neuf au plus ancien", async () => {
  const r = await runWatch([source("rss"), source("atom"), source("o/r", "releases")], deps({ rss: RSS, atom: ATOM, r: RELEASES }));
  expect(r.errors).toEqual([]);
  expect(r.items.map((i) => [i.title, i.url])).toEqual([
    ["o/r v2", "https://github.com/o/r/releases/tag/v2"],
    ["Billet", "https://exemple.org/billet"],
    ["Nouveau", "https://exemple.fr/a"],
  ]);
});

test("ce qui est déjà importé n'est pas reproposé", async () => {
  const r = await runWatch([source("rss")], deps({ rss: RSS }, ["https://exemple.fr/a"]));
  expect(r.items).toEqual([]);
});

test("une source en panne n'empêche pas les autres", async () => {
  const r = await runWatch([source("rss"), source("absente"), source("html")], deps({ rss: RSS, html: "<html><body/></html>" }));
  expect(r.items).toHaveLength(1);
  expect(r.errors.map((e) => e.source).sort()).toEqual(["absente", "html"]);
});

test("chaque source est plafonnée aux plus récents", async () => {
  const many = Array.from({ length: 20 }, (_, i) =>
    `<item><title>${i}</title><link>https://exemple.fr/${i}</link><pubDate>2026-12-${String(i + 1).padStart(2, "0")}T00:00:00Z</pubDate></item>`);
  // L'entrée la plus récente répétée ne prend qu'une place.
  const r = await runWatch([source("rss")], deps({ rss: `<rss><channel>${many.join("")}${many.at(-1)}</channel></rss>` }));
  expect(r.items).toHaveLength(WATCH_PER_SOURCE);
  expect(r.items[0]!.title).toBe("19");
  expect(r.items.at(-1)!.title).toBe(String(20 - WATCH_PER_SOURCE));
});

test("source ajoutée : un dépôt suit ses versions, le reste est lu comme un flux", () => {
  expect(followedSource("https://www.github.com/o/r.git")).toMatchObject({ id: "o/r", kind: "releases", label: "o/r : versions" });
  expect(followedSource("https://github.com/o/r/releases/tag/v1")).toMatchObject({ id: "o/r", kind: "releases" });
  expect(followedSource("https://github.com/o/r/tree/main").kind).toBe("releases");
  for (const url of ["https://github.com/o/r/releases.atom", "https://github.com/o", "https://github.com/blog/x", "https://exemple.fr/o/r"]) {
    expect(followedSource(url), url).toMatchObject({ kind: "feed", url });
  }
});
