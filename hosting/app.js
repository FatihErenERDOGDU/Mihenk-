// Mihenk - cPanel "Setup Node.js App" (Passenger) başlangıç dosyası
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const root = __dirname;
const dataDir = path.join(root, "data");
fs.mkdirSync(dataDir, { recursive: true });

const env = process.env;
env.NODE_ENV = env.NODE_ENV || "production";
env.MIHENK_DB = env.MIHENK_DB || path.join(dataDir, "mihenk.db");
env.MIHENK_WEB_DIST = env.MIHENK_WEB_DIST || path.join(root, "public");
env.MIHENK_SANCTIONS_FILE = env.MIHENK_SANCTIONS_FILE || path.join(dataDir, "sanctions.json");
// Paket hangi alt yol için derlendiyse (örn. /kuyum360); kök dizin için boş
if (env.MIHENK_BASE_PATH === undefined) env.MIHENK_BASE_PATH = "__MIHENK_BASE__";
if (env.MIHENK_DEMO === undefined) env.MIHENK_DEMO = "1";
if (env.MIHENK_RATE_SIMULATE === undefined) env.MIHENK_RATE_SIMULATE = "1";

// Gizli anahtar verilmediyse bir kez üretip data/.jwt-secret dosyasında sakla
// (hosting birden fazla süreç açsa da hepsi aynı anahtarı kullanır)
if (!env.MIHENK_JWT_SECRET || env.MIHENK_JWT_SECRET.length < 32) {
  const secretFile = path.join(dataDir, ".jwt-secret");
  if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(32).toString("hex"), { mode: 0o600 });
  env.MIHENK_JWT_SECRET = fs.readFileSync(secretFile, "utf8").trim();
}

import("./server.mjs").catch((err) => {
  console.error("Mihenk başlatılamadı:", err);
  process.exit(1);
});
