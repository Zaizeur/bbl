import type { Tree, TreeSkill } from "./tree-data";

/** Un cours peut en être tiré et elle est encore d'actualité. */
export const isTeachable = (tree: Tree, s: TreeSkill) =>
  Boolean(s.learnable) && s.diode !== "red" && !tree.edges.some((e) => e.type === "replaces" && e.toId === s.id);

export const prerequisites = (tree: Tree, id: string): TreeSkill[] =>
  tree.skills.filter((s) => tree.edges.some((e) => e.type === "prerequisite" && e.toId === id && e.fromId === s.id));

/**
 * Ce qu'il reste à acquérir avant `id`, dans l'ordre où l'apprendre.
 * Un prérequis qu'on ne peut pas apprendre ne bloque rien.
 */
export function pathTo(tree: Tree, id: string): TreeSkill[] {
  const seen = new Set([id]);
  const out: TreeSkill[] = [];
  const visit = (of: string) => {
    for (const s of prerequisites(tree, of)) {
      if (seen.has(s.id) || s.acquired) continue;
      seen.add(s.id);
      // Même sans cours possible, ce qu'elle demande reste à apprendre.
      visit(s.id);
      if (isTeachable(tree, s)) out.push(s);
    }
  };
  visit(id);
  return out;
}
