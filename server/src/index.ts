import { existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import fastifyStatic from "@fastify/static";
import { buildApp } from "./app.js";
import { openDb } from "./db.js";
import { seed } from "./seed.js";

// Tanıtım sunucusunda gizli anahtar verilmediyse her açılışta rastgele üret (veriler de her açılışta sıfırlanıyor)
if (process.env.MIHENK_DEMO === "1" && !process.env.MIHENK_JWT_SECRET) process.env.MIHENK_JWT_SECRET = randomBytes(32).toString("hex");
const db = openDb();
// Tanıtım sunucusu: veritabanı boşsa demo mağazayı (satışlarla birlikte) kendiliğinden yükle
if (process.env.MIHENK_DEMO === "1") seed(db, { withSales: true });
const app = await buildApp(db, { logger: true });
app.get("/healthz", async () => ({ ok: true }));

// Üretimde web arayüzünün derlenmiş dosyalarını aynı sunucudan ver
const webDist = resolve(process.env.MIHENK_WEB_DIST ?? "../web/dist");
if (existsSync(webDist)) {
  await app.register(fastifyStatic, { root: webDist });
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith("/api")) return reply.status(404).send({ error: "Bulunamadı" });
    return reply.sendFile("index.html");
  });
}

app.rates.start();
const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: process.env.HOST ?? "0.0.0.0" });
