import { computeDiode, type ClaimStatus, type Diode, type SkillEdge } from "@bbl/contracts";
import { DEMO_EDGES, DEMO_SKILLS, TYPOLOGIES } from "@bbl/demo";
import type { Db } from "../queue/task-queue";

export interface TreeSkill {
  id: string;
  title: string;
  typology: string;
  summary: string | null;
  diode: Diode;
}

export interface Tree {
  skills: TreeSkill[];
  edges: SkillEdge[];
  /** Vrai quand la base ne contient encore aucune compétence. */
  demo: boolean;
}

export const typologyMeta = (id: string): { label: string; color: string } =>
  (TYPOLOGIES as Record<string, { label: string; color: string }>)[id] ?? { label: id, color: "#94A3B8" };

/** Arbre d'exemple, construit en mémoire : rien n'est écrit dans la base de l'utilisateur. */
export function demoTree(): Tree {
  return {
    demo: true,
    skills: DEMO_SKILLS.map(([slug, title, typology, diode]) => ({
      id: slug, title, typology, diode, summary: `Compétence de démonstration : ${title}.`,
    })),
    edges: DEMO_EDGES.map(([fromId, toId, type]) => ({ fromId, toId, type })),
  };
}

export async function loadTree(db: Db, now: Date = new Date()): Promise<Tree> {
  const skills = await db.all<{ id: string; title: string; typology: string; summary: string | null }>(
    "SELECT id, title, typology, summary FROM skill ORDER BY title", []);
  if (skills.length === 0) return demoTree();

  const [edges, mastery, claims, cards] = await Promise.all([
    db.all<SkillEdge>("SELECT from_id AS fromId, to_id AS toId, type FROM skill_edge", []),
    db.all<{ skillId: string; startedAt: string | null; quizPassedAt: string | null; projectValidatedAt: string | null }>(
      "SELECT skill_id AS skillId, started_at AS startedAt, quiz_passed_at AS quizPassedAt, project_validated_at AS projectValidatedAt FROM mastery", []),
    db.all<{ skillId: string; status: ClaimStatus; weight: number }>(
      "SELECT sc.skill_id AS skillId, c.status, sc.weight FROM skill_claim sc JOIN claim c ON c.id = sc.claim_id WHERE c.status <> 'rejected'", []),
    db.all<{ skillId: string; dueAt: string }>("SELECT skill_id AS skillId, MIN(due_at) AS dueAt FROM review_card GROUP BY skill_id", []),
  ]);
  const masteryOf = new Map(mastery.map((m) => [m.skillId, m]));
  const dueOf = new Map(cards.map((c) => [c.skillId, c.dueAt]));
  const claimsOf = new Map<string, { status: ClaimStatus; weight: number }[]>();
  for (const c of claims) claimsOf.set(c.skillId, [...(claimsOf.get(c.skillId) ?? []), c]);

  return {
    demo: false,
    edges,
    skills: skills.map((s) => {
      const due = dueOf.get(s.id);
      return {
        ...s,
        diode: computeDiode({
          mastery: masteryOf.get(s.id) ?? null,
          claims: claimsOf.get(s.id) ?? [],
          // due_at est l'instant où le rappel FSRS tombe à 90 % (mastery/schedule) : carte échue = sous 90 %.
          retrievability: due === undefined ? null : Date.parse(due) <= now.getTime() ? 0 : 1,
        }),
      };
    }),
  };
}
