import { describe, expect, it } from "vitest";
import { MAX_TILES, planTiles, TILE_HEIGHT, TILE_OVERLAP, TILE_WIDTH } from "./tiles";

/** Carrés de 28 px facturés et limités par l'API. */
const tokens = (w: number, h: number) => Math.ceil(w / 28) * Math.ceil(h / 28);

describe("découpe d'une capture", () => {
  it("laisse une capture d'écran ordinaire en un seul morceau, sans l'agrandir", () => {
    expect(planTiles(1200, 800)).toEqual([{ sy: 0, sh: 800, width: 1200, height: 800 }]);
  });

  it("découpe une page très longue en morceaux qui se chevauchent et couvrent tout", () => {
    const tiles = planTiles(1200, 9000);
    expect(tiles.length).toBeGreaterThan(1);
    tiles.slice(1).forEach((t, i) => expect(t.sy).toBe(tiles[i]!.sy + tiles[i]!.sh - TILE_OVERLAP));
    const last = tiles.at(-1)!;
    expect(last.sy + last.sh).toBeCloseTo(9000);
  });

  it("réduit une capture plus large que la limite, et aucun morceau ne dépasse le budget de l'API", () => {
    const tiles = planTiles(3840, 10_000);
    for (const t of tiles) {
      expect(t.width).toBe(TILE_WIDTH);
      expect(t.height).toBeLessThanOrEqual(TILE_HEIGHT);
      expect(tokens(t.width, t.height)).toBeLessThanOrEqual(4784);
    }
    const last = tiles.at(-1)!;
    expect(last.sy + last.sh).toBeCloseTo(10_000);
  });

  it("refuse une capture trop longue au lieu de la tronquer", () => {
    expect(() => planTiles(1000, MAX_TILES * TILE_HEIGHT)).toThrow("trop longue");
  });
});
