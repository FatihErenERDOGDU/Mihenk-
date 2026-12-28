import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { openDb } from "../src/db.js";
import { seed } from "../src/seed.js";

describe("alt yolda yayın (MIHENK_BASE_PATH)", () => {
  afterEach(() => {
    delete process.env.MIHENK_BASE_PATH;
  });

  it("öneki atar, öneki zaten atılmış istekleri de karşılar", async () => {
    process.env.MIHENK_BASE_PATH = "/kuyum360";
    const db = openDb(":memory:");
    seed(db, { withSales: false });
    const app = await buildApp(db, { jwtSecret: "test-secret-test-secret-test-secret-123" });
    const login = { email: "demo@mihenk.app", password: "demo1234" };
    const a = await app.inject({ method: "POST", url: "/kuyum360/api/auth/login", payload: login });
    expect(a.statusCode).toBe(200);
    const b = await app.inject({ method: "POST", url: "/api/auth/login", payload: login });
    expect(b.statusCode).toBe(200);
    const c = await app.inject({ method: "GET", url: "/kuyum360/api/public/rates/1?x=1" });
    expect(c.statusCode).toBe(200);
    // Benzer ama farklı yol öneki atılmaz
    const d = await app.inject({ method: "GET", url: "/kuyum3600/api/public/rates/1" });
    expect(d.statusCode).toBe(404);
    await app.close();
  });
});
