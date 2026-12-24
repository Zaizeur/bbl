import type { LlmImage } from "@bbl/contracts";

/**
 * Claude réduit une image au-delà de 2576 px de côté ou de 4784 carrés de 28 px (docs « Vision ») :
 * une longue page envoyée d'un bloc deviendrait illisible. On la découpe en morceaux qui passent sans réduction.
 */
export const TILE_WIDTH = 1960;
export const TILE_HEIGHT = 1848;
/** Recouvrement entre deux morceaux, pour qu'aucune ligne ne soit coupée dans les deux. */
export const TILE_OVERLAP = 120;
export const MAX_TILES = 12;

export interface Tile {
  /** Rectangle pris dans l'image d'origine. */
  sy: number;
  sh: number;
  /** Taille envoyée. */
  width: number;
  height: number;
}

export function planTiles(width: number, height: number): Tile[] {
  const scale = Math.min(1, TILE_WIDTH / width);
  const full = Math.max(1, Math.round(height * scale));
  const count = full <= TILE_HEIGHT ? 1 : Math.ceil((full - TILE_OVERLAP) / (TILE_HEIGHT - TILE_OVERLAP));
  if (count > MAX_TILES) throw new Error("Capture trop longue : découpe-la en plusieurs images.");
  return Array.from({ length: count }, (_, i) => {
    const top = i * (TILE_HEIGHT - TILE_OVERLAP);
    const h = Math.min(TILE_HEIGHT, full - top);
    const sy = top / scale;
    return { sy, sh: i === count - 1 ? height - sy : h / scale, width: Math.max(1, Math.round(width * scale)), height: h };
  });
}

/** Au-delà, un morceau PNG (photo, dégradés) est renvoyé en JPEG. */
const MAX_PNG_CHARS = 2_000_000;

/** Décode l'image dans la webview et la découpe ; rien ne quitte la machine ici. */
export async function readImage(file: Blob): Promise<LlmImage[]> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("Ce fichier n'est pas une image lisible (PNG, JPEG, WebP ou GIF).");
  });
  try {
    return planTiles(bitmap.width, bitmap.height).map((t) => {
      const canvas = document.createElement("canvas");
      canvas.width = t.width;
      canvas.height = t.height;
      const ctx = canvas.getContext("2d")!;
      // Fond blanc : une zone transparente deviendrait noire en JPEG.
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, t.width, t.height);
      ctx.drawImage(bitmap, 0, t.sy, bitmap.width, t.sh, 0, 0, t.width, t.height);
      const png = canvas.toDataURL("image/png");
      const url = png.length <= MAX_PNG_CHARS ? png : canvas.toDataURL("image/jpeg", 0.92);
      const mediaType = url.startsWith("data:image/png") ? "image/png" : "image/jpeg";
      return { mediaType, data: url.slice(url.indexOf(",") + 1) };
    });
  } finally {
    bitmap.close();
  }
}
