import { expect, test } from "vitest";
import { PUBLISHERS, publisherFor } from "./catalog";
import { PEOPLE, personFor, personForHandle } from "./people";

test("chaque fiche est complète, sans doublon de compte ni de site", () => {
  const keys = PEOPLE.flatMap((p) => [p.id, ...(p.sites ?? []), p.github && `gh:${p.github.toLowerCase()}`, p.x && `x:${p.x.toLowerCase()}`]).filter(Boolean);
  expect(new Set(keys).size).toBe(keys.length);
  for (const p of PEOPLE) {
    expect([p.id, Boolean(p.why && p.role && p.proof.startsWith("https://"))]).toEqual([p.id, true]);
    expect([p.id, Boolean(p.sites?.length || p.github || p.x)]).toEqual([p.id, true]);
    if (p.publisher) expect(PUBLISHERS.map((e) => e.name)).toContain(p.publisher);
    // Une personne n'est jamais une source officielle.
    for (const site of p.sites ?? []) expect(publisherFor(`https://${site}/x`)).toBeNull();
  }
});

test.each([
  ["https://simonwillison.net/2026/x", "simon-willison"],
  ["https://www.hamel.dev/blog", "hamel-husain"],
  ["https://github.com/SimonW/llm", "simon-willison"],
])("reconnu : %s", (url, id) => expect(personFor(url)?.id).toBe(id));

test("un hôte ressemblant, un sous-domaine ou un autre compte ne désignent personne", () => {
  for (const url of ["https://simonwillison.net.example.org/x", "https://blog.hamel.dev/x", "https://github.com/quelquun/llm", "https://x.com/simonw/status/1",
    "https://github.com/simonw/llm/issues/1", "https://oneusefulthing.org/p/un-billet/comments"]) {
    expect([url, personFor(url)]).toEqual([url, null]);
  }
  expect(personForHandle("Karpathy")?.id).toBe("andrej-karpathy");
  expect(personForHandle("karpathy_fan")).toBeNull();
});
