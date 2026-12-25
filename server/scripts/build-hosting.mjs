// cPanel "Setup Node.js App" paketini hazırlar: npm run build:hosting  →  hosting/paket/
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const out = join(root, "hosting/paket");
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "data"), { recursive: true });

await build({
  entryPoints: [join(root, "server/src/index.ts")],
  outfile: join(out, "server.mjs"),
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  // Yerel eklenti olduğu için hostingde "Run NPM Install" ile kurulur
  external: ["better-sqlite3"],
  banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
  logLevel: "warning",
});
cpSync(join(root, "web/dist"), join(out, "public"), { recursive: true });
for (const f of ["app.js", "package.json", "KURULUM.txt"]) cpSync(join(root, "hosting", f), join(out, f));
console.log(`Paket hazır: ${out}`);
