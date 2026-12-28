import { expect, test } from "vitest";
import { closestPairs } from "./candidates";

test("au-delà du plafond, seules les paires les plus proches restent, dans leur ordre", () => {
  const pair = (old: string) => ({ old: { text: old }, fresh: { text: "cache prompt cinq minutes" } });
  const pairs = [pair("cache disque"), pair("cache prompt cinq minutes"), pair("autre sujet"), pair("cache prompt minutes")];
  expect(closestPairs(pairs, 2)).toEqual([pairs[1], pairs[3]]);
  expect(closestPairs(pairs, 4)).toBe(pairs);
});
