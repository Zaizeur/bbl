/// <reference types="node" />
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const read = (path: string) => readFileSync(`src/${path}`, "utf8");

// La CSP interdit tout réseau : une police non embarquée retomberait sans bruit sur celle du système.
test("les polices nommées par le thème sont embarquées dans l’app", () => {
  const css = read("index.css");
  const main = read("main.tsx");
  for (const [family, pkg] of [["Inter Variable", "inter"], ["JetBrains Mono Variable", "jetbrains-mono"]] as const) {
    expect(css).toContain(`"${family}"`);
    expect(main).toContain(`import "@fontsource-variable/${pkg}";`);
    expect(readFileSync(`node_modules/@fontsource-variable/${pkg}/index.css`, "utf8")).toContain(`font-family: '${family}'`);
  }
});
