import { JSDOM } from "jsdom";
import { expect, test } from "vitest";
import { extractArticle } from "./extract";

const body = `<p>${"Un paragraphe d'article assez long pour être lu en mode lecture. ".repeat(8)}</p>`;
const dateOf = (head: string, around = "") =>
  extractArticle(new JSDOM(`<html><head>${head}</head><body><article><h1>Titre</h1>${around}${body}</article></body></html>`)
    .window.document)!.publishedAt;

const related = '<a href="/index/autre/"><div>Un autre article</div><time datetime="2026-12-22T19:00:00.000Z">Dec 22, 2026</time></a>';

test("la date d'un article lié, d'un menu ou d'une marge n'est pas celle de la page", () => {
  for (const around of [related, '<aside><time datetime="2026-12-22">x</time></aside>', '<nav><time datetime="2026-12-22">x</time></nav>']) {
    expect(dateOf("", around)).toBeNull();
  }
});

test("le <time> de la page compte, même en lien sur lui-même et après un article lié", () => {
  expect(dateOf("", `${related}<a href="/billet/"><time datetime="2025-08-07">7 août 2025</time></a>`))
    .toBe("2025-08-07T00:00:00.000Z");
});

test("le pied de l'article le date, pas celui du site", () => {
  expect(dateOf("", '<footer><time datetime="2025-08-07">x</time></footer>')).toBe("2025-08-07T00:00:00.000Z");
  const site = `<html><body><article><h1>Titre</h1>${body}</article><footer><time datetime="2026-12-22">x</time></footer></body></html>`;
  expect(extractArticle(new JSDOM(site).window.document)!.publishedAt).toBeNull();
});

test("openai.com : la date sous le titre est lue, sans glisser d'un jour, avant les articles liés", () => {
  const hero = '<div data-article-hero-copy-region="meta"><p>August 7, 2025</p></div>';
  expect(dateOf("", hero + related)).toBe("2025-08-07T00:00:00.000Z");
  expect(dateOf("", '<div data-article-hero-copy-region="meta"><p>Product</p></div>')).toBeNull();
});

test("la balise meta reste prioritaire", () => {
  expect(dateOf('<meta property="article:published_time" content="2025-01-02T00:00:00Z">', '<time datetime="2025-08-07">x</time>'))
    .toBe("2025-01-02T00:00:00.000Z");
});
