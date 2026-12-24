import { expect, test } from "vitest";
// @ts-expect-error script Node sans types
import { buildManifest, buildOverlay } from "../../scripts/release.mjs";

test("la surcharge de build porte la version, la clé publique et une adresse https", () => {
  const o = buildOverlay({ version: "0.1.42", pubkey: "CLE\n", repo: "a/b" });
  expect(o.version).toBe("0.1.42");
  expect(o.plugins.updater.pubkey).toBe("CLE");
  expect(o.plugins.updater.endpoints).toEqual(["https://github.com/a/b/releases/latest/download/latest.json"]);
});

test("le manifeste pointe vers l’installeur de la même version", () => {
  const m = buildManifest({ version: "0.1.42", repo: "a/b", signature: "SIG\n", date: new Date("2026-12-24T08:00:00Z") });
  expect(m).toEqual({
    version: "0.1.42",
    pub_date: "2026-12-24T08:00:00.000Z",
    platforms: {
      "windows-x86_64": { signature: "SIG", url: "https://github.com/a/b/releases/download/v0.1.42/BBL_0.1.42_x64-setup.exe" },
    },
  });
});
