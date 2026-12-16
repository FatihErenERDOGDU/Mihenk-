import bcrypt from "bcryptjs";
import { pathToFileURL } from "node:url";
import { openDb, type DB } from "./db.js";
import { nextBarcode } from "./domain.js";

/** Demo mağaza: gerçekçi örnek verilerle doldurur. Çalıştırma: npm run seed */
export function seed(db: DB, opts: { withSales?: boolean } = {}) {
  const exists = db.prepare("SELECT id FROM stores LIMIT 1").get();
  if (exists) return;
  const store = Number(db.prepare("INSERT INTO stores (name, vkn) VALUES (?,?)").run("Mihenk Demo Kuyumculuk", "1234567890").lastInsertRowid);
  const b1 = Number(db.prepare("INSERT INTO branches (store_id,name,address) VALUES (?,?,?)").run(store, "Merkez", "Kapalıçarşı, Fatih / İstanbul").lastInsertRowid);
  db.prepare("INSERT INTO branches (store_id,name,address) VALUES (?,?,?)").run(store, "Bağdat Cad. Şubesi", "Kadıköy / İstanbul");
  const hash = bcrypt.hashSync("demo1234", 10);
  const owner = Number(
    db.prepare("INSERT INTO users (store_id,branch_id,name,email,password_hash,role) VALUES (?,?,?,?,?,?)").run(store, b1, "Eren Kaya", "demo@mihenk.app", hash, "owner").lastInsertRowid,
  );
  db.prepare("INSERT INTO users (store_id,branch_id,name,email,password_hash,role) VALUES (?,?,?,?,?,?)").run(store, b1, "Tezgâh Personeli", "kasa@mihenk.app", hash, "cashier");

  // Kurlar (kuruş). HAS'a bağlı ayar kurları otomatik türetilir.
  const rates: [string, string, string, number | null, number | null, number, number, string][] = [
    ["HAS", "Has Altın", "gram", 1000, 1000, 654498, 657786, "manual"],
    ["GRAM", "Gram Altın", "piece", 995, 1000, 650000, 665000, "manual"],
    ["CEYREK", "Çeyrek", "piece", 916, 1750, 1060000, 1075700, "manual"],
    ["YARIM", "Yarım", "piece", 916, 3500, 2120000, 2150700, "manual"],
    ["TAM", "Tam", "piece", 916, 7000, 4240000, 4285600, "manual"],
    ["ATA", "Ata Lira", "piece", 916, 7216, 4380000, 4430000, "manual"],
    ["A22", "22 Ayar (g)", "gram", 916, 1000, 599520, 602500, "derived"],
    ["A14", "14 Ayar (g)", "gram", 585, 1000, 382880, 384800, "derived"],
    ["USD", "Dolar", "currency", null, null, 5000, 5024, "manual"],
    ["EUR", "Euro", "currency", null, null, 5610, 5636, "manual"],
  ];
  rates.forEach((r, i) =>
    db.prepare("INSERT INTO rates (store_id,code,label,unit,milyem,weight_mg,buy,sell,prev_sell,source,sort) VALUES (?,?,?,?,?,?,?,?,?,?,?)").run(store, ...r.slice(0, 7) as [string, string, string, number | null, number | null, number, number], r[6] - 900, r[7], i),
  );

  const cats = ["BİLEZİK", "KOLYE", "YÜZÜK", "KÜPE", "ZİNCİR", "SET", "ZİYNET"];
  const catId: Record<string, number> = {};
  for (const c of cats) catId[c] = Number(db.prepare("INSERT INTO categories (store_id,name) VALUES (?,?)").run(store, c).lastInsertRowid);
  const sup = Number(db.prepare("INSERT INTO suppliers (store_id,name,phone) VALUES (?,?,?)").run(store, "Altınbaş Toptan", "02125550000").lastInsertRowid);

  const add = (name: string, cat: string, milyem: number, g: number, labor: number, pricing: "gram" | "piece" = "gram", rate: string | null = null) => {
    const weight = Math.round(g * 1000);
    const cost = Math.round((weight * (milyem + Math.round(labor / 2))) / 1000);
    db.prepare(
      `INSERT INTO products (store_id,branch_id,barcode,name,category_id,supplier_id,pricing,rate_code,milyem,weight_mg,labor_milyem,cost_has_mg,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?, datetime('now','localtime', ?))`,
    ).run(store, b1, nextBarcode(db, store), name, catId[cat], sup, pricing, rate, milyem, weight, labor, cost, `-${Math.floor(Math.random() * 120)} day`);
  };
  const models: [string, string, number, number, number][] = [
    ["22 Ayar Burma Bilezik", "BİLEZİK", 916, 15.2, 30],
    ["22 Ayar Trabzon Hasırı", "BİLEZİK", 916, 20.4, 45],
    ["22 Ayar Ajda Bilezik", "BİLEZİK", 916, 10.1, 25],
    ["14 Ayar Su Yolu Kolye", "KOLYE", 585, 4.3, 120],
    ["14 Ayar Harf Kolye", "KOLYE", 585, 2.1, 150],
    ["14 Ayar Tektaş Yüzük", "YÜZÜK", 585, 2.6, 180],
    ["22 Ayar Alyans", "YÜZÜK", 916, 4.8, 35],
    ["14 Ayar Halka Küpe", "KÜPE", 585, 1.9, 140],
    ["22 Ayar Forse Zincir", "ZİNCİR", 916, 12.5, 25],
    ["22 Ayar Gelin Seti", "SET", 916, 38.7, 60],
  ];
  for (let i = 0; i < 4; i++) for (const m of models) add(m[0], m[1], m[2], +(m[3] * (0.9 + Math.random() * 0.2)).toFixed(2), m[4]);
  for (let i = 0; i < 8; i++) add("Çeyrek Altın", "ZİYNET", 916, 1.75, 0, "piece", "CEYREK");
  for (let i = 0; i < 4; i++) add("Yarım Altın", "ZİYNET", 916, 3.5, 0, "piece", "YARIM");
  for (let i = 0; i < 3; i++) add("Tam Altın", "ZİYNET", 916, 7.0, 0, "piece", "TAM");

  const cust = (name: string, phone: string, tc: string | null, kyc: boolean, kind = "person") =>
    Number(
      db
        .prepare("INSERT INTO customers (store_id,kind,name,phone,tc_no,kyc_verified_at,kyc_method,address,city) VALUES (?,?,?,?,?,?,?,?,?)")
        .run(store, kind, name, phone, tc, kyc ? "2026-11-20 10:00:00" : null, kyc ? "nfc" : null, "Örnek Mah. 1. Sk. No:1", "İstanbul").lastInsertRowid,
    );
  const ayse = cust("Ayşe Yılmaz", "05321112233", "10000000146", true);
  const mehmet = cust("Mehmet Demir", "05334445566", null, false);
  const zeynep = cust("Zeynep Arslan", "05357778899", "10000000078", true);
  const fatma = cust("Fatma Şahin", "05361231234", null, false);
  const atolye = cust("Usta Atölye (Hasan Usta)", "05372223344", null, false, "workshop");

  db.prepare("INSERT INTO ledger (store_id,customer_id,currency,amount,kind,note,user_id) VALUES (?,?,?,?,?,?,?)").run(store, mehmet, "TRY", 1250000, "opening", "Devir bakiyesi", owner);
  db.prepare("INSERT INTO ledger (store_id,customer_id,currency,amount,kind,note,user_id) VALUES (?,?,?,?,?,?,?)").run(store, ayse, "HAS", -25000, "deposit_in", "Emanet 25 g has", owner);
  db.prepare("INSERT INTO ledger (store_id,customer_id,currency,amount,kind,note,user_id) VALUES (?,?,?,?,?,?,?)").run(store, atolye, "HAS", 48000, "opening", "Atölyedeki has", owner);

  db.prepare(
    "INSERT INTO jobs (store_id,branch_id,customer_id,kind,title,description,weight_in_mg,milyem,workshop_id,estimate_try,deposit_try,due_date,status,tracking_code) VALUES (?,?,?,?,?,?,?,?,?,?,?,date('now','+2 day'),?,?)",
  ).run(store, b1, zeynep, "repair", "Kolye zinciri lehim", "Kilit yanından kopuk", 5200, 585, atolye, 75000, 0, "in_workshop", "K7M2QP");
  db.prepare(
    "INSERT INTO jobs (store_id,branch_id,customer_id,kind,title,description,weight_in_mg,milyem,size,estimate_try,deposit_try,due_date,status,tracking_code) VALUES (?,?,?,?,?,?,?,?,?,?,?,date('now','-1 day'),?,?)",
  ).run(store, b1, fatma, "order", "İsimli yüzük (Elif)", "14 ayar, el yazısı", 3000, 585, "14", 1500000, 500000, "received", "R4T9XB");

  const acc = Number(db.prepare("INSERT INTO savings_accounts (store_id,customer_id,name,rate_code,target_mg) VALUES (?,?,?,?,?)").run(store, fatma, "Düğün birikimi", "GRAM", 50000).lastInsertRowid);
  db.prepare("INSERT INTO savings_movements (account_id,amount_try,rate,weight_mg,kind,created_at) VALUES (?,?,?,?,'deposit',date('now','-40 day'))").run(acc, 500000, 640000, 7812);
  db.prepare("INSERT INTO savings_movements (account_id,amount_try,rate,weight_mg,kind,created_at) VALUES (?,?,?,?,'deposit',date('now','-10 day'))").run(acc, 500000, 655000, 7634);

  const gd = Number(db.prepare("INSERT INTO gold_days (store_id,name,per_member_mg,period,start_date) VALUES (?,?,?,?,date('now','-35 day'))").run(store, "Komşular Altın Günü", 1750, "monthly").lastInsertRowid);
  [ayse, zeynep, fatma, mehmet].forEach((c, i) => db.prepare("INSERT INTO gold_day_members (gold_day_id,customer_id,turn) VALUES (?,?,?)").run(gd, c, i + 1));

  db.prepare(
    "INSERT INTO expense_vouchers (store_id,branch_id,user_id,seller_name,seller_tc,seller_address,purchase_date,total_try,total_has_mg,status,payment_method) VALUES (?,?,?,?,?,?,date('now','-9 day'),?,?,'draft','transfer')",
  ).run(store, b1, owner, "Ali Veli", "10000000146", "Merkez Mah. Gül Sk. 5 Fatih", 7800000, 12824);

  if (opts.withSales !== false) {
    const products = db.prepare("SELECT id, weight_mg, milyem, labor_milyem, cost_has_mg FROM products WHERE pricing='gram' ORDER BY random() LIMIT 14").all() as {
      id: number; weight_mg: number; milyem: number; labor_milyem: number; cost_has_mg: number;
    }[];
    products.forEach((p, i) => {
      const has = Math.round((p.weight_mg * (p.milyem + p.labor_milyem)) / 1000);
      const price = Math.round((has * 657786) / 1000);
      const when = `-${Math.floor(i * 2.1)} day`;
      const sid = Number(
        db
          .prepare(
            "INSERT INTO sales (store_id,branch_id,user_id,customer_id,subtotal_try,total_try,total_has_mg,cost_has_mg,has_rate,created_at) VALUES (?,?,?,?,?,?,?,?,?,datetime('now','localtime',?))",
          )
          .run(store, b1, owner, i % 3 === 0 ? zeynep : null, price, price, has, p.cost_has_mg, 657786, when).lastInsertRowid,
      );
      db.prepare("INSERT INTO sale_items (sale_id,product_id,description,qty,milyem,weight_mg,labor_milyem,has_mg,cost_has_mg,price_try) SELECT ?,id,name,1,milyem,weight_mg,labor_milyem,?,cost_has_mg,? FROM products WHERE id=?").run(sid, has, price, p.id);
      db.prepare("INSERT INTO sale_payments (sale_id,method,amount_try) VALUES (?,?,?)").run(sid, i % 2 ? "card" : "transfer", price);
      db.prepare("UPDATE products SET status='sold', sold_at=datetime('now','localtime',?) WHERE id=?").run(when, p.id);
    });
  }
}

// Windows yolları (C:\...) için de doğru çalışan "doğrudan çalıştırıldı mı" kontrolü
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = openDb();
  seed(db);
  console.log("Demo veriler yüklendi. Giriş: demo@mihenk.app / demo1234");
}
