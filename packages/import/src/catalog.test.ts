import { expect, test } from "vitest";
import { isOwnProduct, PUBLISHERS, publisherFor } from "./catalog";

const name = (url: string) => publisherFor(url)?.name ?? null;

test.each([
  ["https://anthropic.com/news/x", "Anthropic"],
  ["https://code.claude.com/docs/en/overview", "Anthropic"],
  ["https://developers.openai.com/blog/intro", "OpenAI"],
  ["https://blog.google/technology/ai/google-gemini-ai", "Google"],
  ["https://dev.meta.ai/llama", "Meta"],
  ["https://blog.modelcontextprotocol.io/posts/x", "MCP"],
  ["https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md", "Anthropic"],
  ["https://github.com/OpenAI/codex/releases/tag/v1", "OpenAI"],
  ["https://huggingface.co/deepseek-ai/DeepSeek-V3", "DeepSeek"],
])("officiel : %s", (url, expected) => expect(name(url)).toBe(expected));

test.each([
  "https://community.openai.com/t/x",
  "https://claude.ai/share/abc",
  "https://anthropic.com.example.org/news",
  "https://deepseek.ai/docs",
  "https://github.com/someone/claude-code",
  "https://github.com/anthropics/claude-code/issues/1",
  "https://github.com/anthropics/claude-code/blob/abc123/README.md",
  "https://huggingface.co/meta-llama/Llama-4/discussions/2",
  "https://huggingface.co/blog/mistralai",
])("pas officiel : %s", (url) => expect(name(url)).toBeNull());

test("un éditeur ne fait autorité que sur ses produits", () => {
  expect(isOwnProduct("Anthropic", "Claude Code")).toBe(true);
  expect(isOwnProduct("OpenAI", "GPT-5.5")).toBe(true);
  expect(isOwnProduct("Google", "Google DeepMind")).toBe(true);
  expect(isOwnProduct("OpenAI", "Claude")).toBe(false);
  expect(isOwnProduct("Meta", "LlamaIndex")).toBe(false);
  expect(isOwnProduct("Anthropic", null)).toBe(false);
  // Un nom de produit seul reste accepté.
  expect(isOwnProduct("Claude", "claude code")).toBe(true);
});

test("chaque page proposée à l'import est reconnue comme officielle de son éditeur", () => {
  for (const p of PUBLISHERS) {
    expect(p.pages.length).toBeGreaterThan(0);
    for (const page of p.pages) expect([page.url, name(page.url)]).toEqual([page.url, p.name]);
  }
});
