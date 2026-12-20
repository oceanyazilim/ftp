# Excel ile dağıtım

Panel yayın başına bir çalışma kitabı üretir. excel_example (1).xlsx dosyasındaki
17 Rusça sütun zvonko-excel-ru-v2 sürümünde korunur. Örnekteki eski FTP
bağlantıları yerine yazılı yanıtın 5 ve 6. maddelerindeki göreli yollar kullanılır.
İlk sıfırların kaybolmaması için sıfırla başlayan UPC metin olarak yazılır.
Telif payı sayısal 1, tarih Excel tarihidir. Sheet1 veri sayfası, Лист1 boştur.

## Yerel test profili

| Kural | Değer |
| --- | --- |
| PROFILE_DELIVERY_METHOD | excel+sftp |
| PROFILE_EXCEL_TEMPLATE | zvonko-excel-ru-v2 |
| PARTNER_EXCEL_SUBMISSION_METHOD | sftp |
| PARTNER_EXCEL_REMOTE_PATH_RULE | {release_folder} |
| PARTNER_MEDIA_REFERENCE_FORMAT | resources/{file} |
| PARTNER_RELEASE_FOLDER_RULE | {upc}_{delivery} |
| PARTNER_ASSET_NAMING_RULE | track_{n}.wav;cover.jpg |
| PARTNER_EXCEL_FILENAME_RULE | {upc}.xlsx |
| PARTNER_IMPORT_TRIGGER | automatic |
| PARTNER_ACKNOWLEDGEMENT_METHOD | manual |
| PARTNER_REDELIVERY_POLICY | rejected_only |

Son altı ayar test içindir. Dosya adları önerilen karakterlerle üretilir.
Her yeni pakete ait klasör UTC zamanıyla ayrılır. Reddedilmiş bir yayın düzeltildiğinde
mevcut dosyaların üzerine yazılmaz. Sonucu beklenen veya kabul edilen paket tekrar gönderilmez.

## Bağlantı ve kabul

1. Yönetici, hesap parolasını ve özel anahtarı SFTP ayarlarından tanımlar.
   Sunucunun SHA-256 parmak izini ayrı bir kanaldan teyit eder. Anahtar ve parola depoya eklenmez.
2. Test için ayrılan hedef klasörü hesap yetkilisiyle teyit edin. TEST etiketi tek başına
   bağlantıyı yerel hale getirmez. Açık gönderim onayı seçilen sunucuya aktarımı başlatır.
3. Önce kaynaklar, ardından XLSX yüklenir. Aktarım sonucu ve dosya
   boyutları teslimat ekranında görülür. Hesapta taslağı UPC ile arayın ve
   ses, kapak, sanatçı, haklar ve tarihleri kontrol edip sonucu kaydedin.
4. Örnek paketin onayı gelmeden canlı bağlantıyı açmayın. Excel için ayrıca
   bir tamamlanma işareti, otomatik sonuç dosyası veya yayınlama API’si belgelenmedi.
   Canlıya geçerken klasör ve dosya adlarını ve Excel tetikleme biçimini teyit edin.
5. DDEX alternatifinin akışı [DDEX belgesinde](ddex-ern4.md) yer alır.
   XML ve Excel aynı içerik için birlikte gönderilmez. XML sonucu başarılı olsa
   bile mağazada yayınlandığı sonucuna varılamaz.
