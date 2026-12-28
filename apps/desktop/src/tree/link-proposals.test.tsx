import type { LinkProposal, LinkProposals } from "@bbl/import";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { createLinkFinder } from "./link-finder";
import type { Tree } from "./tree-data";
import { TreeView } from "./TreeView";

afterEach(cleanup);

const skill = (id: string, title: string) => ({ id, title, typology: "evals", summary: null, diode: "grey" as const });
const need: LinkProposal = { fromId: "a", toId: "b", type: "prerequisite", why: "Beta part de Alpha." };
const near: LinkProposal = { fromId: "b", toId: "c", type: "neighbor", why: "Deux façons de faire." };
const done = (...proposals: LinkProposal[]): LinkProposals => ({ status: "done", proposals });

function setup(propose: () => Promise<LinkProposals>) {
  const tree: Tree = { demo: false, edges: [], skills: [skill("a", "Alpha"), skill("b", "Beta"), skill("c", "Gamma")] };
  const link = vi.fn(async (self: string, other: string, relation: string | null) => {
    if (!relation) return void (tree.edges = []);
    tree.edges = [...tree.edges, relation === "neighbor" ? { fromId: self, toId: other, type: "neighbor" } : { fromId: other, toId: self, type: "prerequisite" }];
  });
  const refuse = vi.fn(async () => {});
  const finder = createLinkFinder(propose, refuse);
  const show = () => render(<TreeView load={async () => ({ ...tree })} Graph={() => null} finder={finder} edit={{ retire: async () => {}, merge: async () => {}, link }} />);
  return { tree, link, refuse, show };
}
const panel = () => screen.findByRole("region", { name: "Liens proposés" });

test("rien sans clic ; ajouter pose le lien dans le bon sens, ignorer retient le refus", async () => {
  const propose = vi.fn(async () => done(need, near));
  const { link, refuse, show } = setup(propose);
  show();
  const p = within(await panel());
  expect(propose).not.toHaveBeenCalled();
  fireEvent.click(p.getByRole("button", { name: "Proposer les liens manquants" }));
  expect((await p.findAllByRole("listitem")).map((li) => li.querySelector("p")!.textContent)).toEqual(["Alpha à savoir avant Beta", "Beta voisine de Gamma"]);
  expect(link).not.toHaveBeenCalled();
  fireEvent.click(p.getByRole("button", { name: "Ajouter le lien entre Alpha et Beta" }));
  await vi.waitFor(() => expect(p.getAllByRole("listitem")).toHaveLength(1));
  expect(link.mock.calls).toEqual([["b", "a", "needed_first", false]]);
  fireEvent.click(p.getByRole("button", { name: "Ignorer le lien entre Beta et Gamma" }));
  await p.findByText("Aucun lien à proposer.");
  expect(refuse.mock.calls).toEqual([["b", "c"]]);
  expect(link).toHaveBeenCalledTimes(1);
});

test("un refus non enregistré garde la proposition et le dit", async () => {
  const { refuse, show } = setup(async () => done(near));
  refuse.mockRejectedValueOnce(new Error("base occupée"));
  show();
  const p = within(await panel());
  fireEvent.click(p.getByRole("button", { name: "Proposer les liens manquants" }));
  fireEvent.click(await p.findByRole("button", { name: /^Ignorer/ }));
  expect((await p.findByRole("alert")).textContent).toBe("base occupée");
  expect(p.getAllByRole("listitem")).toHaveLength(1);
});

test("ajouter une proposition puis retirer le lien ne la fait pas réapparaître", async () => {
  const { show } = setup(async () => done(need));
  show();
  const p = within(await panel());
  fireEvent.click(p.getByRole("button", { name: "Proposer les liens manquants" }));
  fireEvent.click(await p.findByRole("button", { name: /^Ajouter/ }));
  await p.findByText("Aucun lien à proposer.");
  fireEvent.click(within(screen.getByRole("region", { name: "Liste des compétences" })).getByRole("button", { name: /Beta/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Retirer le lien avec Alpha" }));
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Retirer le lien avec Alpha" })).toBeNull());
  expect(p.queryAllByRole("listitem")).toHaveLength(0);
});

test("changer d'écran pendant la recherche ne perd ni ne refait l'appel", async () => {
  let answer!: (r: LinkProposals) => void;
  const propose = vi.fn(() => new Promise<LinkProposals>((resolve) => (answer = resolve)));
  const { show } = setup(propose);
  const first = show();
  fireEvent.click(within(await panel()).getByRole("button", { name: "Proposer les liens manquants" }));
  first.unmount();
  show();
  const p = within(await panel());
  await p.findByText(/Claude cherche/);
  answer(done(need));
  expect(await p.findAllByRole("listitem")).toHaveLength(1);
  expect(propose).toHaveBeenCalledTimes(1);
});

test("« Tout ajouter » continue après un refus et le signale", async () => {
  const { link, show } = setup(async () => done(need, near));
  link.mockRejectedValueOnce(new Error("cela ferait une boucle."));
  show();
  const p = within(await panel());
  fireEvent.click(p.getByRole("button", { name: "Proposer les liens manquants" }));
  fireEvent.click(await p.findByRole("button", { name: "Tout ajouter" }));
  expect((await p.findByRole("alert")).textContent).toBe("« Alpha » et « Beta » : cela ferait une boucle.");
  expect(p.getAllByRole("listitem")).toHaveLength(1);
});

test("une compétence ajoutée par un import pendant que l'écran est ouvert compte dans les propositions", async () => {
  const { tree, show } = setup(async () => {
    tree.skills = [...tree.skills, skill("d", "Delta")];
    return done({ ...need, toId: "d" });
  });
  show();
  const p = within(await panel());
  fireEvent.click(p.getByRole("button", { name: "Proposer les liens manquants" }));
  expect((await p.findByRole("listitem")).textContent).toContain("Alpha à savoir avant Delta");
});

test("dit pourquoi Claude n'a pas répondu", async () => {
  const answers: LinkProposals[] = [{ status: "disabled" }, { status: "rate_limited" }];
  const { show } = setup(async () => answers.shift() ?? Promise.reject(new Error("panne")));
  show();
  const p = within(await panel());
  for (const expected of [/désactivé/, /Limite d’abonnement/, /panne/]) {
    fireEvent.click(p.getByRole("button", { name: "Proposer les liens manquants" }));
    await vi.waitFor(() => expect(p.getByRole("alert").textContent).toMatch(expected));
  }
});
