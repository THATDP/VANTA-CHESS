// Bundles supabase/functions/vanta-online/index.ts into one deployable module
// for the Supabase Edge Runtime. Local TypeScript modules (cleanup, social) are
// inlined; `npm:` specifiers stay external because Deno resolves them at
// runtime, matching the previously deployed function. Type checking of the
// source stays with `deno check` in CI.
import { build } from "esbuild";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const outFile = fileURLToPath(new URL("../supabase/.deploy/vanta-online/index.ts", import.meta.url));

const result = await build({
  entryPoints: [`${root}/supabase/functions/vanta-online/index.ts`],
  absWorkingDir: root,
  bundle: true,
  write: false,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  external: ["npm:*"],
});

const code = result.outputFiles[0].text;
await mkdir(outFile.replace(/\/index\.ts$/, ""), { recursive: true });
await writeFile(outFile, code);
console.log(`Edge Function bundle written: ${outFile} (${code.length} bytes)`);
