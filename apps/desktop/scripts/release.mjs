// Fichiers de publication d'une mise à jour : surcharge de config Tauri et manifeste `latest.json`.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Config ajoutée au build publié : version croissante, clé publique, adresse du manifeste. */
export function buildOverlay({ version, pubkey, repo }) {
  return {
    version,
    plugins: {
      updater: {
        pubkey: pubkey.trim(),
        endpoints: [`https://github.com/${repo}/releases/latest/download/latest.json`],
        windows: { installMode: "passive" },
      },
    },
  };
}

export const installerName = (version) => `BBL_${version}_x64-setup.exe`;

export function buildManifest({ version, repo, signature, date }) {
  return {
    version,
    pub_date: date.toISOString(),
    platforms: {
      "windows-x86_64": {
        signature: signature.trim(),
        url: `https://github.com/${repo}/releases/download/v${version}/${installerName(version)}`,
      },
    },
  };
}

// node release.mjs overlay <sortie> | manifest <fichier .sig> <sortie>
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, ...args] = process.argv.slice(2);
  const env = (name) => {
    if (!process.env[name]) throw new Error(`variable manquante : ${name}`);
    return process.env[name];
  };
  const version = env("BBL_VERSION");
  const repo = env("BBL_RELEASES_REPO");
  if (mode === "overlay") {
    writeFileSync(args[0], JSON.stringify(buildOverlay({ version, repo, pubkey: env("BBL_UPDATE_PUBKEY") })));
  } else if (mode === "manifest") {
    const signature = readFileSync(args[0], "utf8");
    writeFileSync(args[1], JSON.stringify(buildManifest({ version, repo, signature, date: new Date() }), null, 2));
  } else {
    throw new Error(`mode inconnu : ${mode}`);
  }
}
