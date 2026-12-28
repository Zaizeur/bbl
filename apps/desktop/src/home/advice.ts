import { SkillLevel } from "@bbl/contracts";
import { coursesToUpdate } from "../lesson/changes";
import type { Db } from "../queue/task-queue";
import { isTeachable, pathTo, prerequisites } from "../tree/path";
import { typologyMeta, type Tree, type TreeSkill } from "../tree/tree-data";

export interface Step {
  kind: "update" | "finish" | "review" | "start";
  skill: TreeSkill;
  /** Une phrase, affichée telle quelle. */
  reason: string;
}

export interface Interests {
  typologies: string[];
  level: string;
  /** Meilleur score de pertinence des contenus qui enseignent chaque compétence. */
  scores: Map<string, number>;
  /** Passages dépassés que le cours de chaque compétence peut remplacer. */
  updates?: Map<string, number>;
}

const MAX_STEPS = 3;
const plural = (n: number) => (n > 1 ? "s" : "");

/** Une étape de chaque sorte (finir, réviser, commencer), complétée par d'autres à commencer. */
export function advise(tree: Tree, { typologies, level, scores, updates }: Interests): Step[] {
  if (tree.demo) return [];
  const teachable = tree.skills.filter((s) => isTeachable(tree, s));
  const started = (s: TreeSkill) => Boolean(s.startedAt || s.quizPassed || s.projectValidated);

  // D'abord ce qui est devenu faux dans un cours déjà lu ; une seule à la fois, la plus touchée.
  const [wrong, ...rest] = tree.skills.filter((s) => updates?.has(s.id)).sort((a, b) => updates!.get(b.id)! - updates!.get(a.id)!);
  const changed = wrong ? updates!.get(wrong.id)! : 0;
  const update: Step[] = wrong ? [{
    kind: "update",
    skill: wrong,
    reason: `${changed > 1 ? `${changed} passages de son cours sont dépassés` : "Un passage de son cours est dépassé"}`
      + `${rest.length > 0 ? `, et ${rest.length} autre${plural(rest.length)} cours à mettre à jour` : ""} : le remplacement est prêt.`,
  }] : [];

  // La plus avancée d'abord, puis la plus récente.
  const [unfinished] = teachable.filter((s) => started(s) && !s.acquired).sort((a, b) =>
    Number(b.quizPassed || b.projectValidated) - Number(a.quizPassed || a.projectValidated)
    || (b.startedAt ?? "").localeCompare(a.startedAt ?? ""));
  const finish: Step[] = unfinished ? [{
    kind: "finish",
    skill: unfinished,
    reason: unfinished.quizPassed ? "Quiz réussi : il reste le projet à valider."
      : unfinished.projectValidated ? "Projet validé : il reste le quiz à réussir."
      : "Déjà commencée : il reste le quiz et le projet.",
  }] : [];

  const due = tree.skills.filter((s) => s.due).sort((a, b) => b.due! - a.due!);
  const others = due.length - 1;
  const review: Step[] = due[0] ? [{
    kind: "review",
    skill: due[0],
    reason: `${due[0].due} question${plural(due[0].due!)} à revoir avant de l'oublier`
      + `${others > 0 ? `, et ${others} autre${plural(others)} compétence${plural(others)}` : ""} : voir « Révisions dues ».`,
  }] : [];

  const unlocks = (s: TreeSkill) => tree.edges.filter((e) => e.type === "prerequisite" && e.fromId === s.id).length;
  const rank = (l: string | undefined) => (SkillLevel.options as string[]).indexOf(l ?? "");
  const liked = (s: TreeSkill) => typologies.includes(s.typology);
  const score = (s: TreeSkill) => scores.get(s.id) ?? 0;
  const ready = teachable.filter((s) => !started(s) && pathTo(tree, s.id).length === 0).sort((a, b) =>
    Number(liked(b)) - Number(liked(a))
    || score(b) - score(a)
    || Math.abs(rank(a.level) - rank(level)) - Math.abs(rank(b.level) - rank(level))
    || unlocks(b) - unlocks(a)
    || a.title.localeCompare(b.title, "fr"));
  const start = ready.map((s): Step => {
    const before = prerequisites(tree, s.id);
    const first = before.length > 0 && before.every((p) => p.acquired) ? "Ses prérequis sont acquis" : "Rien à apprendre avant";
    const why = liked(s) ? `elle touche à ton intérêt « ${typologyMeta(s.typology).label} »`
      : unlocks(s) > 0 ? `elle ouvre la voie à ${unlocks(s)} autre${plural(unlocks(s))}`
      : score(s) > 0 && score(s) === Math.max(...ready.map(score)) ? "c'est la plus pertinente pour ton profil"
      : null;
    return { kind: "start", skill: s, reason: why ? `${first}, et ${why}.` : `${first}.` };
  });

  return [...update, ...finish, ...review, ...start].slice(0, MAX_STEPS);
}

export async function loadInterests(db: Db): Promise<Interests> {
  const [[profile], scores, updates] = await Promise.all([
    db.all<{ typologies: string; level: string }>("SELECT typologies, level FROM user_profile WHERE id = 1", []),
    db.all<{ skillId: string; score: number | null }>(
      `SELECT sc.skill_id AS skillId, MAX(k.score) AS score FROM skill_claim sc
       JOIN claim c ON c.id = sc.claim_id JOIN knowledge_item k ON k.id = c.item_id
       WHERE c.status IN ('current','to_test') GROUP BY sc.skill_id`, []),
    coursesToUpdate(db),
  ]);
  let typologies: unknown = [];
  try {
    typologies = JSON.parse(profile?.typologies ?? "[]");
  } catch { /* profil illisible : aucun centre d'intérêt */ }
  return {
    typologies: Array.isArray(typologies) ? typologies.map(String) : [],
    level: profile?.level ?? "beginner",
    scores: new Map(scores.map((s) => [s.skillId, s.score ?? 0])),
    updates,
  };
}
