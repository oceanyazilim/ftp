// Bundles the worker and the workspace packages (TypeScript sources) into one
// file. Third-party packages stay external and are installed from the lockfile.
import { build } from "esbuild";

await build({
  entryPoints: ["src/main.ts"],
  outfile: "dist/main.js",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  sourcemap: true,
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  plugins: [
    {
      name: "externalize-node-modules",
      setup(b) {
        b.onResolve({ filter: /^[^./]/ }, (args) => (args.path.startsWith("@ocean/") ? undefined : { path: args.path, external: true }));
      },
    },
  ],
  logLevel: "info",
});
