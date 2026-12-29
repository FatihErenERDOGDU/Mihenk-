import bcrypt from "bcryptjs";
import { pathToFileURL } from "node:url";
import { MARK_PAID_SALES, openDb, type DB } from "./db.js";
import { addDays, nextBarcode } from "./domain.js";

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
  // Alt kategoriler: modelin milyemi ve işçiliği ürüne kendiliğinden gelir
  for (const [name, milyem, labor] of [["CNC BİLEZİK", 916, 45], ["ÖRGÜ BİLEZİK", 916, 60]] as const)
    db.prepare("INSERT INTO categories (store_id,name,parent_id,milyem,labor_milyem) VALUES (?,?,?,?,?)").run(store, name, catId["BİLEZİK"], milyem, labor);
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
    seedBackOffice(db, { store, branch: b1, owner });
    db.exec(MARK_PAID_SALES);
  }
}

/** Demo: giderler, kasa, pazaryeri siparişleri, toptancı alışı ve fatura örnekleri (oranlar örnektir) */
function seedBackOffice(db: DB, { store, branch, owner }: { store: number; branch: number; owner: number }) {
  db.prepare("INSERT INTO cash_movements (store_id,user_id,kind,amount_try,note,created_at) VALUES (?,?,'opening',?,?,datetime('now','localtime','-32 day'))").run(store, owner, 60_000_00, "Kasa açılışı");
  const expenses: [string, string, number, string, number][] = [
    ["Kira", "Dükkân kirası", 950_000, "transfer", 24],
    ["Elektrik", "Aylık fatura", 215_000, "transfer", 15],
    ["Ambalaj", "Kutu ve kese", 185_000, "cash", 9],
    ["Yemek", "Personel yemeği", 96_000, "cash", 2],
  ];
  for (const [category, description, amount, method, ago] of expenses)
    db.prepare("INSERT INTO expenses (store_id,branch_id,user_id,category,description,amount_try,method,expense_date) VALUES (?,?,?,?,?,?,?,date('now','localtime',?))").run(
      store, branch, owner, category, description, amount, method, `-${ago} day`,
    );

  const accounts: [string, number, number, number][] = [["trendyol", 30, 9_000, 7], ["hepsiburada", 35, 9_500, 14], ["n11", 25, 9_000, 10]];
  for (const [code, commission, shipping, days] of accounts)
    db.prepare("INSERT INTO marketplace_accounts (store_id,code,shop_name,commission_permille,shipping_try,payout_days,payout_business) VALUES (?,?,?,?,?,?,?)").run(store, code, "Mihenk Demo", commission, shipping, days, Number(code === "trendyol"));
  // Son satışların birkaçını pazaryeri siparişine çevir: [pazaryeri, durum, kaç gün önce teslim, ödendi mi]
  const orders: [string, string, number | null, boolean][] = [["trendyol", "delivered", 4, false], ["hepsiburada", "delivered", 16, false], ["trendyol", "shipped", null, false], ["n11", "delivered", 20, true]];
  const sales = db.prepare("SELECT id, total_try FROM sales WHERE store_id=? AND customer_id IS NULL ORDER BY id LIMIT 4").all(store) as { id: number; total_try: number }[];
  sales.forEach((s, i) => {
    const [code, status, ago, paid] = orders[i];
    const acc = accounts.find((a) => a[0] === code)!;
    const delivered = ago === null ? null : (db.prepare("SELECT date('now','localtime',?) AS d").get(`-${ago} day`) as { d: string }).d;
    // Pazaryeri fiyatı komisyonu karşılayacak kadar yüksek
    s.total_try = Math.round(s.total_try * 1.07);
    db.prepare("UPDATE sales SET channel=?, subtotal_try=?, total_try=?, total_has_mg=ROUND(?*1000.0/has_rate), created_at=datetime(created_at, ?) WHERE id=?").run(code, s.total_try, s.total_try, s.total_try, `-${ago ?? 0} day`, s.id);
    db.prepare("UPDATE sale_items SET price_try=? WHERE sale_id=?").run(s.total_try, s.id);
    db.prepare("UPDATE sale_payments SET method='transfer', amount_try=? WHERE sale_id=?").run(s.total_try, s.id);
    db.prepare(
      `INSERT INTO marketplace_orders (store_id,sale_id,marketplace,order_no,commission_try,shipping_try,status,delivered_at,due_date,paid_at)
       VALUES (?,?,?,?,?,?,?,?,?,CASE WHEN ? THEN date('now','localtime','-8 day') END)`,
    ).run(store, s.id, code, `DEMO-${1001 + i}`, Math.round((s.total_try * acc[1]) / 1000), acc[2], status, delivered, delivered && addDays(delivered, acc[3], code === "trendyol"), Number(paid));
  });

  // Stoktaki birkaç ürün pazaryerlerinde de satışta
  db.prepare("INSERT INTO product_listings SELECT id,'trendyol' FROM products WHERE store_id=? AND status='in_stock' AND pricing='gram' ORDER BY id LIMIT 8").run(store);
  db.prepare("INSERT INTO product_listings SELECT id,'hepsiburada' FROM products WHERE store_id=? AND status='in_stock' AND pricing='gram' ORDER BY id LIMIT 4").run(store);

  const supplier = Number(db.prepare("INSERT INTO customers (store_id,kind,name,phone,city) VALUES (?,'supplier','Örnek Toptan Kuyumculuk','02120000000','İstanbul')").run(store).lastInsertRowid);
  const has = 9_460;
  const purchase = Number(
    db
      .prepare("INSERT INTO purchases (store_id,branch_id,user_id,supplier_id,doc_no,purchase_date,payment,total_has_mg,item_count) VALUES (?,?,?,?,'IRS-101',date('now','localtime','-5 day'),'account',?,2)")
      .run(store, branch, owner, supplier, has * 2).lastInsertRowid,
  );
  const cat = db.prepare("SELECT id FROM categories WHERE store_id=? AND name='BİLEZİK'").get(store) as { id: number };
  for (let i = 0; i < 2; i++)
    db.prepare("INSERT INTO products (store_id,branch_id,barcode,name,category_id,pricing,milyem,weight_mg,labor_milyem,cost_has_mg,purchase_id) VALUES (?,?,?,'22 Ayar Mega Bilezik',?,'gram',916,10000,60,?,?)").run(
      store, branch, nextBarcode(db, store), cat.id, has, purchase,
    );
  db.prepare("INSERT INTO ledger (store_id,customer_id,currency,amount,kind,ref_type,ref_id,user_id,note) VALUES (?,?,'HAS',?,'purchase','purchase',?,?,?)").run(store, supplier, -has * 2, purchase, owner, `Alış #${purchase} · IRS-101`);
}

// Windows yolları (C:\...) için de doğru çalışan "doğrudan çalıştırıldı mı" kontrolü
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = openDb();
  seed(db);
  console.log("Demo veriler yüklendi. Giriş: demo@mihenk.app / demo1234");
}
