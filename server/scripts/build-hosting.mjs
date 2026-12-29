// cPanel "Setup Node.js App" paketini hazırlar: npm run build:hosting  →  hosting/paket/
// Alt yolda yayın için: MIHENK_BASE=/kuyum360 npm run build:hosting
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
cpSync(join(root, "hosting/package.json"), join(out, "package.json"));
const base = process.env.MIHENK_BASE ? "/" + process.env.MIHENK_BASE.replace(/^\/+|\/+$/g, "") : "";
// İsteğe bağlı: MIHENK_PUBLIC_URL=https://ornek.com/kuyum360  → kurulum notu bu adrese göre yazılır
const publicUrl = (process.env.MIHENK_PUBLIC_URL ?? "").replace(/\/+$/, "");
const host = publicUrl ? new URL(publicUrl).host : "";
const fill = {
  __APP_ROOT__: base ? `${base.slice(1)}_app` : "mihenk",
  __APP_URL__: base
    ? `${host || "alan adınız"} seçin, yanındaki yol kutusuna ${base.slice(1)} yazın`
    : "uygulamanın açılacağı alan adı / alt alan adı (örn. demo.siteadi.com)",
  __URL_NOTE__: base
    ? `Bu paket ${publicUrl || base} adresi için hazırlandı, dosyalarda değişiklik gerekmez.\n   Aynı adrese daha önce yönlendirme (redirect) kurduysanız onu kaldırın; adresi Node.js uygulaması karşılamalı.`
    : "",
  __OPEN_URL__: publicUrl ? `${publicUrl}/` : "Uygulamanın",
};
let kurulum = readFileSync(join(root, "hosting/KURULUM.txt"), "utf8");
for (const [k, v] of Object.entries(fill)) kurulum = kurulum.replaceAll(k, v);
writeFileSync(join(out, "KURULUM.txt"), kurulum.replace(/\n   \n/g, "\n"));
writeFileSync(join(out, "app.js"), readFileSync(join(root, "hosting/app.js"), "utf8").replace("__MIHENK_BASE__", base));
console.log(`Paket hazır: ${out}${base ? ` (alt yol: ${base})` : ""}`);
