import type { IpcCommands } from "@bbl/contracts";
import { loadDossier, usableClaims, type Dossier } from "../lesson/dossier";
import { isUnsafe, type LessonsDeps } from "../lesson/lessons";
import { markProjectValidated, markStarted, passedSteps } from "../mastery/repo";
import type { HandlerResult } from "../queue/task-queue";
import { resolveRoute } from "../settings/agent-settings";
import type { CheckResult, Files } from "./checks";
import { courseUsage, type Usage } from "./compare";
import { runDesigner } from "./designer";
import { Project, runStep, createdFiles, workPaths, type Measured } from "./project";
import { DESIGNER_PROMPT_VERSION, REVIEWER_PROMPT_VERSION, REVIEWER_SYSTEM_PROMPT } from "./prompt";
import { buildReviewInput, checkReview, ReviewDraft, type Review } from "./review";
import { HELD_FILE, readMetrics, RESULT_PATH, type Bench, type Metrics } from "./bench";
import { BENCHES } from "./testbed";

/** Dossier de travail sur le disque, tenu par Rust (`practice.rs`). */
export interface Workspace {
  create(projectId: string, name: string, files: Files): Promise<string | null>;
  read(projectId: string, paths: string[]): Promise<IpcCommands["practice_read"]["result"]>;
  open(projectId: string): Promise<void>;
}

export interface Run {
  review: Review;
  score: number;
  passed: boolean;
  at: string;
}
/** Une technique mesurée sur le banc commun. */
export interface Comparison {
  projectId: string;
  skillId: string;
  skill: string;
  title: string;
  metrics: Metrics;
  /** Compétence voisine de celle-ci dans l'arbre, ou celle-ci. */
  near: boolean;
  /** Pour celle-ci et ses voisines : ce que leur cours dit de leur usage. */
  usage: Usage | null;
}
/** Une voisine pas encore mesurée sur ce banc. */
export interface Neighbor {
  skillId: string;
  title: string;
  /** Son projet en cours utilise un autre banc : il en faut un nouveau pour comparer. */
  otherBench: boolean;
}

export interface PracticeState {
  projectId: string | null;
  project: Project | null;
  folder: string | null;
  /** Une preuve du projet n'est plus sûre, ou la compétence a été fusionnée : il ne peut plus valider. */
  expired: boolean;
  /** Dernière relecture. */
  run: Run | null;
  /** Étapes déjà franchies : un projet reçu d'une fusion a une relecture réussie sans valider cette compétence. */
  done: { quiz: boolean; project: boolean };
  comparisons: Comparison[];
  /** Proposées une fois cette compétence mesurée. */
  toTry: Neighbor[];
  /** Tâche en file pour cette compétence. */
  pending: "project" | "review" | null;
  /** Au moins une affirmation sûre pour bâtir un projet. */
  teachable: boolean;
  notice: string | null;
}

/** Ce que l'écran Atelier voit. */
export interface Practices {
  skills(): Promise<{ id: string; title: string; hasProject: boolean }[]>;
  load(skillId: string): Promise<PracticeState | null>;
  /** Met un projet en file ; sans effet s'il y est déjà. */
  request(skillId: string): Promise<void>;
  /** Crée le dossier à l'endroit choisi par la personne ; false si elle annule. */
  createFolder(skillId: string): Promise<boolean>;
  openFolder(skillId: string): Promise<void>;
  /** Lit les fichiers et lance les vérifications, étape par étape. Gratuit, rien n'est exécuté. */
  verify(skillId: string): Promise<CheckResult[][]>;
  /** Demande la relecture par Claude, une fois toutes les vérifications passées. */
  requestReview(skillId: string): Promise<void>;
  subscribe(listener: () => void): () => void;
}

export interface PracticesDeps extends LessonsDeps {
  workspace: Workspace;
  now(): string;
}

interface Payload {
  skillId: string;
  projectId: string;
  /** Présent pour une relecture. */
  runId?: string;
}
interface Current {
  id: string;
  skillId: string;
  project: Project;
  stale: boolean;
}

const parseProject = (json: string): Project | null => {
  try {
    return Project.parse(JSON.parse(json));
  } catch {
    return null;
  }
};

/** Branche les tâches « project » et « review » sur la file et rend l'accès de l'écran aux projets. */
export function createPractices(deps: PracticesDeps): Practices {
  const { db, workspace } = deps;
  const failures = new Map<string, string>();
  const busy = new Set<string>();

  /** Un double clic ne doit ni payer deux appels, ni ouvrir deux fenêtres. */
  const once = async <T>(key: string, idle: T, action: () => Promise<T>): Promise<T> => {
    if (busy.has(key)) return idle;
    busy.add(key);
    return action().finally(() => busy.delete(key));
  };

  const current = async (skillId: string): Promise<Current | null> => {
    const [row] = await db.all<{ id: string; project: string; stale: number }>(
      "SELECT id, project, stale FROM practice_project WHERE skill_id = ? ORDER BY stale, created_at DESC, rowid DESC LIMIT 1", [skillId]);
    const project = row ? parseProject(row.project) : null;
    return row && project ? { id: row.id, skillId, project, stale: row.stale === 1 } : null;
  };
  const need = async (skillId: string): Promise<Current> => {
    const c = await current(skillId);
    if (!c) throw new Error("projet introuvable.");
    return c;
  };
  const isExpired = (c: Current, d: Dossier) => c.stale || c.project.steps.some((s) => isUnsafe({ claimIds: s.claimIds, quote: null }, d));

  const pendingOf = async (skillId: string): Promise<PracticeState["pending"]> => {
    const rows = await db.all<{ kind: "project" | "review"; payload: string }>(
      "SELECT kind, payload FROM task_queue WHERE kind IN ('project','review') AND status IN ('queued','running','paused')", []);
    return rows.find((t) => (JSON.parse(t.payload) as Payload).skillId === skillId)?.kind ?? null;
  };

  /** Le « avant » est enregistré et lisible : les règles du banc rejoignent le dossier (sans rien écraser). */
  const releaseRules = async (c: Current, files: Files) => {
    const bench = c.project.testbed ? BENCHES[c.project.testbed] : null;
    const before = files[RESULT_PATH.before];
    if (!bench || before === undefined || "problem" in bench.score(before)) return;
    await workspace.create(c.id, c.project.title, { [HELD_FILE]: bench.files[HELD_FILE]! });
  };

  const readWork = async (c: Current) => {
    const work = await workspace.read(c.id, workPaths(c.project));
    if (!work) return null;
    const files: Files = Object.fromEntries(work.files.flatMap((f) => (f.content === null ? [] : [[f.path, f.content]])));
    const problems = Object.fromEntries(work.files.flatMap((f) => (f.problem ? [[f.path, f.problem]] : [])));
    await releaseRules(c, files);
    return { files, results: c.project.steps.map((s) => runStep(c.project.testbed, s, files, problems)) };
  };

  /** Échec définitif : relancer donnerait le même résultat et coûterait un appel. */
  const giveUp = (skillId: string, message: string): HandlerResult => {
    failures.set(skillId, message);
    return { status: "done" };
  };
  const failed = (skillId: string, res: { error: string; message: string; resumeAt?: string }): HandlerResult => {
    if (res.error === "rate_limited") return { status: "rate_limited", resumeAt: res.resumeAt };
    return res.error === "cli_error" ? { status: "failed", message: res.message } : giveUp(skillId, res.message);
  };

  const design = async ({ skillId, projectId }: Payload): Promise<HandlerResult> => {
    // Tâche rejouée après une coupure : le projet est déjà là.
    if ((await db.all("SELECT 1 FROM practice_project WHERE id = ?", [projectId])).length > 0) return { status: "done" };
    const dossier = await loadDossier(db, skillId);
    if (!dossier) return { status: "done" };
    if (usableClaims(dossier).length === 0) return giveUp(skillId, "Aucune affirmation sûre pour bâtir un projet.");
    const route = resolveRoute(deps.settings(), "designer");
    if (!route.enabled) return giveUp(skillId, "Le Concepteur est désactivé dans les réglages.");
    const past = (await db.all<{ project: string }>("SELECT project FROM practice_project WHERE skill_id = ? ORDER BY created_at DESC LIMIT 5", [skillId]))
      .flatMap((r) => parseProject(r.project)?.title ?? []);
    const neighbors = await db.all<Measured>(
      `SELECT DISTINCT s.title AS skill, p.testbed FROM practice_run r JOIN practice_project p ON p.id = r.project_id JOIN skill s ON s.id = p.skill_id
       WHERE r.metrics IS NOT NULL AND p.testbed IS NOT NULL AND p.skill_id <> ? AND ${NEIGHBOR("p.skill_id")} ORDER BY s.title, p.testbed`, [skillId, skillId, skillId]);
    const res = await runDesigner(dossier, past, { provider: deps.provider, route }, neighbors);
    if (!res.ok) return failed(skillId, res);
    await db.run(
      "INSERT INTO practice_project (id, skill_id, testbed, project, prompt_version, model, created_at) VALUES (?,?,?,?,?,?,?)",
      [projectId, skillId, res.project.testbed, JSON.stringify(res.project), DESIGNER_PROMPT_VERSION, res.model, deps.now()]);
    failures.delete(skillId);
    return { status: "done" };
  };

  const review = async ({ skillId, projectId, runId }: Payload): Promise<HandlerResult> => {
    const [done] = await db.all<{ passed: number }>("SELECT passed FROM practice_run WHERE id = ?", [runId!]);
    if (done) {
      // Coupure entre l'enregistrement et la validation : on termine sans payer un second appel.
      if (done.passed) await markProjectValidated(db, skillId);
      return { status: "done" };
    }
    const c = await current(skillId);
    const dossier = await loadDossier(db, skillId);
    if (!c || !dossier || c.id !== projectId) return { status: "done" };
    if (isExpired(c, dossier)) return giveUp(skillId, "Ce projet s'appuie sur une source qui n'est plus sûre : demande un autre projet.");
    const route = resolveRoute(deps.settings(), "reviewer");
    if (!route.enabled) return giveUp(skillId, "Le Relecteur est désactivé dans les réglages.");
    // Les fichiers sont relus ici : ce que Claude juge est exactement ce que le code vient de vérifier.
    const work = await readWork(c);
    if (!work) return giveUp(skillId, "Le dossier du projet est introuvable.");
    if (!work.results.flat().every((r) => r.ok)) return giveUp(skillId, "Tes fichiers ont changé et une vérification ne passe plus. Vérifie de nouveau.");
    const metrics = c.project.testbed ? readMetrics(BENCHES[c.project.testbed], work.files) : null;
    const input = buildReviewInput(c.project, dossier, work.files, metrics);
    if (!input) return giveUp(skillId, "Tes fichiers sont trop longs pour être relus en entier (60 000 caractères au plus).");
    const res = await deps.provider.call({
      agent: "reviewer", promptVersion: REVIEWER_PROMPT_VERSION, route, systemPrompt: REVIEWER_SYSTEM_PROMPT, input, schema: ReviewDraft,
    });
    if (!res.ok) return failed(skillId, res);
    const checked = checkReview(res.value, c.project, work.files);
    if ("problem" in checked) return giveUp(skillId, checked.problem);
    await db.run(
      "INSERT INTO practice_run (id, project_id, review, score, metrics, passed, prompt_version, model, at) VALUES (?,?,?,?,?,?,?,?,?)",
      [runId!, c.id, JSON.stringify(checked.review), checked.score, metrics && JSON.stringify(metrics), Number(checked.passed),
        REVIEWER_PROMPT_VERSION, res.usage.model ?? route.model, deps.now()]);
    if (checked.passed) await markProjectValidated(db, skillId);
    failures.delete(skillId);
    return { status: "done" };
  };

  for (const [kind, work] of [["project", design], ["review", review]] as const) {
    deps.queue.on(kind, async (payload): Promise<HandlerResult> => {
      const task = payload as Payload;
      // La file ne garde pas la cause d'un échec : on la retient ici pour l'afficher.
      const result = await work(task).catch((e: unknown): HandlerResult => ({ status: "failed", message: String(e) }));
      if (result.status === "failed") failures.set(task.skillId, result.message);
      return result;
    });
  }

  /** Voisine ou variante, dans un sens ou l'autre : un prérequis n'est pas une alternative à comparer. */
  const NEIGHBOR = (other: string) => `EXISTS (SELECT 1 FROM skill_edge e WHERE e.type IN ('neighbor','variant_of')
    AND ((e.from_id = ? AND e.to_id = ${other}) OR (e.to_id = ? AND e.from_id = ${other})))`;

  const usageOf = async (skillId: string): Promise<Usage | null> => {
    const [row] = await db.all<{ course: string }>(
      "SELECT course FROM lesson WHERE skill_id = ? AND course IS NOT NULL ORDER BY version DESC LIMIT 1", [skillId]);
    const dossier = row ? await loadDossier(db, skillId) : null;
    return row && dossier ? courseUsage(row.course, dossier) : null;
  };

  /** Dernière mesure de chaque projet du même banc, voisines d'abord. */
  const compare = async (skillId: string, testbed: string): Promise<Comparison[]> => {
    const rows = await db.all<{ projectId: string; skillId: string; skill: string; project: string; metrics: string; near: number }>(
      `SELECT p.id AS projectId, p.skill_id AS skillId, s.title AS skill, p.project, r.metrics,
         (p.skill_id = ? OR ${NEIGHBOR("p.skill_id")}) AS near
       FROM practice_run r JOIN practice_project p ON p.id = r.project_id JOIN skill s ON s.id = p.skill_id
       WHERE p.testbed = ? AND r.metrics IS NOT NULL
         AND r.rowid = (SELECT x.rowid FROM practice_run x WHERE x.project_id = p.id ORDER BY x.at DESC, x.rowid DESC LIMIT 1)
       ORDER BY near DESC, r.at DESC LIMIT 20`, [skillId, skillId, skillId, testbed]);
    return Promise.all(rows.map(async (r) => ({
      projectId: r.projectId, skillId: r.skillId, skill: r.skill, title: parseProject(r.project)?.title ?? "",
      metrics: JSON.parse(r.metrics) as Metrics, near: r.near === 1, usage: r.near === 1 ? await usageOf(r.skillId) : null,
    })));
  };

  /** Voisines à essayer sur le même banc : sans mesure sur lui, enseignables, et dont le projet en cours ne se passe pas du banc. */
  const neighborsToTry = async (skillId: string, testbed: Bench["id"]): Promise<Neighbor[]> => {
    const rows = await db.all<{ skillId: string; title: string }>(
      `SELECT s.id AS skillId, s.title FROM skill s WHERE s.id <> ? AND ${NEIGHBOR("s.id")}
         AND NOT EXISTS (SELECT 1 FROM practice_project p JOIN practice_run r ON r.project_id = p.id WHERE p.skill_id = s.id AND p.testbed = ? AND r.metrics IS NOT NULL)
       ORDER BY s.title`, [skillId, skillId, skillId, testbed]);
    const found: Neighbor[] = [];
    for (const n of rows) {
      const c = await current(n.skillId);
      if (c && !c.stale && !c.project.testbed) continue;
      const dossier = await loadDossier(db, n.skillId);
      if (dossier && usableClaims(dossier).length > 0) found.push({ ...n, otherBench: c !== null && c.project.testbed !== testbed });
      if (found.length === 3) break;
    }
    return found;
  };

  const enqueue = (skillId: string, kind: "project" | "review", payload: () => Promise<Payload>) => once(`demande ${skillId}`, undefined, async () => {
    if (await pendingOf(skillId)) return;
    const task = await payload();
    failures.delete(skillId);
    await deps.queue.enqueue(kind, task);
    void deps.kick();
  });

  return {
    subscribe: deps.subscribe,
    skills: async () =>
      (await db.all<{ id: string; title: string; n: number }>(
        "SELECT s.id, s.title, (SELECT COUNT(*) FROM practice_project p WHERE p.skill_id = s.id) AS n FROM skill s ORDER BY s.title", []))
        .map((s) => ({ id: s.id, title: s.title, hasProject: s.n > 0 })),
    load: async (skillId) => {
      const dossier = await loadDossier(db, skillId);
      if (!dossier) return null;
      const c = await current(skillId);
      const [run] = c ? await db.all<{ review: string; score: number; passed: number; at: string }>(
        "SELECT review, score, passed, at FROM practice_run WHERE project_id = ? ORDER BY at DESC, rowid DESC LIMIT 1", [c.id]) : [];
      const pending = await pendingOf(skillId);
      // Les règles arrivent aussi à la simple ouverture de l'écran ; un échec se reverra à « Vérifier ».
      const folder = c ? ((await workspace.read(c.id, []))?.folder ?? null) : null;
      if (c && folder && c.project.testbed) await readWork(c).catch(() => null);
      const comparisons = c?.project.testbed ? await compare(skillId, c.project.testbed) : [];
      return {
        projectId: c?.id ?? null, project: c?.project ?? null, pending,
        folder,
        expired: c !== null && isExpired(c, dossier),
        run: run ? { review: JSON.parse(run.review) as Review, score: run.score, passed: run.passed === 1, at: run.at } : null,
        done: await passedSteps(db, skillId),
        comparisons,
        toTry: c?.project.testbed && comparisons.some((r) => r.skillId === skillId) ? await neighborsToTry(skillId, c.project.testbed) : [],
        teachable: usableClaims(dossier).length > 0,
        notice: pending ? deps.paused() : (failures.get(skillId) ?? null),
      };
    },
    request: (skillId) => enqueue(skillId, "project", async () => ({ skillId, projectId: deps.newId() })),
    createFolder: (skillId) => once(`dossier ${skillId}`, false, async () => {
      const c = await need(skillId);
      if ((await workspace.create(c.id, c.project.title, createdFiles(c.project))) === null) return false;
      await markStarted(db, skillId);
      return true;
    }),
    openFolder: async (skillId) => workspace.open((await need(skillId)).id),
    verify: async (skillId) => {
      const work = await readWork(await need(skillId));
      if (!work) throw new Error("le dossier du projet est introuvable.");
      return work.results;
    },
    requestReview: (skillId) => enqueue(skillId, "review", async () => ({ skillId, projectId: (await need(skillId)).id, runId: deps.newId() })),
  };
}
