import { rm } from "node:fs/promises";

import tailwindPlugin from "bun-plugin-tailwind";

const outdir = "./dist";

await rm(outdir, { recursive: true, force: true });

const result = await Bun.build({
  entrypoints: ["./server/index.ts"],
  outdir,
  target: "bun",
  format: "esm",
  minify: true,
  sourcemap: "external",
  plugins: [tailwindPlugin],
});

if (!result.success) {
  for (const log of result.logs) {
    console.error(log);
  }

  process.exit(1);
}

console.log(`Built ${result.outputs.length} file(s) into ${outdir}.`);
