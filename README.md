# Mihenk · Kuyumcu Yönetim Yazılımı

Kuyumcular için tezgâhta hızlı satış, has bazlı stok ve cari, MASAK/VUK uyumu, tamir takibi ve altın birikimi.

## Hızlı başlangıç

Gerekenler: [Node.js 22 LTS](https://nodejs.org) (Windows, macOS veya Linux)

```bash
npm run install:all   # bağımlılıkları kurar (ilk seferde birkaç dakika)
npm run seed          # demo mağaza: demo@mihenk.app / demo1234
npm run dev:server    # 1. terminal: API, http://localhost:3000
npm run dev:web       # 2. terminal: arayüz, http://localhost:5173
npm test              # API ve hesaplama testleri
```

Tarayıcıda http://localhost:5173 adresini açıp demo hesapla giriş yapın.
Geliştirme ortamında kurlar demo amaçlı kendiliğinden oynar; kapatmak için `MIHENK_RATE_SIMULATE=0`.

Tek terminalde çalıştırmak için: `npm run build` sonra `npm start` ve http://localhost:3000

## cPanel hosting paketi

`npm run build:hosting` komutu `hosting/paket/` klasörünü hazırlar. İçeriğini zipleyip hostinge yükleyin; adımlar `hosting/KURULUM.txt` dosyasında.

Alt yolda yayın için (örn. `https://ornek.com/kuyum360`): `MIHENK_BASE=/kuyum360 MIHENK_PUBLIC_URL=https://ornek.com/kuyum360 npm run build:hosting`. Arayüz, API ve BirFatura adresi bu yola göre derlenir; kurulum notu da bu adrese göre yazılır.

## Ücretsiz tanıtım sunucusu (Koyeb)

Kredi kartı istemeden, Frankfurt'ta tek tıkla kurulum:

[Koyeb'e yükle](https://app.koyeb.com/deploy?type=git&repository=github.com/FatihErenERDOGDU/Mihenk-&branch=main&builder=dockerfile&name=mihenk-demo&instance_type=free&regions=fra&ports=3000;http;/&env[MIHENK_DEMO]=1&env[MIHENK_RATE_SIMULATE]=1&env[MIHENK_DB]=/tmp/mihenk.db)

Ücretsiz sunucu 1 saat boş kalınca uyur; her açılışta demo veriler baştan yüklenir.

## Ücretsiz tanıtım sunucusu (Render)

Depodaki `render.yaml` dosyası Render.com'un ücretsiz planında herkese açık bir demo kurar:

1. [render.com](https://render.com) adresinde GitHub hesabınızla oturum açın ve bu depoya erişim verin.
2. **New → Blueprint** seçin, bu depoyu seçin ve **Apply** deyin. Gizli anahtar kendiliğinden üretilir.
3. Birkaç dakikada `https://mihenk-demo.onrender.com` benzeri bir adres açılır. Giriş: `demo@mihenk.app` / `demo1234`.

Notlar: ücretsiz sunucu 15 dakika boş kalınca uyur, ilk açılış 30-60 sn sürebilir. Disk kalıcı değildir; her uyanışta demo veriler (`MIHENK_DEMO=1`) baştan yüklenir, yani ziyaretçilerin yaptığı değişiklikler kendiliğinden sıfırlanır. Gerçek müşteri verisi için kullanmayın.

## Menü

| Başlık | Sayfalar |
|---|---|
| Mağaza | Kategoriler, Ürünler (görsel, SKU, marka, Excel/CSV), Alış (bireyden gider pusulası, toptancıdan alış), Satış |
| Finans | Giderler, Kasa (nakit hareketleri ve gün sonu sayımı), Kar-Zarar |
| Pazaryeri | Trendyol, Hepsiburada, N11, Pazarama, Amazon, İdefix, Hakediş Takibi |
| Muhasebe | Müşteriler, Fatura |
| Yönetim | Kullanıcılar, Entegrasyonlar, Ayarlar |
| Diğer (kapalı durur) | Altın Tamiri, Canlı Kur, Tamir Takip (Özet, sol üstteki logodan açılır) |

Dış bağlantı gerektiren kısımlar:

- **Pazaryerleri:** API bağlantısı yoktur. Siparişler elle girilir; stok, komisyon, hakediş ve kâr buradan hesaplanır. Ürün listesi CSV olarak indirilir.
- **Fatura:** GİB'e gönderim yoktur. Özel matrah ve KDV hesaplanır, fatura BirFatura'da, portalda veya başka bir entegratörde kesilir. BirFatura bağlıysa numara ve PDF kendiliğinden gelir, değilse numara elle yazılır.
- **Kasa:** ayrıca tutulmaz; nakit satış, alış, gider ve tahsilat kayıtlarından türetilir.

## BirFatura bağlantısı

Mihenk, BirFatura'nın [Özel Entegrasyon API](https://developers.birfatura.com/dokuman/ozel-entegrasyon-api) sözleşmesini (v1.0) uygular. İstekleri BirFatura atar, Mihenk cevaplar; bu yüzden Mihenk'in https ile açılan kalıcı bir adreste çalışması gerekir.

1. Entegrasyonlar → BirFatura bağlantısı: API şifresi oluşturup kopyalayın, mağaza bilgilerini doldurup bağlantıyı açın.
2. BirFatura'da Özel Entegrasyon mağazası açın; web sitesi adresini ve API şifresini girin.
3. Sipariş durumlarını getirip "Faturalanacak" durumunu seçin, satışları çekin.

| Servis | Mihenk'teki karşılığı |
|---|---|
| `POST /api/orderStatus` | 1 Faturalanacak, 2 Kargolandı |
| `POST /api/paymentMethods` | Satıştaki ödeme türleri, birden fazlaysa "Parçalı Ödeme" |
| `POST /api/orders` | Tarih aralığındaki faturasız, iptal edilmemiş satışlar |
| `POST /api/invoiceLinkUpdate` | Fatura no, tarih ve PDF bağlantısını satışa işler |
| `POST /api/orderCargoUpdate` | Kargo takip bilgisini satışa işler |

**Özel matrah:** BirFatura dokümanı bu senaryonun alanlarını açıklamıyor. Mihenk her ürünü iki satır gönderir: altın bedeli %0, işçilik ayarlardaki KDV oranıyla. İndirim satır fiyatlarından düşülmüş gider. BirFatura farklı bir biçim isterse yalnızca `server/src/routes/birfatura.ts` içindeki `toOrder` değişir.

## 1. aşamada olanlar

| Modül | Özellikler |
|---|---|
| Modüller | Perakende satış, Pazaryeri ve Fatura Ayarlar'dan ayrı ayrı açılıp kapanır; kapalı modülün menüsü ve sekmeleri görünmez |
| Alış hesabı | Cins, ayar, milyem, gram ve cm seçilir; maliyet = has altın × gram × milyem ÷ 1000. Ayara göre sabit işçilik bir kez yazılır, satış ve kâr kendiliğinden çıkar |
| Kanallar | Ürünler, Satış, Kar-Zarar ve Müşteriler Tümü / Mağaza / pazaryeri sekmeleriyle; günlük, haftalık, aylık kâr raporu (CSV ve yazdırma) |
| Pazaryeri kesintileri | Komisyon, hizmet bedeli, kargo, tahsilat bedeli ve stopaj; ödeme planı iş günü veya takvim günüyle Hakediş Takibi'nden |
| Özet | Bölüm bazında dönem seçimi, ciro (TL ve has), kâr ve marj, ciro grafiği, has pozisyonu (altın %1 oynarsa stok değeri ne olur), uyarılar |
| Hızlı satış | Barkod okutma, ürün arama, tek tıkla ziynet, fiyatı elle değiştirme, indirim, parçalı ödeme (nakit, kart, havale, taksit, veresiye, eski altınla bozdurma) |
| Uyum | 370.000 TL ve üzeri işlemde kimlik tespiti zorunluluğu, 30.000 TL üzeri işlemde nakit engeli, yüksek riskli müşteri uyarısı, eşikler ayarlardan değişir |
| Stok | Gram + ayar + işçilik (milyem) fiyatlama, adet bazlı ziynet, EAN-13 barkod ve etiket basma, hareketsiz ürünler, kategori dağılımı, hurda havuzu |
| Müşteri & cari | Bireysel, kurumsal, toptancı, atölye; TL, has, USD, EUR bakiyeleri; emanet altın, kapora, tahsilat; T.C. kimlik algoritma kontrolü |
| Kimlik tespiti | KVKK bilgilendirme onayı, NFC/elle yöntem, yaptırım listesi taraması, eşleşmede müşteri yüksek riske alınır |
| Gider pusulası | Taslak → kesinleştir, 7 gün kuralı uyarısı, stopaj oranı ayarı, yazdırma, alınan altın hurda havuzuna |
| Tamir & sipariş | Takip kodu, atölye, teslim tarihi, gecikme uyarısı, kapora cariye, müşteriye bildirim, herkese açık takip sayfası |
| Birikim & altın günü | TL yatır, o günün kuruyla grama çevir; hedef ve ilerleme; altın günü turları ve ödeme takibi |
| Kurlar | Canlı akış (SSE), lisanslı besleme adresi, elle giriş, HAS'tan otomatik 22/14 ayar kuru |
| Vitrin ekranı | Dükkân TV'si için tam ekran fiyat panosu (`/vitrin/<mağaza no>`) |
| Yönetim | Şubeler, kullanıcılar ve roller (sahip, müdür, tezgâh), tüm işlemlerin değiştirilemez kaydı |

## Teknik

- Sunucu: Node.js 22, TypeScript, Fastify, SQLite (better-sqlite3), Zod, JWT
- Web: React 19, Vite, TypeScript
- Tüm tutarlar tam sayıdır: TL kuruş, gram miligram, ayar milyem. Kayan nokta hatası olmaz.
- Güvenlik: bcrypt şifre, 5 hatalı girişte 5 dk kilit, rol bazlı yetki, mağaza bazında veri ayrımı, satılmış kayıt silinemez

## Sonraki aşamalar

2. Banka hareketleri ve otomatik eşleştirme, PostgreSQL'e geçiş
3. Mobil uygulama (patron ve tezgâh), müşteri uygulaması, WhatsApp kampanyaları, yapay zekâ (fotoğraftan ürün girişi, satış tahmini, doğal dille rapor)
4. Toptancı (B2B) modülü, e-ticaret ve Instagram katalog, sanal POS, muhasebe programı aktarımı

## Üretime almadan önce

- Eşikleri (370.000 TL, 30.000 TL, 7 gün, stopaj) mali müşavirinizle teyit edin.
- `data/sanctions.json` dosyasını resmi listelerle düzenli güncelleyin veya lisanslı tarama servisine bağlayın.
- Canlı kur için lisanslı veri sağlayıcı kullanın.
- Sunucuyu Türkiye'de barındırın (KVKK), günlük yedek alın, HTTPS kullanın.
