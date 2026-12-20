// Merkezi arayüz metinleri. Yeni dil eklemek için `dictionaries` içine aynı anahtarlarla
// bir sözlük ekleyin. Partnerin Excel başlıkları çevrilmez (backend'de sabit).

const tr = {
  "app.name": "Ocean Delivery",
  "nav.releases": "Yayınlar",
  "nav.new": "Yeni yayın",
  "nav.queue": "Aktarım kuyruğu",
  "nav.history": "Teslimat geçmişi",
  "nav.settings": "Bağlantı ve ayarlar",
  "nav.localOnly": "Yerel çalışır · telemetri yok",

  "common.save": "Kaydet",
  "common.saved": "Kaydedildi",
  "common.cancel": "Vazgeç",
  "common.delete": "Sil",
  "common.add": "Ekle",
  "common.remove": "Kaldır",
  "common.close": "Kapat",
  "common.refresh": "Yenile",
  "common.loading": "Yükleniyor…",
  "common.none": "—",
  "common.search": "Ara",
  "common.yes": "Evet",
  "common.no": "Hayır",
  "common.unsaved": "Kaydedilmemiş değişiklikler var",

  "readiness.draft": "Taslak",
  "readiness.needs_validation": "Doğrulama gerekli",
  "readiness.ready": "Hazır",

  "status.ready": "Hazır (paket)",
  "status.queued": "Kuyrukta",
  "status.uploading": "Yükleniyor",
  "status.paused": "Duraklatıldı",
  "status.failed": "Başarısız",
  "status.cancelled": "İptal edildi",
  "status.uploaded_awaiting": "Yüklendi — partner onayı bekleniyor",
  "status.accepted": "Partner tarafından kabul edildi",
  "status.rejected": "Partner tarafından reddedildi",

  "releases.title": "Yayınlar",
  "releases.empty": "Henüz yayın yok. “Yeni yayın” ile başlayın.",
  "releases.searchPlaceholder": "Ad, sanatçı veya UPC ara",
  "releases.filterAll": "Tümü",
  "releases.col.title": "Yayın",
  "releases.col.upc": "UPC",
  "releases.col.tracks": "Parça",
  "releases.col.local": "Yerel hazırlık",
  "releases.col.delivery": "Son teslimat",

  "editor.tab.info": "Yayın bilgileri",
  "editor.tab.tracks": "Parçalar",
  "editor.tab.artwork": "Kapak",
  "editor.tab.deliver": "Kontrol ve teslimat",
  "editor.newTitle": "Yeni yayın",
  "editor.deleteConfirm": "Bu yayın yerel katalogdan silinsin mi? Kaynak dosyalar silinmez.",

  "field.upc": "UPC",
  "field.title": "Yayın adı",
  "field.releaseArtists": "Yayın sanatçıları",
  "field.label": "Label adı",
  "field.date": "Orijinal yayın tarihi",
  "field.territories": "Bölgeler",
  "field.catalog": "İç katalog kodu",
  "field.notes": "Yerel notlar (teslim edilmez)",
  "field.isrc": "ISRC",
  "field.trackTitle": "Parça adı",
  "field.trackArtists": "Parça sanatçıları",
  "field.composers": "Besteciler",
  "field.lyricists": "Söz yazarları",
  "field.producers": "Prodüktörler (yalnızca yerel)",
  "field.instrumental": "Enstrümantal",
  "field.genre": "Tür",
  "field.wav": "WAV dosyası",

  "hint.upc": "12 veya 13 hane. Baştaki sıfırlar korunur.",
  "hint.label": "Bağlantı kullanıcı adından bağımsızdır.",
  "hint.catalog": "En fazla 10 karakter.",
  "hint.territories": "Dünya geneli hak varsa WW seçin. Otomatik dünya geneli varsayılmaz.",
  "hint.producers": "Excel şablonunda prodüktör sütunu yok. Bu bilgi besteci alanına kopyalanmaz.",
  "hint.composersVerify": "Besteciyi ayrıca doğrulayın; prodüktörle aynı kişi olduğu varsayılmaz.",
  "hint.instrumental": "İşaretliyse söz yazarı boş bırakılabilir.",
  "hint.share": "Hak payı bu partner profilinde her zaman %100 olarak yazılır (sanatçı gelir paylaşımı değildir).",

  "tracks.add": "WAV ekle",
  "tracks.addEmpty": "Boş parça ekle",
  "tracks.empty": "Henüz parça yok.",
  "tracks.drag": "Sürükleyerek sıralayın",
  "tracks.chooseWav": "WAV seç",
  "tracks.changeWav": "Değiştir",

  "artwork.choose": "Kapak seç",
  "artwork.change": "Kapağı değiştir",
  "artwork.source": "Kaynak dosya (değiştirilmez)",
  "artwork.delivery": "Teslimat kopyası",
  "artwork.convert": "1400×1400 JPG kopya üret",
  "artwork.bg": "Şeffaf alan arka planı",
  "artwork.okAsIs": "Kaynak 1400×1400 JPG; teslimatta yalnızca EXIF/GPS gibi metadata temizlenmiş kopya kullanılır.",
  "artwork.upscaleWarn": "Küçük görselin büyütülmesi kaliteyi artırmaz.",
  "artwork.notSquare": "Kare olmayan görsel otomatik kırpılmaz veya esnetilmez. Kare bir görsel seçin.",

  "validate.title": "Doğrulama",
  "validate.run": "Yeniden doğrula",
  "validate.errors": "Hatalar",
  "validate.warnings": "Uyarılar",
  "validate.none": "Sorun bulunmadı.",
  "validate.goto": "Alana git",

  "deliver.target": "Hedef",
  "deliver.files": "Gönderilecek dosyalar",
  "deliver.excel": "Excel satır özeti",
  "deliver.excelPending": "Teyit bekleniyor",
  "deliver.total": "Toplam boyut",
  "deliver.redelivery": "Yeniden teslimat",
  "deliver.missingRules": "Eksik partner ayarları",
  "deliver.prepare": "Teslimat paketini hazırla",
  "deliver.send": "Gönder",
  "deliver.sendHint": "Gönder düğmesine basmadan hiçbir dosya yüklenmez.",
  "deliver.uploadedNote": "“Yüklendi”, partner kabulü veya mağazada yayın anlamına gelmez.",

  "queue.title": "Aktarım kuyruğu",
  "queue.empty": "Kuyrukta teslimat yok.",
  "queue.pause": "Duraklat",
  "queue.resume": "Devam et",
  "queue.cancel": "İptal et",
  "queue.retry": "Tekrar dene",
  "queue.send": "Gönder",

  "history.title": "Teslimat geçmişi",
  "history.empty": "Henüz teslimat yok.",
  "history.markAccepted": "Kabul edildi olarak işaretle",
  "history.markRejected": "Reddedildi olarak işaretle",
  "history.manualNote": "Partner geri bildirim API'si yok; sonucu partnerden aldığınız bilgiyle elle kaydedin.",

  "settings.title": "Bağlantı ve ayarlar",
  "settings.connection": "SFTP bağlantısı",
  "settings.credentials": "Kimlik bilgileri",
  "settings.hostKey": "Sunucu kimliği (host key)",
  "settings.rules": "Partner teslimat kuralları",
  "settings.backup": "Yedekleme ve tanılama",
  "settings.privacy": "Gizlilik ve yerel veri",
  "settings.test": "Bağlantıyı test et",

  "secret.session": "Bu oturum için bellekte",
  "secret.stored": "Bu cihazda güvenli saklanıyor (Windows Credential Manager)",
  "secret.env_file": ".env.local dosyasından okundu (düz metin)",
  "secret.missing": "Yok",
  "secret.store_unavailable": "Güvenli kasa kullanılamıyor",

  "rule.unconfirmed": "Partner teyidi bekleniyor",
  "rule.confirmed": "Teyit edildi",
  "rule.not_applicable": "Uygulanmaz",
  "rule.source.manual": "Elle",
  "rule.source.partner_message": "Partner mesajı",
  "rule.source.user_confirmation": "Kullanıcı teyidi",
} as const;

export type MsgKey = keyof typeof tr;
const dictionaries: Record<string, Record<MsgKey, string>> = { tr };
let current = "tr";

export function t(key: MsgKey, params?: Record<string, string | number>): string {
  let s: string = dictionaries[current]?.[key] ?? tr[key] ?? key;
  if (params) for (const [k, v] of Object.entries(params)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

export function statusText(s: string): string {
  return t(`status.${s}` as MsgKey);
}

export const RULE_LABELS: Record<string, { title: string; help: string; impact: string; example: string }> = {
  release_folder: {
    title: "Yayın klasörü kuralı",
    help: "Her yayın /upload altında ayrı klasöre mi gidecek; klasör adı hangi kurala göre?",
    impact: "Canlı teslimat hedefini belirler.",
    example: "{upc} veya {catalog}",
  },
  asset_naming: {
    title: "Dosya adı kuralı",
    help: "WAV ve kapak için ad düzeni (parça_deseni;kapak_adı).",
    impact: "Nihai dosya adlarını belirler.",
    example: "track_{nnn}.wav;image.jpg",
  },
  excel_filename: {
    title: "Excel dosya adı",
    help: "Excel için zorunlu ad var mı?",
    impact: "Teslim edilecek Excel adını belirler.",
    example: "{upc}.xlsx",
  },
  excel_submission_method: {
    title: "Excel teslim yöntemi",
    help: "sftp, email veya başka bir yöntem.",
    impact: "sftp değilse Excel yüklenmez, yerel dosya olarak verilir.",
    example: "sftp",
  },
  excel_remote_path: {
    title: "Excel uzak klasörü",
    help: "Excel SFTP'ye gidiyorsa hangi klasöre?",
    impact: "Yalnızca SFTP ile Excel tesliminde gerekir.",
    example: "{release_folder}",
  },
  media_reference_format: {
    title: "Excel medya referans biçimi",
    help: "WAV/JPG sütunları için bağlantı şablonu. Değişkenler: {host} {root} {folder} {file} {path}",
    impact: "Nihai Excel üretimini belirler.",
    example: "ftp://{host}{root}/{folder}/{file}",
  },
  import_trigger: {
    title: "İşlem başlatma yöntemi",
    help: "automatic, notify veya marker_file.",
    impact: "Teslimatı tamamlama adımını belirler.",
    example: "automatic",
  },
  completion_marker: {
    title: "İşaret dosyası",
    help: "Yalnızca marker_file yönteminde: dosya adı (ör. delivery.complete).",
    impact: "Kullanılmıyorsa 'Uygulanmaz' seçin.",
    example: "delivery.complete",
  },
  staging_policy: {
    title: "Geçici ad / staging",
    help: "none veya temp_suffix:.part",
    impact: "Yarım dosyaların işlenmesini önleme stratejisi.",
    example: "none",
  },
  redelivery_policy: {
    title: "Yeniden teslimat politikası",
    help: "Aynı UPC için düzeltme nasıl yapılır? Üzerine yazma izni varsa 'overwrite' içermeli.",
    impact: "Teyit yoksa aynı UPC'nin yeniden gönderimi engellenir.",
    example: "overwrite",
  },
  acknowledgement_method: {
    title: "Kabul bildirimi yöntemi",
    help: "Kabul/red sonucu hangi kanaldan gelir?",
    impact: "Belirsizse durum 'partner onayı bekleniyor' olarak kalır.",
    example: "manual",
  },
  producer_mapping: {
    title: "Prodüktör eşlemesi",
    help: "Partner prodüktör bilgisini ayrıca isterse nereye?",
    impact: "Prodüktör hiçbir zaman otomatik besteci alanına yazılmaz.",
    example: "",
  },
};

export function fmtBytes(n: number): string {
  if (!n) return "0 B";
  const u = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), u.length - 1);
  return `${(n / Math.pow(1024, i)).toLocaleString("tr-TR", { maximumFractionDigits: i ? 1 : 0 })} ${u[i]}`;
}

export function fmtDuration(secs: number): string {
  if (!isFinite(secs)) return "—";
  const s = Math.round(secs);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

export function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString("tr-TR");
}
