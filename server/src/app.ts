import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import jwt from "@fastify/jwt";
import cors from "@fastify/cors";
import { ZodError } from "zod";
import type { DB } from "./db.js";
import { HttpError } from "./domain.js";
import { coreRoutes } from "./routes/core.js";
import { stockRoutes } from "./routes/stock.js";
import { customerRoutes } from "./routes/customers.js";
import { saleRoutes } from "./routes/sales.js";
import { voucherRoutes } from "./routes/vouchers.js";
import { jobRoutes } from "./routes/jobs.js";
import { savingsRoutes } from "./routes/savings.js";
import { financeRoutes } from "./routes/finance.js";
import { purchaseRoutes } from "./routes/purchases.js";
import { marketplaceRoutes } from "./routes/marketplaces.js";
import { invoiceRoutes } from "./routes/invoices.js";
import { birfaturaRoutes, birfaturaSettingsRoutes } from "./routes/birfatura.js";
import { RateHub } from "./rates.js";

export interface AuthUser {
  uid: number;
  sid: number;
  bid: number;
  role: "owner" | "manager" | "cashier";
  name: string;
}

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: AuthUser;
    user: AuthUser;
  }
}

declare module "fastify" {
  interface FastifyInstance {
    db: DB;
    rates: RateHub;
    auth: (req: FastifyRequest) => Promise<void>;
  }
}

export function requireRole(req: FastifyRequest, ...roles: AuthUser["role"][]) {
  if (!roles.includes(req.user.role)) throw new HttpError(403, "Bu işlem için yetkiniz yok.");
}

export async function buildApp(db: DB, opts: { logger?: boolean; jwtSecret?: string } = {}): Promise<FastifyInstance> {
  // Alt yolda yayın (örn. MIHENK_BASE_PATH=/kuyum360): gelen adresin başındaki yolu at.
  // Hosting yolu zaten atmışsa adres değişmeden geçer.
  const basePath = (process.env.MIHENK_BASE_PATH ?? "").replace(/\/+$/, "").replace(/^(?!\/)(.+)/, "/$1");
  const app = Fastify({
    logger: opts.logger ?? false,
    rewriteUrl: (req) => {
      const url = req.url ?? "/";
      if (basePath && (url === basePath || url.startsWith(basePath + "/") || url.startsWith(basePath + "?")))
        return url.slice(basePath.length).replace(/^(?!\/)/, "/");
      return url;
    },
  });
  const secret = opts.jwtSecret ?? process.env.MIHENK_JWT_SECRET;
  if (!secret || secret.length < 32) {
    if (process.env.NODE_ENV === "production") throw new Error("MIHENK_JWT_SECRET en az 32 karakter olmalı");
  }
  app.decorate("db", db);
  app.decorate("rates", new RateHub(db));
  await app.register(cors, { origin: process.env.MIHENK_CORS_ORIGIN?.split(",") ?? true });
  await app.register(jwt, { secret: secret ?? "dev-only-secret-change-me-in-production-0000", sign: { expiresIn: "12h" } });

  app.decorate("auth", async (req: FastifyRequest) => {
    try {
      await req.jwtVerify();
    } catch {
      throw new HttpError(401, "Oturum geçersiz veya süresi doldu.");
    }
    // Pasife alınan ya da yetkisi değişen kullanıcı, eski oturumuyla devam edemesin
    const u = db.prepare("SELECT role, branch_id, active FROM users WHERE id=?").get(req.user.uid) as { role: AuthUser["role"]; branch_id: number; active: number } | undefined;
    if (!u?.active) throw new HttpError(401, "Kullanıcı hesabı pasif.");
    req.user.role = u.role;
    req.user.bid = u.branch_id;
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message, details: err.details });
    if (err instanceof ZodError)
      return reply.status(400).send({ error: "Geçersiz veri", details: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`) });
    const e = err as { statusCode?: number; message?: string };
    if (e.statusCode && e.statusCode < 500) return reply.status(e.statusCode).send({ error: e.message });
    app.log.error(err);
    return reply.status(500).send({ error: "Beklenmeyen bir hata oluştu." });
  });

  await app.register(coreRoutes, { prefix: "/api" });
  await app.register(stockRoutes, { prefix: "/api" });
  await app.register(customerRoutes, { prefix: "/api" });
  await app.register(saleRoutes, { prefix: "/api" });
  await app.register(voucherRoutes, { prefix: "/api" });
  await app.register(jobRoutes, { prefix: "/api" });
  await app.register(savingsRoutes, { prefix: "/api" });
  await app.register(financeRoutes, { prefix: "/api" });
  await app.register(purchaseRoutes, { prefix: "/api" });
  await app.register(marketplaceRoutes, { prefix: "/api" });
  await app.register(invoiceRoutes, { prefix: "/api" });
  await app.register(birfaturaSettingsRoutes, { prefix: "/api" });
  await app.register(birfaturaRoutes, { prefix: "/api" });

  app.addHook("onClose", async () => app.rates.stop());
  return app;
}
