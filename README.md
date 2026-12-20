# Ocean Delivery

Self-hosted, tarayıcı tabanlı müzik dağıtım yönetim platformu. Yayın hazırlama, metadata
doğrulama, Zvonko Digital Excel şablonu üretimi ve **yalnızca açık kullanıcı onayıyla**
SFTP teslimatı yapar. Kapsam: **Excel + SFTP** veya **DDEX ERN 4.3.2 + SFTP** (partner kuralıyla seçilir;
mağazalara doğrudan teslimat yoktur). DDEX ayrıntıları: [docs/ddex-ern4.md](docs/ddex-ern4.md). Yeni Excel profili ve test onayı için [Excel ile dağıtım](docs/excel-intake.md).

Akış: Yayın oluştur → metadata + WAV + kapak → doğrula → paket önizleme → paketi hazırla
(ağ bağlantısı yok) → **açık onay** → worker SFTP yüklemesi → boyut doğrulaması →
partner onayı bekleniyor → kabul / ret (manuel kaydedilir).

> Önceki Windows masaüstü uygulaması (Rust/Tauri) `legacy/desktop/` altında korunuyor.
> İş mantığı (Excel sözleşmesi, doğrulama, adlandırma, kural kapıları, aktarım motoru)
> TypeScript'e taşındı ve testleri de birlikte taşındı.

---

## Mimari

```
apps/web        Next.js 15 (App Router) — UI + API route'ları (Auth.js, Zod, CSRF, tenant kapsamı)
apps/worker     Node.js + BullMQ — medya inceleme, paket hazırlama, SFTP yükleme, import, rapor, bakım
packages/
  database      Prisma şeması (60 tablo), migration'lar (trigram indeksler, değiştirilemez audit tetikleyicisi)
  services      Alan servisleri (web ve worker ortak kullanır)
  metadata      UPC/ISRC, referans listeleri (partner tür listesi, ülkeler, 55 Zvonko mağazası), genel doğrulama
  partner-adapters/core            Adapter arayüzü, sürümlü RuleSet (PRODUCTION / TEST modu)
  partner-adapters/zvonko-digital  Zvonko adapter'ı: doğrulama, adlandırma, plan, paket, Excel
  excel         Zvonko şablon sözleşmesi (v1), ExcelJS yazıcı, bağımsız doğrulayıcı, güvenli import okuyucu
  delivery      ssh2 SFTP istemcisi (zorunlu host key), aktarım motoru (8 MiB onaylı checkpoint), kuyruk adları
  storage       StorageProvider (Local + S3/MinIO), WAV başlık çözümleyici, sharp ile kapak inceleme
  security      AES-256-GCM kasa (anahtar sürümü/rotasyon), Argon2id, SSRF koruması, imzalı token
  auth          Granüler izinler + 9 sistem rolü, kapsam çözümü
  validation    Paylaşılan Zod şemaları
docs/           Mimari, Dokploy, güvenlik, partner durumu, yedekleme
scripts/        bootstrap-admin, seed-reference, migrate-legacy, local-stack, check-secrets
tests/          unit, integration (PGlite + süreç içi SFTP sunucusu), e2e (Playwright)
```

Ayrıntılar: [docs/architecture.md](docs/architecture.md).

## Hızlı başlangıç (Docker'sız yerel geliştirme)

Gereksinim: Node.js ≥ 22.12.

```bash
npm ci
npm run db:generate
npm run build -w @ocean/web            # veya geliştirme modu için atlayın
OCEAN_ADMIN_EMAIL=admin@example.test OCEAN_ADMIN_PASSWORD='<güçlü parola>' \
  npx tsx scripts/local-stack.ts --prod --port 3311   # --prod olmadan: next dev
```

`local-stack` PostgreSQL yerine PGlite (WASM Postgres) kullanır, tüm migration'ları uygular,
ilk yöneticiyi oluşturur ve worker işlerini süreç içinde çalıştırır (`OCEAN_INLINE_JOBS=1`).
**Yalnızca geliştirme/test içindir**; production'da bu mod reddedilir.

## Production (Docker / Dokploy)

```bash
cp .env.example .env    # değerleri doldurun (Dokploy'da Environment ekranına girin)
docker compose up -d --build
# migrate servisi her deploy'da otomatik ve tek seferlik çalışır (prisma migrate deploy + referans veri)
docker compose run --rm -e OCEAN_ADMIN_EMAIL=you@example.com migrate npx tsx scripts/bootstrap-admin.ts
# ↑ ilk yönetici; parola etkileşimli sorulur (bkz. docs/deployment-dokploy.md)
```

Servisler: `ocean-web`, `ocean-worker`, `postgres`, `redis`, `minio` (+ tek seferlik `migrate`,
`minio-init`). Yalnızca `ocean-web` reverse proxy arkasından erişilebilir; PostgreSQL, Redis ve
MinIO port yayınlamaz. Adım adım: [docs/deployment-dokploy.md](docs/deployment-dokploy.md).

## Testler

```bash
npm test                    # vitest: unit + integration
npm run test:unit
npm run test:integration    # gerçek PostgreSQL (PGlite) + yerel SFTP test sunucusu
npm run test:e2e            # Playwright, kurulu Chrome ile; temiz yerel yığın açar
npm run lint:secrets
```

SFTP testleri hiçbir zaman partner sunucusuna bağlanmaz ve gerçek kimlik bilgisi gerektirmez.

## Yedekleme ve geri yükleme

`docker/backup.sh` PostgreSQL dökümü + nesne deposunu birlikte yedekler; `docker/restore.sh`
boş bir yığına geri yükler. Şifreleme ana anahtarı (`CREDENTIAL_ENCRYPTION_KEY`) yedeğe
**girmez** — ayrı saklayın. Geri yükleme sonrası *Settings → Storage → Check asset references*
eksik dosya referanslarını listeler. Ayrıntılar: [docs/operations.md](docs/operations.md).

## Masaüstü verisinin taşınması

```bash
npx tsx scripts/migrate-legacy.ts                     # dry run (varsayılan), rapor data/ altına yazılır
npx tsx scripts/migrate-legacy.ts --org <slug> --apply [--import-files]
```

Kaynak SQLite hiç değiştirilmez (geçici kopyası salt okunur açılır). `.env.local`, Windows
Credential Manager ve anahtar dosyaları **okunmaz/taşınmaz**; SFTP kimlik bilgileri web
arayüzünden yeniden girilir. Masaüstündeki “confirmed / user_confirmation” kurallar test
varsayılanıydı ve **TEST_ONLY** olarak aktarılır.

## Partner durumu (Zvonko Digital)

Teyit bekleyen kurallar, eksik bilgiler ve test/production modu: [docs/partner-zvonko-digital.md](docs/partner-zvonko-digital.md).
Kritik bir kural partnerce teyit edilmeden **production teslimatı bloke edilir**.
