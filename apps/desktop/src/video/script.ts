import { z } from "zod";
import { Figure, FigureIcon, Proof } from "../lesson/course";
import { isBlockedExample, type Dossier } from "../lesson/dossier";
import { isUnsafe } from "../lesson/lessons";

/** Gabarits de scène que l'app sait dessiner. */
export const SceneKind = z.enum(["title", "analogy", "figure", "points", "compare", "example", "callout", "steps"]);
export type SceneKind = z.infer<typeof SceneKind>;

export const SceneItem = z.object({ icon: FigureIcon, label: z.string().min(1).max(90), detail: z.string().max(200).nullable() });
export type SceneItem = z.infer<typeof SceneItem>;

/** Une réplique : ce que dit la voix, et le rang (depuis 0) de l'élément qu'elle fait apparaître. */
export const Beat = z.object({ say: z.string().min(1), item: z.number().int().nonnegative().nullable() });
export type Beat = z.infer<typeof Beat>;

/** Une scène contrôlée. Elle se suffit à elle-même : le schéma et l'exemple du cours y sont recopiés. */
export const Scene = z.object({
  act: z.enum(["theory", "practice"]),
  kind: SceneKind,
  heading: z.string().min(1),
  items: z.array(SceneItem),
  figure: Figure.nullable(),
  /** Texte exact à montrer, pour « example ». */
  code: z.string().nullable(),
  beats: z.array(Beat).min(1),
  /** Preuves des passages du cours sur lesquels la scène s'appuie. */
  support: z.array(Proof),
});
export type Scene = z.infer<typeof Scene>;

/** Une preuve de la scène n'est plus sûre, ou son exemple reprend un point qui ne l'est plus. */
export const isSceneUnsafe = (s: Pick<Scene, "support" | "code">, d: Dossier) =>
  s.support.some((p) => isUnsafe(p, d)) || (s.code !== null && isBlockedExample(s.code, d));

/** Format JSON de la colonne lesson.video_scenes. */
export const Video = z.object({ id: z.string(), promptVersion: z.string(), model: z.string(), scenes: z.array(Scene).min(1),
  /** Début de l'écriture : un passage mis à jour ensuite n'y est pas expliqué. */
  at: z.string().optional() });
export type Video = z.infer<typeof Video>;

export type Look = "hidden" | "active" | "shown";

/** État d'un élément pendant une réplique. Un élément qu'aucune réplique ne désigne arrive avec la dernière. */
export function itemLook(beats: Beat[], beat: number, item: number): Look {
  const first = beats.findIndex((b) => b.item === item);
  if (beat < (first === -1 ? beats.length - 1 : first)) return "hidden";
  return beats[beat]?.item === item ? "active" : "shown";
}

/** Débit moyen d'une voix de synthèse française, en caractères par seconde. */
const CHARS_PER_SECOND = 15;
const PAUSE_MS = 500;
/** Durée estimée d'une réplique, pour l'affichage et pour la lecture sans voix. */
export const beatMs = (say: string) => Math.max(1500, (say.length / CHARS_PER_SECOND) * 1000) + PAUSE_MS;
export const videoMs = (scenes: Scene[]) => scenes.flatMap((s) => s.beats).reduce((ms, b) => ms + beatMs(b.say), 0);
