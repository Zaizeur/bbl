import { computeDiode, type ClaimStatus, type Diode, type Mastery, type SkillEdge } from "@bbl/contracts";
import { DEMO_EDGES, DEMO_SKILLS, TYPOLOGIES } from "@bbl/demo";
import { SKILL_CLAIMS } from "../lesson/dossier";
import type { Db } from "../queue/task-queue";
import { liveDueCards } from "../review/review";

export interface TreeSkill {
  id: string;
  title: string;
  typology: string;
  summary: string | null;
  diode: Diode;
  /** Plus aucune affirmation : ses sources ont été supprimées ou écartées. */
  unsourced?: boolean;
  level?: string;
  /** Au moins une affirmation enseignable : un cours peut être écrit. */
  learnable?: boolean;
  /** Quiz réussi et projet validé. */
  acquired?: boolean;
  quizPassed?: boolean;
  projectValidated?: boolean;
  startedAt?: string | null;
  /** Questions qui peuvent être révisées maintenant. */
  due?: number;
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

const acquis = (m: Mastery | null, sourced: boolean): Mastery | null => (m && !sourced ? { ...m, quizPassedAt: null } : m);

export async function loadTree(db: Db, now: Date = new Date()): Promise<Tree> {
  const skills = await db.all<{ id: string; title: string; typology: string; level: string; summary: string | null }>(
    "SELECT id, title, typology, level, summary FROM skill ORDER BY title", []);
  if (skills.length === 0) return demoTree();

  const [edges, mastery, claims, cards, dueNow] = await Promise.all([
    db.all<SkillEdge>("SELECT from_id AS fromId, to_id AS toId, type FROM skill_edge", []),
    db.all<{ skillId: string; startedAt: string | null; quizPassedAt: string | null; projectValidatedAt: string | null }>(
      "SELECT skill_id AS skillId, started_at AS startedAt, quiz_passed_at AS quizPassedAt, project_validated_at AS projectValidatedAt FROM mastery", []),
    db.all<{ skillId: string; status: ClaimStatus; weight: number }>(
      `${SKILL_CLAIMS} SELECT sc.skill_id AS skillId, c.status, sc.weight FROM skill_facts sc JOIN claim c ON c.id = sc.claim_id WHERE c.status <> 'rejected'`, []),
    db.all<{ skillId: string }>("SELECT DISTINCT skill_id AS skillId FROM review_card", []),
    liveDueCards(db, now),
  ]);
  const masteryOf = new Map(mastery.map((m) => [m.skillId, m]));
  const withCards = new Set(cards.map((c) => c.skillId));
  // Une question dont la preuve n'est plus sûre ne sera pas posée : elle ne rend pas la compétence « à réviser ».
  const due = new Set(dueNow.live.map((d) => d.card.skillId));
  const claimsOf = new Map<string, { status: ClaimStatus; weight: number }[]>();
  for (const c of claims) claimsOf.set(c.skillId, [...(claimsOf.get(c.skillId) ?? []), c]);

  return {
    demo: false,
    edges,
    skills: skills.map((s) => {
      const own = claimsOf.get(s.id) ?? [];
      // Sans plus aucune source, rien ne dit que l'acquis est encore juste : « en cours », jusqu'au retour d'une source.
      const m = acquis(masteryOf.get(s.id) ?? null, own.length > 0);
      return {
        ...s,
        unsourced: own.length === 0,
        learnable: own.some((c) => c.status === "current" || c.status === "to_test"),
        acquired: Boolean(m?.quizPassedAt && m.projectValidatedAt),
        quizPassed: Boolean(m?.quizPassedAt),
        projectValidated: Boolean(m?.projectValidatedAt),
        startedAt: m?.startedAt ?? null,
        due: dueNow.live.filter((d) => d.question && d.card.skillId === s.id).length,
        diode: computeDiode({
          mastery: m,
          claims: own,
          // due_at est l'instant où le rappel FSRS tombe à 90 % (mastery/schedule) : carte échue = sous 90 %.
          retrievability: !withCards.has(s.id) ? null : due.has(s.id) ? 0 : 1,
        }),
      };
    }),
  };
}
