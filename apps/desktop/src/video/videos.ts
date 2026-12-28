import { Course } from "../lesson/course";
import { loadDossier } from "../lesson/dossier";
import { isUnsafe, type LessonsDeps } from "../lesson/lessons";
import { Project } from "../practice/project";
import { updatedSince } from "../quiz/quiz";
import type { HandlerResult } from "../queue/task-queue";
import { resolveRoute } from "../settings/agent-settings";
import { VIDEO_PROMPT_VERSION, VIDEO_SYSTEM_PROMPT } from "./prompt";
import { Video, type Scene } from "./script";
import { buildVideoInput, canExplain, checkVideo, VideoDraft } from "./write";

/** En dessous de cette part de scènes encore sûres, la vidéo ne s'explique plus toute seule. */
const MIN_SAFE = 2 / 3;

export interface VideoState {
  videoId: string | null;
  /** Scènes dont les preuves sont encore sûres. */
  scenes: Scene[];
  /** Scènes retirées : leur source est maintenant contestée, obsolète ou écartée. */
  removed: number;
  /** Trop de scènes ont perdu leur preuve : il faut une autre vidéo. */
  expired: boolean;
  /** Passages du cours mis à jour depuis cette vidéo. */
  updated: number;
  /** Cours reçu d'une compétence fusionnée : à mettre à jour d'abord. */
  stale: boolean;
  /** Titre et site de chaque source. */
  sources: Record<string, string>;
  /** Source de chaque affirmation. */
  claimSources: Record<string, string>;
  /** Affirmations « à tester ». */
  toTest: string[];
  pending: boolean;
  notice: string | null;
}

/** Ce que l'écran voit des vidéos. */
export interface Videos {
  /** Null tant que la compétence n'a pas de cours. */
  load(skillId: string): Promise<VideoState | null>;
  /** Met une vidéo en file ; sans effet si elle y est déjà. */
  request(skillId: string): Promise<void>;
  subscribe(listener: () => void): () => void;
}

interface Payload {
  lessonId: string;
  videoId: string;
}

const parse = <T,>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } }, json: string | null | undefined): T | null => {
  try {
    const r = schema.safeParse(JSON.parse(json ?? "null"));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
};

/** Branche la tâche « video » sur la file et rend l'accès de l'écran aux vidéos. */
export function createVideos(deps: LessonsDeps): Videos {
  const { db } = deps;
  const failures = new Map<string, string>();
  const requesting = new Set<string>();

  const latestLesson = async (skillId: string) => {
    const [row] = await db.all<{ id: string; course: string; video: string | null; stale: number }>(
      "SELECT id, course, video_scenes AS video, stale FROM lesson WHERE skill_id = ? AND course IS NOT NULL ORDER BY version DESC LIMIT 1", [skillId]);
    const course = parse<Course>(Course, row?.course);
    return row && course ? { id: row.id, course, video: parse<Video>(Video, row.video), stale: row.stale === 1 } : null;
  };
  /** Mini-projet en cours, pour que la vidéo prépare celui-là. */
  const latestProject = async (skillId: string) =>
    parse<Project>(Project, (await db.all<{ project: string }>(
      "SELECT project FROM practice_project WHERE skill_id = ? AND stale = 0 ORDER BY created_at DESC, rowid DESC LIMIT 1", [skillId]))[0]?.project);
  const isPending = async (lessonId: string) =>
    (await db.all<{ payload: string }>("SELECT payload FROM task_queue WHERE kind = 'video' AND status IN ('queued','running','paused')", []))
      .some((t) => (JSON.parse(t.payload) as Payload).lessonId === lessonId);

  const write = async ({ lessonId, videoId }: Payload): Promise<HandlerResult> => {
    const at = new Date().toISOString();
    const [row] = await db.all<{ skillId: string }>("SELECT skill_id AS skillId FROM lesson WHERE id = ?", [lessonId]);
    const lesson = row ? await latestLesson(row.skillId) : null;
    // Cours retiré, réécrit ou reçu d'une fusion entre-temps, ou tâche rejouée après une coupure : rien à payer.
    if (!row || !lesson || lesson.stale || lesson.id !== lessonId || lesson.video?.id === videoId) return { status: "done" };
    /** Échec définitif : relancer donnerait le même résultat et coûterait un appel. */
    const giveUp = (message: string): HandlerResult => {
      failures.set(lessonId, message);
      return { status: "done" };
    };
    const dossier = (await loadDossier(db, row.skillId))!;
    if (!canExplain(lesson.course, dossier)) return giveUp("Il ne reste pas assez de passages sûrs à expliquer dans ce cours : mets-le à jour.");
    const route = resolveRoute(deps.settings(), "author");
    if (!route.enabled) return giveUp("L'Auteur est désactivé dans les réglages.");

    const project = await latestProject(row.skillId);
    const res = await deps.provider.call({
      agent: "author", promptVersion: VIDEO_PROMPT_VERSION, route, systemPrompt: VIDEO_SYSTEM_PROMPT,
      input: buildVideoInput(lesson.course, dossier, project), schema: VideoDraft,
    });
    if (!res.ok) {
      if (res.error === "rate_limited") return { status: "rate_limited", resumeAt: res.resumeAt };
      return res.error === "cli_error" ? { status: "failed", message: res.message } : giveUp(res.message);
    }
    const { scenes, refusal } = checkVideo(res.value, lesson.course, dossier, project);
    if (refusal) return giveUp(refusal);
    const video: Video = { id: videoId, promptVersion: VIDEO_PROMPT_VERSION, model: res.usage.model ?? route.model, scenes, at };
    await db.run("UPDATE lesson SET video_scenes = ? WHERE id = ?", [JSON.stringify(video), lessonId]);
    failures.delete(lessonId);
    return { status: "done" };
  };

  deps.queue.on("video", async (payload): Promise<HandlerResult> => {
    const task = payload as Payload;
    // La file ne garde pas la cause d'un échec : on la retient ici pour l'afficher.
    const result = await write(task).catch((e: unknown): HandlerResult => ({ status: "failed", message: String(e) }));
    if (result.status === "failed") failures.set(task.lessonId, result.message);
    return result;
  });

  return {
    subscribe: deps.subscribe,
    load: async (skillId) => {
      const lesson = await latestLesson(skillId);
      const dossier = lesson && (await loadDossier(db, skillId));
      if (!lesson || !dossier) return null;
      const all = lesson.video?.scenes ?? [];
      const scenes = all.filter((s) => !s.support.some((p) => isUnsafe(p, dossier)));
      const sources = Object.fromEntries(dossier.items.map((i) => [i.id, [i.title, i.domain].filter(Boolean).join(" · ")]));
      const pending = await isPending(lesson.id);
      return {
        videoId: lesson.video?.id ?? null, scenes, removed: all.length - scenes.length, stale: lesson.stale, pending, sources,
        expired: lesson.video !== null && scenes.length < all.length * MIN_SAFE,
        updated: lesson.video ? updatedSince(lesson.course, dossier, lesson.video.at) : 0,
        claimSources: Object.fromEntries(dossier.claims.map((c) => [c.id, sources[c.itemId] ?? ""])),
        toTest: dossier.claims.filter((c) => c.status === "to_test").map((c) => c.id),
        notice: pending ? deps.paused() : (failures.get(lesson.id) ?? null),
      };
    },
    request: async (skillId) => {
      // Un double clic ne doit pas payer deux vidéos.
      if (requesting.has(skillId)) return;
      requesting.add(skillId);
      try {
        const lesson = await latestLesson(skillId);
        if (!lesson || lesson.stale || (await isPending(lesson.id))) return;
        failures.delete(lesson.id);
        await deps.queue.enqueue("video", { lessonId: lesson.id, videoId: deps.newId() } satisfies Payload);
      } finally {
        requesting.delete(skillId);
      }
      void deps.kick();
    },
  };
}
