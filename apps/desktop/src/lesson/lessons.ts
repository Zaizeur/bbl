import type { Provider } from "@bbl/contracts";
import type { Db, HandlerResult, TaskQueue } from "../queue/task-queue";
import { readDiagnostic } from "../quiz/diagnostic";
import { resolveRoute, type AgentSettings } from "../settings/agent-settings";
import { runAuthor } from "./author";
import { followCards } from "../review/follow";
import { isReplaceable, parseCourse, planUpdate, type Changes } from "./changes";
import { Course, type Proof } from "./course";
import { appendParts, maxParts, narrowDossier, retireFigures } from "./extend";
import { readImpact, type Impact } from "./impact";
import { isBlockedQuote, isUsable, loadDossier, usableClaims, type Dossier } from "./dossier";
import { AUTHOR_COURSE_PROMPT_VERSION } from "./prompt";
import { runVerifier } from "./verify";

export interface SkillChoice {
  id: string;
  title: string;
  hasCourse: boolean;
}

export interface LessonState {
  dossier: Dossier;
  course: Course | null;
  /** Cours reçu d'une compétence fusionnée : à réécrire, il ne couvre pas la compétence élargie. */
  stale: boolean;
  /** Ce que ses sources ont changé depuis l'écriture ; null si rien n'a bougé. */
  changes: (Changes & { impact: Impact }) | null;
  pending: boolean;
  /** Pause de l'abonnement ou dernière panne, à afficher. */
  notice: string | null;
  /** Titres des parties que le diagnostic a montrées déjà sues. */
  known: string[];
}

/** Ce que l'écran Leçon voit. */
export interface Lessons {
  skills(): Promise<SkillChoice[]>;
  load(skillId: string): Promise<LessonState | null>;
  /** Met un cours en file ; sans effet s'il y est déjà. */
  request(skillId: string): Promise<void>;
  /** Remplace les passages dépassés dans le cours en place : le quiz, la vidéo et la progression restent. Aucun appel à Claude. */
  update(skillId: string): Promise<void>;
  /** Fait écrire par Claude une partie sur les points nouveaux et les schémas dépassés, ajoutée au cours en place. */
  extend(skillId: string): Promise<void>;
  /** Garde le cours sans ses nouveautés : elles ne sont plus signalées. */
  dismiss(skillId: string): Promise<void>;
  subscribe(listener: () => void): () => void;
}

export interface LessonsDeps {
  db: Db;
  provider: Provider;
  queue: Pick<TaskQueue, "on" | "enqueue">;
  settings(): AgentSettings;
  newId(): string;
  kick(): Promise<void>;
  /** Annonce de pause de l'abonnement, ou null. */
  paused(): string | null;
  subscribe(listener: () => void): () => void;
  /** Prévient les écrans d'un changement qui ne passe pas par la file. */
  changed(): void;
}

interface Payload {
  skillId: string;
  /** Choisi à la demande : une tâche rejouée reconnaît son cours, même renuméroté par une fusion de compétences. */
  lessonId: string;
  /** Présent pour compléter un cours en place plutôt qu'en écrire un : l'identifiant de ce cours. */
  extends?: string;
  /** Cours déjà payé dont la relecture reste à faire : gardé dans la tâche, l'app peut fermer. */
  draft?: Draft;
}

interface Draft {
  course: Course;
  claimIds: string[];
  model: string;
  promptVersion: string;
  /** Compétence pour laquelle il a été écrit : une fusion peut déplacer la tâche. */
  skillId: string;
}

/** Une preuve du passage ou du schéma n'est plus sûre (contestée, obsolète, écartée, ou de source supprimée ou retirée de la compétence). */
export function isUnsafe(p: Proof, d: Dossier): boolean {
  const usable = new Set(d.claims.filter(isUsable).map((c) => c.id));
  const { quote } = p;
  return p.claimIds.some((id) => !usable.has(id))
    || (quote !== null && (!d.items.some((i) => i.id === quote.itemId) || isBlockedQuote(quote.text, d)));
}

/** Une partie entièrement remplacée perd son analogie : elle illustrait l'ancien savoir. */
export const showsAnalogy = (c: Course["concept"][number], d: Dossier): boolean =>
  c.analogy !== null && c.passages.some((p) => !isUnsafe(p, d) && !p.was);

/** Branche la tâche « lesson » sur la file et rend l'accès de l'écran aux cours. */
export function createLessons(deps: LessonsDeps): Lessons {
  const { db } = deps;
  const failures = new Map<string, string>();
  const requesting = new Set<string>();

  /** Échec définitif : relancer donnerait le même résultat et coûterait un appel. */
  const giveUp = (skillId: string, message: string): HandlerResult => {
    failures.set(skillId, message);
    return { status: "done" };
  };

  const latest = async (skillId: string) => {
    const [row] = await db.all<{ id: string; course: string; claimIds: string; promptVersion: string; stale: number }>(
      "SELECT id, course, claim_ids AS claimIds, prompt_version AS promptVersion, stale FROM lesson WHERE skill_id = ? AND course IS NOT NULL ORDER BY version DESC LIMIT 1", [skillId]);
    const course = parseCourse(row?.course ?? null);
    return row && course ? { id: row.id, course, seen: JSON.parse(row.claimIds) as string[], promptVersion: row.promptVersion, stale: row.stale === 1 } : null;
  };
  const toTeach = (plan: Changes) => [...new Set([...plan.fresh, ...plan.redraw].map((f) => f.id))];

  const write = async ({ skillId, lessonId, extends: target, draft: saved }: Payload): Promise<HandlerResult> => {
    // Tâche rejouée après une coupure : le cours est déjà là.
    if ((await db.all("SELECT 1 FROM lesson WHERE id = ?", [lessonId])).length > 0) return { status: "done" };
    /** Dossier à enseigner : entier, ou réduit aux points à ajouter. Null s'il n'y a plus rien à faire. */
    const load = async (): Promise<Dossier | null> => {
      const dossier = await loadDossier(db, skillId);
      if (!target || !dossier) return dossier;
      // Cours réécrit, fusionné, déjà complété ou points ignorés entre-temps : rien à payer.
      const lesson = await latest(skillId);
      if (!lesson || lesson.stale || lesson.id !== target) return null;
      const ids = toTeach(await planUpdate(db, dossier, lesson.course, lesson.seen, lesson.promptVersion));
      return ids.length > 0 ? narrowDossier(dossier, ids) : null;
    };
    let draft = saved && Course.safeParse(saved.course).success ? saved : null;
    if (!draft) {
      const dossier = await load();
      if (!dossier) return { status: "done" };
      if (usableClaims(dossier).length === 0) return giveUp(skillId, "Aucune affirmation sûre à enseigner pour cette compétence.");
      const route = resolveRoute(deps.settings(), "author");
      if (!route.enabled) return giveUp(skillId, "L'Auteur est désactivé dans les réglages.");

      const res = await runAuthor(dossier, { provider: deps.provider, route, ...(target && { maxParts: maxParts(dossier) }) });
      if (!res.ok) {
        if (res.error === "rate_limited") return { status: "rate_limited", resumeAt: res.resumeAt };
        if (res.error !== "cli_error") return giveUp(skillId, res.message);
        return { status: "failed", message: res.message };
      }
      draft = { course: res.course, model: res.model, // Un ajout ne note que ce que l'Auteur a reçu : au-delà du plafond, le reste est proposé au clic suivant.
        claimIds: (target ? usableClaims(dossier) : dossier.claims.filter(isUsable)).map((c) => c.id), promptVersion: AUTHOR_COURSE_PROMPT_VERSION, skillId };
      // Avant la relecture : une pause d'abonnement ou une fermeture ne fait pas repayer l'écriture.
      await db.run("UPDATE task_queue SET payload = json_set(payload, '$.draft', json(?)) WHERE kind = 'lesson' AND json_extract(payload, '$.lessonId') = ?",
        [JSON.stringify(draft), lessonId]);
    }

    let { course } = draft;
    const route = resolveRoute(deps.settings(), "pedagogy_verifier");
    if (route.enabled) {
      // Relu avec les statuts du moment : une affirmation a pu être contestée pendant une pause.
      const dossier = await load();
      // Compétence supprimée pendant l'écriture : ni relecture à payer, ni cours à enregistrer.
      if (!dossier) return { status: "done" };
      const checked = await runVerifier(course, dossier, { provider: deps.provider, route });
      if (checked.ok) {
        if (checked.refusal) return giveUp(skillId, checked.refusal);
        course = checked.course;
      } else if (checked.error === "rate_limited" || checked.error === "cancelled") {
        return checked.error === "rate_limited" ? { status: "rate_limited", resumeAt: checked.resumeAt } : { status: "failed", message: checked.message };
      }
      // Toute autre panne : le cours déjà payé est gardé, et annoncé comme non relu.
    }
    if (target) {
      // Relu au dernier moment : des passages ont pu être remplacés pendant l'écriture.
      const [lesson, dossier] = [await latest(skillId), await loadDossier(db, skillId)];
      if (lesson && dossier && !lesson.stale && lesson.id === target) {
        const plan = await planUpdate(db, dossier, lesson.course, lesson.seen, lesson.promptVersion);
        // Coupée juste après l'enregistrement, ou points ignorés entre-temps : la partie n'est pas ajoutée une seconde fois.
        const written = draft.claimIds;
        if (!toTeach(plan).some((id) => written.includes(id))) return { status: "done" };
        await db.run("UPDATE lesson SET course = ?, claim_ids = ? WHERE id = ?",
          [JSON.stringify(appendParts(lesson.course, course, dossier, new Date().toISOString())), JSON.stringify([...new Set([...plan.seen, ...written])]), target]);
      }
    } else await db.run(
      `INSERT INTO lesson (id, skill_id, version, course, claim_ids, prompt_version, model, stale)
       VALUES (?, ?, (SELECT COALESCE(MAX(version), 0) + 1 FROM lesson WHERE skill_id = ?), ?, ?, ?, ?, ?)`,
      [lessonId, skillId, skillId, JSON.stringify(course), JSON.stringify(draft.claimIds), draft.promptVersion, draft.model,
        // Écrit pour une compétence fusionnée depuis : il ne couvre pas la compétence élargie.
        draft.skillId === skillId ? 0 : 1]);
    const now = await loadDossier(db, skillId);
    if (now) await followCards(db, now);
    // Enregistré : la tâche n'a plus à porter le texte.
    await db.run("UPDATE task_queue SET payload = json_remove(payload, '$.draft') WHERE kind = 'lesson' AND json_extract(payload, '$.lessonId') = ?", [lessonId]);
    failures.delete(skillId);
    return { status: "done" };
  };

  deps.queue.on("lesson", async (payload): Promise<HandlerResult> => {
    const task = payload as Payload;
    // La file ne garde pas la cause d'un échec : on la retient ici pour l'afficher.
    const result = await write(task).catch((e: unknown): HandlerResult => ({ status: "failed", message: String(e) }));
    if (result.status === "failed") failures.set(task.skillId, result.message);
    return result;
  });

  const isPending = async (skillId: string) =>
    (await db.all<{ payload: string }>("SELECT payload FROM task_queue WHERE kind = 'lesson' AND status IN ('queued','running','paused')", []))
      .some((t) => (JSON.parse(t.payload) as Payload).skillId === skillId);

  /** Un double clic ne doit rien faire deux fois. */
  const once = async (skillId: string, action: () => Promise<void>) => {
    if (requesting.has(skillId)) return;
    requesting.add(skillId);
    await action().finally(() => requesting.delete(skillId));
  };

  return {
    subscribe: deps.subscribe,
    skills: async () =>
      (await db.all<{ id: string; title: string; courses: number }>(
        `SELECT s.id, s.title, (SELECT COUNT(*) FROM lesson l WHERE l.skill_id = s.id AND l.course IS NOT NULL) AS courses
         FROM skill s ORDER BY s.title`, [])).map((s) => ({ id: s.id, title: s.title, hasCourse: s.courses > 0 })),
    load: async (skillId) => {
      const dossier = await loadDossier(db, skillId);
      if (!dossier) return null;
      const lesson = await latest(skillId);
      const plan = lesson && (await planUpdate(db, dossier, lesson.course, lesson.seen, lesson.promptVersion));
      const pending = await isPending(skillId);
      const diagnostic = await readDiagnostic(db, skillId);
      return {
        dossier, course: lesson?.course ?? null, pending, stale: lesson?.stale ?? false,
        known: lesson && diagnostic?.lessonId === lesson.id ? diagnostic.known : [],
        changes: plan && plan.touched.length + plan.fresh.length + plan.cards > 0
          ? { touched: plan.touched, fresh: plan.fresh, redraw: plan.redraw, cards: plan.cards, impact: await readImpact(db, dossier, lesson!.id) }
          : null,
        notice: pending ? deps.paused() : (failures.get(skillId) ?? null),
      };
    },
    request: (skillId) => once(skillId, async () => {
      if (await isPending(skillId)) return;
      failures.delete(skillId);
      await deps.queue.enqueue("lesson", { skillId, lessonId: deps.newId() } satisfies Payload);
      void deps.kick();
    }),
    update: (skillId) => once(skillId, async () => {
      const lesson = await latest(skillId);
      const dossier = await loadDossier(db, skillId);
      if (!lesson || lesson.stale || !dossier || (await isPending(skillId))) return;
      const plan = await planUpdate(db, dossier, lesson.course, lesson.seen, lesson.promptVersion);
      await followCards(db, dossier);
      if (plan.touched.some(isReplaceable)) {
        await db.run("UPDATE lesson SET course = ?, claim_ids = ? WHERE id = ?", [JSON.stringify(plan.course), JSON.stringify(plan.seen), lesson.id]);
      }
      deps.changed();
    }),
    extend: (skillId) => once(skillId, async () => {
      const lesson = await latest(skillId);
      if (!lesson || lesson.stale || (await isPending(skillId))) return;
      failures.delete(skillId);
      await deps.queue.enqueue("lesson", { skillId, lessonId: deps.newId(), extends: lesson.id } satisfies Payload);
      void deps.kick();
    }),
    dismiss: (skillId) => once(skillId, async () => {
      const lesson = await latest(skillId);
      const dossier = await loadDossier(db, skillId);
      if (!lesson || !dossier) return;
      const { fresh, seen } = await planUpdate(db, dossier, lesson.course, lesson.seen, lesson.promptVersion);
      await db.run("UPDATE lesson SET course = ?, claim_ids = ? WHERE id = ?", [JSON.stringify(retireFigures(lesson.course, dossier)), JSON.stringify([...seen, ...fresh.map((f) => f.id)]), lesson.id]);
      deps.changed();
    }),
  };
}
