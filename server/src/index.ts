import { existsSync } from "node:fs";
import { resolve } from "node:path";
import fastifyStatic from "@fastify/static";
import { buildApp } from "./app.js";
import { openDb } from "./db.js";

const db = openDb();
const app = await buildApp(db, { logger: true });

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
