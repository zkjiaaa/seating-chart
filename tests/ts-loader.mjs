/**
 * Minimal Node test loader (zero dependencies).
 *
 * `node --import ./tests/ts-loader.mjs --test tests/*.test.ts` uses Node's
 * native TypeScript type-stripping; this hook only fills the two gaps the
 * bundler normally handles:
 *   1. the "@/*" path alias (-> ./src/*), and
 *   2. extensionless relative imports of ".ts" files.
 */
import { statSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function resolveTsFile(basePath) {
  for (const candidate of [`${basePath}.ts`, `${basePath}.tsx`, basePath]) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // keep probing
    }
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const target = resolveTsFile(path.join(root, "src", specifier.slice(2)));
      if (target) {
        return {
          url: pathToFileURL(target).href,
          format: "module-typescript",
          shortCircuit: true,
        };
      }
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-zA-Z0-9]+$/.test(specifier)
    ) {
      const parentPath = context.parentURL
        ? fileURLToPath(context.parentURL)
        : path.join(root, "tests");
      const target = resolveTsFile(path.resolve(path.dirname(parentPath), specifier));
      if (target) {
        return {
          url: pathToFileURL(target).href,
          format: "module-typescript",
          shortCircuit: true,
        };
      }
    }
    const resolved = nextResolve(specifier, context);
    if (typeof resolved.url === "string" && resolved.url.endsWith(".ts") && !resolved.format) {
      return { ...resolved, format: "module-typescript", shortCircuit: true };
    }
    return resolved;
  },
});
