# Ocean Delivery

Windows üzerinde tamamen yerel çalışan müzik yayını hazırlama ve teslimat uygulaması.
Yayınları hazırlar, doğrular, Zvonko Digital'in Excel şablonunu üretir ve **yalnızca
kullanıcı "Gönder" dediğinde** SFTP sunucusuna yükler.

Kapsam: **Excel + SFTP**. DDEX XML, DPID, platformlara doğrudan dağıtım yoktur.

Akış: Yayın oluştur → parça ve kapak ekle → metadata gir → doğrula → teslimat paketini
önizle → paket hazırla (Excel üretilir) → **Gönder** → sonuç ve geçmiş kaydedilir.

---

## Çalıştırma ve derleme

Gereksinimler (yalnızca geliştirme için): Rust (stable, MSVC), Node.js 20+, Visual Studio
Build Tools (C++), WebView2 (Windows 10/11'de hazır gelir).

```powershell
npm install                 # frontend bağımlılıkları (geliştirme anında indirilir)
npm run tauri dev           # geliştirme modu
npm run tauri build         # Windows kurulum paketleri (NSIS .exe + MSI)

# testler
cd src-tauri
cargo test                  # birim + entegrasyon (yerel SFTP test sunucusu) + gizlilik testleri
cd ..
npm run typecheck           # TypeScript
```

Kurulum çıktıları:

- `src-tauri/target/release/bundle/nsis/Ocean Delivery_0.1.0_x64-setup.exe` (kullanıcı başına kurulum, yönetici izni gerekmez)
- `src-tauri/target/release/bundle/msi/Ocean Delivery_0.1.0_x64_tr-TR.msi`

Paket indirme bağlantıları (npm, crates.io, NSIS/WiX araçları) **yalnızca derleme
sırasında** kullanılır. Çalışan uygulama kendiliğinden hiçbir dış adrese bağlanmaz:
güncelleme kontrolü, telemetri, analiz veya uzaktan hata raporlama yoktur. Tek ağ
bağlantısı, kullanıcının başlattığı SFTP işlemleridir ("Bağlantıyı test et" ve "Gönder").

---

## İlk açılışta girilecek ayarlar

Ayarlar iki yerden gelebilir: uygulama içindeki **Bağlantı ve ayarlar** ekranı veya
`.env.local` dosyası. Dosya şu sırayla aranır:

1. `%APPDATA%\com.oceandelivery.desktop\.env.local`
2. Uygulama `.exe` dosyasının bulunduğu klasör
3. (yalnız geliştirme derlemesi) proje kökü

Şablon: [`.env.local.example`](.env.local.example). Gizli değerler belgede yalnızca yer
tutucu olarak gösterilir:

| Alan | Yer tutucu | Not |
|---|---|---|
| Sunucu | `sftp.zvonkodigital.ru` | Kesin |
| Kullanıcı | `lost_label` | Kesin. Yayının label adını **belirlemez** |
| Uzak dizin | `/upload` | Kesin |
| Port | `{{LOCAL_SFTP_PORT}}` | 22 varsayılmaz |
| Yöntem | `{{LOCAL_AUTH_METHOD}}` | `key`, `password` veya `key+password` |
| Hesap parolası | `{{LOCAL_ACCOUNT_PASSWORD}}` | Güvenli kasada saklanması önerilir |
| Özel anahtar yolu | `{{LOCAL_PRIVATE_KEY_PATH}}` | OpenSSH anahtarı, uzantıdan bağımsız (`.dat` desteklenir) |
| Anahtar parolası | `{{LOCAL_KEY_PASSPHRASE}}` | Hesap parolasından ayrı alan |

İlk açılışta yapılacaklar:

1. **Bağlantı ve ayarlar** → sunucu, port, kullanıcı, uzak dizin, yöntem → **Kaydet**.
2. Özel anahtar dosyasını seçin (kopyalanmaz, yalnızca yolu saklanır).
3. Parola / anahtar parolası → "Bu cihazda güvenli sakla" (Windows Credential Manager)
   veya "Yalnızca bu oturum için kullan".
   Parolalar `.env.local` dosyasından okunduysa uygulama bir uyarı gösterir; tek tıkla
   Credential Manager'a taşıyıp dosyadaki satırları boşaltabilirsiniz.
4. **Bağlantıyı test et** → sunucunun SHA-256 parmak izi gösterilir → partnerden teyit
   edin → **Güven ve kaydet**. Host key doğrulaması atlanamaz; kayıtlı anahtar değişirse
   bağlantı durur.
5. Partner kurallarını gözden geçirin (aşağıda).

---

## Partner kuralları: kesin, gizli ve teyit bekleyen

**Kesin profil kuralları (kodda sabit):** Excel + SFTP; WAV; 1400×1400 JPG kapak;
şablon sütunları/sırası; hak payı %100 (Excel'de sayısal 1, `0%` biçimi); enstrümantal
parçada söz yazarı yok; varsayılan tür Electronic (değiştirilebilir); dünya geneli `WW`;
iç katalog kodu ≤ 10 karakter.

**Teyit bekleyen kurallar** `partner-rules.toml` dosyasından içe aktarılır veya
uygulamada düzenlenir. Her kuralın `value / status / source / confirmed_at / note`
alanları vardır. `confirmed` olmayan kural canlı teslimatta kullanılmaz ve arayüzde
"Partner teyidi bekleniyor" olarak görünür. Kullanıcı teyidi mavi, partner mesajıyla
teyit yeşil rozetle ayrılır.

| Kural | Mevcut değer (test varsayılanı) | Durum |
|---|---|---|
| `{{PARTNER_RELEASE_FOLDER_RULE}}` | `{upc}` → `/upload/<UPC>/` | Kullanıcı teyidi (test) |
| `{{PARTNER_ASSET_NAMING_RULE}}` | `track_{nnn}.wav;image.jpg` | Kullanıcı teyidi (test) |
| `{{PARTNER_EXCEL_FILENAME_RULE}}` | `{upc}.xlsx` | Kullanıcı teyidi (test) |
| `{{PARTNER_EXCEL_SUBMISSION_METHOD}}` | `sftp` | Kullanıcı teyidi (test) |
| `{{PARTNER_EXCEL_REMOTE_PATH_RULE}}` | `{release_folder}` | Kullanıcı teyidi (test) |
| `{{PARTNER_MEDIA_REFERENCE_FORMAT}}` | `ftp://{host}{root}/{folder}/{file}` | Kullanıcı teyidi (test) |
| `{{PARTNER_IMPORT_TRIGGER}}` | `automatic` | Kullanıcı teyidi (test) |
| `{{PARTNER_COMPLETION_MARKER_SPEC}}` | — | Uygulanmaz |
| `{{PARTNER_STAGING_POLICY}}` | `none` (Excel en son yüklenir) | Kullanıcı teyidi (test) |
| `{{PARTNER_REDELIVERY_POLICY}}` | — | **Teyit bekliyor**: aynı UPC yeniden gönderilemez |
| `{{PARTNER_ACKNOWLEDGEMENT_METHOD}}` | `manual` | Kullanıcı teyidi (test) |
| `{{PARTNER_HOST_KEY_FINGERPRINT}}` | — | İlk bağlantıda gösterilir, teyit edilip kaydedilir |
| `{{PARTNER_PRODUCER_MAPPING}}` | — | Uygulanmaz (prodüktör asla besteciye kopyalanmaz) |

Kural değiştiğinde yayın taslakları etkilenmez. Önceden hazırlanmış paketler eski
kural parmak izini taşır, gönderilmeden önce yeniden hazırlanmaları istenir.

---

## Güvenlik ve yerel veri

- **SQLite veritabanı şifreli değildir.** `%APPDATA%\com.oceandelivery.desktop\catalog.sqlite`
  içinde durur ve Windows kullanıcı profilinin dosya izinleriyle korunur. Bilgisayara
  erişimi olan biri katalog verisini okuyabilir. Parolalar veritabanında tutulmaz.
- Parolalar ve anahtar parolaları Windows Credential Manager'da tutulur (servis adı
  `OceanDelivery`). Kasa kullanılamıyorsa düz metne düşülmez, işlem hata verir.
- `.env.local` düz metin bir dosyadır. Uygulama içindeki parolaları yalnızca bellekte
  tutar ve güvenli kasaya taşımayı önerir.
- Özel anahtarın içeriği arayüze, loglara, Excel'e veya pakete hiçbir zaman girmez.
- Frontend'in dosya sistemi, kabuk, HTTP veya dialog yetkisi yoktur. Bütün dosya, ağ ve
  credential işlemleri Rust komutlarıyla yürür. CSP `default-src 'self'` şeklindedir ve
  uzak içerik çalıştırılmaz.
- Loglar, teslimat geçmişi ve tanılama çıktısı temizlenir: kayıtlı gizli değerler
  `***` olur, credential içeren URL'ler maskelenir, ev dizini `%USERPROFILE%` olarak
  kısaltılır, anahtar blokları silinir.
- Yedeklerde anahtar, parola ve anahtar dosyası yolu bulunmaz.

## Teslimat davranışı

- Kaynak WAV ve kapak dosyaları değiştirilmez. Paket `packages/<teslimat-id>/` altına
  güvenli ASCII adlı kopyalar olarak hazırlanır, her dosyanın SHA-256 değeri kaydedilir
  ve dosyalar salt okunur yapılır. `manifest.json` yerel kayıttır, sunucuya gönderilmez.
- Yükleme sırası: WAV'lar → kapak → Excel. Yüklemeden önce yerel paketin SHA-256
  değerleri yeniden doğrulanır.
- Uzak doğrulama **yalnızca boyut karşılaştırmasıdır**. Sunucu hash sağlamadığı için
  "kriptografik olarak doğrulandı" denmez.
- Kaldığı yerden devam yalnızca onaylı kontrol noktalarından yapılır (her 8 MiB'ta
  bekleyen yazma onayları alınır). Ardışık SFTP yazmaları nedeniyle uzak dosya boyutu
  kesintisiz yazılmış bir ön eki garanti etmez.
- Ağ hatalarında sınırlı ve artan beklemeli tekrar deneme yapılır. Kimlik doğrulama,
  izin, host key ve çakışma hatalarında tekrar denenmez.
- Uzak dosyalar hiçbir zaman silinmez. Mevcut bir dosyanın üzerine yalnızca açıkça
  seçilmiş ve politikası teyitli bir yeniden teslimatta yazılır.
- "Yüklendi — partner onayı bekleniyor", partner kabulü anlamına gelmez. Kabul ve red
  sonucu elle kaydedilir.
