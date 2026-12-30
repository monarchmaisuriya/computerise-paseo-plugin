import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// Paseo installs the plugin without its development packages and refuses to load it when a file, even
// for a type, imports a package that is then missing. The type checks here cannot notice that.
it("imports only packages that an installed plugin has", () => {
  const root = join(import.meta.dirname, "..");
  const files = ["client", "server", "shared"].flatMap((folder) => readdirSync(join(root, folder)).map((name) => join(folder, name)));
  const shipped = [...files, "index.client.tsx", "index.server.ts"].filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && !/server\/test-/.test(file));
  const { dependencies } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { dependencies: Record<string, string> };
  const provided = [...Object.keys(dependencies), "@getpaseo/plugin", "@tanstack/react-query", "react", "react-native"];
  const missing = shipped.flatMap((file) =>
    [...readFileSync(join(root, file), "utf8").matchAll(/^(?:import\s+|(?:import|export)\s[^"';]*?\sfrom\s+)["']([^"'.][^"']*)["']/gm)]
      .map((match) => match[1])
      .filter((name) => !name.startsWith("node:") && !provided.some((known) => name === known || name.startsWith(`${known}/`)))
      .map((name) => `${file}: ${name}`),
  );
  expect(shipped.length).toBeGreaterThan(20);
  expect(missing).toEqual([]);
});
