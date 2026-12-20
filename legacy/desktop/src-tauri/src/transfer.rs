//! Kalıcı aktarım kuyruğu. Durum SQLite'ta tutulur; uygulama kapanıp açılırsa
//! yarım kalan iş "duraklatıldı" olur ve kullanıcı devam ettirir.
//!
//! Sıra: WAV'lar → kapak → Excel (SFTP ile gönderiliyorsa) → işaret dosyası (varsa).
//! Uzak dosyalar hiçbir zaman silinmez. Mevcut uzak dosyanın üzerine yalnızca
//! açıkça seçilmiş ve politikası teyitli yeniden teslimatta yazılır.
//! Uzak doğrulama yalnızca BOYUT karşılaştırmasıdır; kriptografik doğrulama iddia edilmez.

use crate::db;
use crate::error::{AppError, AppResult};
use crate::package::hash_file;
use crate::rules::{RuleSet, Staging};
use crate::sftp::{self, ConnParams, SftpError};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::Notify;
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub delivery_id: String,
    pub phase: String,
    pub file_seq: i64,
    pub file_name: String,
    pub file_sent: u64,
    pub file_total: u64,
    pub total_sent: u64,
    pub total_bytes: u64,
    pub speed_bps: f64,
    pub eta_secs: Option<f64>,
    pub attempt: u32,
}

pub trait Events: Send + Sync {
    fn progress(&self, p: &Progress);
    fn changed(&self, delivery_id: &str);
}

pub struct Ctx {
    pub db_path: PathBuf,
    pub events: Arc<dyn Events>,
    /// Her denemede güncel bağlantı bilgisini (credential dahil) üretir.
    pub conn_params: Arc<dyn Fn() -> AppResult<ConnParams> + Send + Sync>,
    pub rules: Arc<dyn Fn() -> AppResult<RuleSet> + Send + Sync>,
    pub max_retries: Arc<dyn Fn() -> u32 + Send + Sync>,
    /// Testlerde tekrar bekleme süresini kısaltmak için.
    pub backoff_base: Duration,
}

const STOP_NONE: u8 = 0;
const STOP_PAUSE: u8 = 1;
const STOP_CANCEL: u8 = 2;

struct Active {
    id: String,
    token: CancellationToken,
    reason: Arc<AtomicU8>,
}

pub struct TransferManager {
    ctx: Arc<Ctx>,
    active: Mutex<Option<Active>>,
    wake: Notify,
}

impl TransferManager {
    pub fn new(ctx: Ctx) -> Arc<Self> {
        Arc::new(TransferManager { ctx: Arc::new(ctx), active: Mutex::new(None), wake: Notify::new() })
    }

    pub fn start(self: &Arc<Self>) {
        let me = self.clone();
        tauri::async_runtime::spawn(async move { me.worker().await });
    }

    /// Testler için: belirli runtime'da çalıştır.
    pub fn start_on(self: &Arc<Self>, rt: &tokio::runtime::Handle) {
        let me = self.clone();
        rt.spawn(async move { me.worker().await });
    }

    pub fn active_id(&self) -> Option<String> {
        self.active.lock().unwrap().as_ref().map(|a| a.id.clone())
    }

    /// Kuyruğa ekler. Yalnız "ready", "paused", "failed" durumundan.
    pub fn enqueue(&self, id: &str) -> AppResult<()> {
        let conn = db::open(&self.ctx.db_path)?;
        let d = db::get_delivery(&conn, id)?;
        if !["ready", "paused", "failed"].contains(&d.status.as_str()) {
            return Err(AppError::new("bad_state", format!("Bu durumdaki teslimat kuyruğa eklenemez: {}", d.status)));
        }
        let rs = (self.ctx.rules)()?;
        if rs.fingerprint() != d.rules_fingerprint {
            return Err(AppError::new(
                "rules_changed",
                "Paket hazırlandıktan sonra partner kuralları değişti. Güncel kurallarla paketi yeniden hazırlayın.",
            ));
        }
        if crate::rules::delivery_gates(&rs).iter().any(|g| g.blocking) {
            return Err(AppError::new("rules_unconfirmed", "Teyit bekleyen zorunlu kurallar var."));
        }
        db::set_delivery_status(&conn, id, "queued")?;
        db::add_event(&conn, id, "info", "Kullanıcı gönderimi başlattı; kuyruğa alındı.")?;
        self.ctx.events.changed(id);
        self.wake.notify_one();
        Ok(())
    }

    pub fn pause(&self, id: &str) -> AppResult<()> {
        if let Some(a) = self.active.lock().unwrap().as_ref() {
            if a.id == id {
                a.reason.store(STOP_PAUSE, Ordering::SeqCst);
                a.token.cancel();
                return Ok(());
            }
        }
        let conn = db::open(&self.ctx.db_path)?;
        let d = db::get_delivery(&conn, id)?;
        if d.status == "queued" {
            db::set_delivery_status(&conn, id, "paused")?;
            db::add_event(&conn, id, "info", "Kuyruktaki teslimat duraklatıldı.")?;
            self.ctx.events.changed(id);
        }
        Ok(())
    }

    pub fn cancel(&self, id: &str) -> AppResult<()> {
        if let Some(a) = self.active.lock().unwrap().as_ref() {
            if a.id == id {
                a.reason.store(STOP_CANCEL, Ordering::SeqCst);
                a.token.cancel();
                return Ok(());
            }
        }
        let conn = db::open(&self.ctx.db_path)?;
        let d = db::get_delivery(&conn, id)?;
        if ["ready", "queued", "paused", "failed"].contains(&d.status.as_str()) {
            db::set_delivery_status(&conn, id, "cancelled")?;
            db::add_event(&conn, id, "info", "Teslimat iptal edildi. Sunucudaki dosyalar silinmedi.")?;
            self.ctx.events.changed(id);
            Ok(())
        } else {
            Err(AppError::new("bad_state", format!("Bu durumdaki teslimat iptal edilemez: {}", d.status)))
        }
    }

    async fn worker(self: Arc<Self>) {
        loop {
            let next: Option<String> = (|| {
                let conn = db::open(&self.ctx.db_path).ok()?;
                conn.query_row(
                    "SELECT id FROM deliveries WHERE status='queued' ORDER BY created_at LIMIT 1",
                    [],
                    |r| r.get(0),
                )
                .ok()
            })();
            let Some(id) = next else {
                self.wake.notified().await;
                continue;
            };
            let token = CancellationToken::new();
            let reason = Arc::new(AtomicU8::new(STOP_NONE));
            *self.active.lock().unwrap() = Some(Active { id: id.clone(), token: token.clone(), reason: reason.clone() });
            run_job(&self.ctx, &id, &token, &reason).await;
            *self.active.lock().unwrap() = None;
            self.ctx.events.changed(&id);
        }
    }
}

fn ev(ctx: &Ctx, id: &str, level: &str, msg: &str) {
    if let Ok(c) = db::open(&ctx.db_path) {
        let _ = db::add_event(&c, id, level, msg);
    }
}

async fn run_job(ctx: &Arc<Ctx>, id: &str, token: &CancellationToken, reason: &Arc<AtomicU8>) {
    let conn = match db::open(&ctx.db_path) {
        Ok(c) => c,
        Err(_) => return,
    };
    let _ = conn.execute(
        "UPDATE deliveries SET status='uploading', started_at=COALESCE(started_at, ?2), error_code=NULL, error_summary=NULL WHERE id=?1",
        rusqlite::params![id, crate::model::now_iso()],
    );
    ctx.events.changed(id);
    drop(conn);

    let max_retries = (ctx.max_retries)();
    let mut attempt: u32 = 0;
    loop {
        attempt += 1;
        let res = attempt_upload(ctx, id, token, attempt).await;
        let conn = match db::open(&ctx.db_path) {
            Ok(c) => c,
            Err(_) => return,
        };
        match res {
            Ok(()) => {
                let _ = conn.execute(
                    "UPDATE deliveries SET status='uploaded_awaiting', finished_at=?2 WHERE id=?1",
                    rusqlite::params![id, crate::model::now_iso()],
                );
                let _ = db::add_event(
                    &conn,
                    id,
                    "info",
                    "Tüm dosyalar yüklendi ve uzak boyutlar doğrulandı. Bu, partner kabulü veya mağazada yayın anlamına gelmez.",
                );
                return;
            }
            Err(SftpError::Cancelled) => {
                let r = reason.load(Ordering::SeqCst);
                let (st, msg) = if r == STOP_CANCEL {
                    ("cancelled", "Aktarım iptal edildi. Sunucuya yüklenmiş dosyalar silinmedi.")
                } else {
                    ("paused", "Aktarım duraklatıldı; devam ettirildiğinde kaldığı yerden sürer.")
                };
                let _ = db::set_delivery_status(&conn, id, st);
                let _ = db::add_event(&conn, id, "info", msg);
                return;
            }
            Err(e) if e.retryable() && attempt <= max_retries => {
                let wait = ctx.backoff_base * 2u32.pow(attempt - 1);
                let _ = conn.execute("UPDATE deliveries SET retry_count=retry_count+1 WHERE id=?1", [id]);
                let _ = db::add_event(
                    &conn,
                    id,
                    "warn",
                    &format!("{} — {} sn sonra tekrar denenecek ({}/{}).", e.message(), wait.as_secs_f32(), attempt, max_retries),
                );
                drop(conn);
                ctx.events.changed(id);
                tokio::select! {
                    _ = token.cancelled() => continue, // döngü Cancelled ile sonlanır
                    _ = tokio::time::sleep(wait) => {}
                }
            }
            Err(e) => {
                let _ = db::set_delivery_error(&conn, id, "failed", e.code(), &e.message());
                let _ = db::add_event(&conn, id, "error", &e.message());
                return;
            }
        }
    }
}

async fn attempt_upload(ctx: &Arc<Ctx>, id: &str, token: &CancellationToken, attempt: u32) -> Result<(), SftpError> {
    if token.is_cancelled() {
        return Err(SftpError::Cancelled);
    }
    let local_err = |e: AppError| SftpError::LocalFile(e.message);
    let conn = db::open(&ctx.db_path).map_err(local_err)?;
    let d = db::get_delivery(&conn, id).map_err(local_err)?;
    let rs = (ctx.rules)().map_err(local_err)?;
    let staging = rs.staging();
    let overwrite_ok = d.is_redelivery
        && rs.value("redelivery_policy").map(|v| v.to_lowercase().contains("overwrite")).unwrap_or(false);
    drop(conn);
    let exec = |sql: &str, p: &[&dyn rusqlite::ToSql]| {
        if let Ok(c) = db::open(&ctx.db_path) {
            let _ = c.execute(sql, p);
        }
    };
    let pkg = PathBuf::from(&d.package_dir);
    let uploads: Vec<db::DeliveryFile> = d.files.iter().filter(|f| f.upload).cloned().collect();
    let total_bytes: u64 = uploads.iter().map(|f| f.size).sum();
    let mut prog = Progress {
        delivery_id: id.into(),
        phase: "verifying_local".into(),
        total_bytes,
        attempt,
        ..Default::default()
    };

    // 1) Yerel paket bütünlüğü (anlık görüntü değişmemiş olmalı)
    for f in uploads.iter().filter(|f| f.status != "done") {
        ctx.events.progress(&Progress { file_name: f.delivery_name.clone(), file_seq: f.seq, ..prog.clone() });
        let p = pkg.join(&f.delivery_name);
        let (sz, sha) = tokio::task::spawn_blocking(move || hash_file(&p))
            .await
            .map_err(|e| SftpError::LocalFile(e.to_string()))?
            .map_err(local_err)?;
        if sz != f.size || sha != f.sha256 {
            return Err(SftpError::LocalFile(format!(
                "Paket dosyası '{}' hazırlandıktan sonra değişmiş (SHA-256 uyuşmuyor). Paketi yeniden hazırlayın.",
                f.delivery_name
            )));
        }
        if token.is_cancelled() {
            return Err(SftpError::Cancelled);
        }
    }

    // 2) Bağlan (host key zorunlu)
    prog.phase = "connecting".into();
    ctx.events.progress(&prog);
    let params = (ctx.conn_params)().map_err(|e| match e.code.as_str() {
        "host_key_unknown" => SftpError::Protocol(e.message),
        _ => SftpError::LocalFile(e.message),
    })?;
    let conn_s = sftp::connect(&params, token).await?;
    ev(ctx, id, "info", &format!("Bağlandı ({}), sunucu anahtarı doğrulandı: {}", attempt, conn_s.host_key.fingerprint));

    let result = async {
        // uzak kök var mı
        let root = d.remote_dir.rsplit_once('/').map(|x| if x.0.is_empty() { "/" } else { x.0 }).unwrap_or("/").to_string();
        if !conn_s.is_dir(&root).await? {
            return Err(SftpError::NoSuchPath(root));
        }
        conn_s.ensure_dir(&d.remote_dir).await?;
        let mut done_bytes: u64 = uploads.iter().filter(|f| f.status == "done").map(|f| f.size).sum();
        for f in &uploads {
            if f.status == "done" {
                continue;
            }
            if let Some(parent) = f.remote_path.rsplit_once('/').map(|x| x.0) {
                if !parent.is_empty() && parent != d.remote_dir {
                    conn_s.ensure_dir(parent).await?;
                }
            }
            let target = f.remote_path.clone();
            let upload_path = match &staging {
                Staging::None => target.clone(),
                Staging::TempSuffix(ext) => format!("{target}{ext}"),
            };
            // "partial": çakışma kontrolünden geçtikten sonra bu teslimat tarafından yazılmaya başlandı.
            let ours = f.status == "partial";
            // Devam yalnızca onaylı kontrol noktasından (bytes_sent), uzak boyuttan değil.
            let checkpoint = if ours { f.bytes_sent.min(f.size) } else { 0 };
            let mut offset = 0u64;
            if let Some(existing) = conn_s.remote_size(&target).await? {
                if staging == Staging::None && ours {
                    offset = if existing >= checkpoint { checkpoint } else { 0 };
                } else if overwrite_ok {
                    ev(ctx, id, "warn", &format!("Yeniden teslimat: {} üzerine yazılacak.", f.delivery_name));
                } else {
                    return Err(SftpError::RemoteConflict(target));
                }
            }
            if let Staging::TempSuffix(_) = staging {
                if let Some(existing) = conn_s.remote_size(&upload_path).await? {
                    if ours {
                        offset = if existing >= checkpoint { checkpoint } else { 0 };
                    } else {
                        return Err(SftpError::RemoteConflict(upload_path.clone()));
                    }
                }
            }
            if offset > 0 {
                ev(ctx, id, "info", &format!("{}: {} bayttan (onaylı kontrol noktası) devam ediliyor.", f.delivery_name, offset));
            }
            exec("UPDATE delivery_files SET status='partial' WHERE delivery_id=?1 AND seq=?2", rusqlite::params![id, f.seq]);
            let local = pkg.join(&f.delivery_name);
            let started = Instant::now();
            let base_done = done_bytes;
            let mut last_emit = Instant::now() - Duration::from_secs(1);
            let events = ctx.events.clone();
            let db_path = ctx.db_path.clone();
            let mut p2 = prog.clone();
            p2.phase = "uploading".into();
            p2.file_seq = f.seq;
            p2.file_name = f.delivery_name.clone();
            p2.file_total = f.size;
            let seq = f.seq;
            let idc = id.to_string();
            let mut cb = move |sent: u64, checkpoint: Option<u64>| {
                let now = Instant::now();
                if now.duration_since(last_emit) >= Duration::from_millis(250) || sent == p2.file_total {
                    last_emit = now;
                    let el = now.duration_since(started).as_secs_f64().max(0.001);
                    let speed = (sent - offset) as f64 / el;
                    p2.file_sent = sent;
                    p2.total_sent = base_done + sent;
                    p2.speed_bps = speed;
                    p2.eta_secs = if speed > 1.0 { Some((p2.total_bytes - p2.total_sent) as f64 / speed) } else { None };
                    events.progress(&p2);
                }
                if let Some(cp) = checkpoint {
                    if let Ok(c) = db::open(&db_path) {
                        let _ = c.execute(
                            "UPDATE delivery_files SET bytes_sent=?3 WHERE delivery_id=?1 AND seq=?2",
                            rusqlite::params![idc, seq, cp as i64],
                        );
                    }
                }
            };
            // Hata durumunda bytes_sent son onaylı kontrol noktasında kalır (callback kaydeder).
            conn_s.upload(&local, &upload_path, offset, token, &mut cb).await?;
            if let Staging::TempSuffix(_) = staging {
                if conn_s.remote_size(&target).await?.is_some() && !overwrite_ok {
                    return Err(SftpError::RemoteConflict(target));
                }
                conn_s.rename(&upload_path, &target).await?;
            }
            // uzak boyut kontrolü (hash değil)
            let rsz = conn_s.remote_size(&target).await?;
            if rsz != Some(f.size) {
                exec("UPDATE delivery_files SET status='partial' WHERE delivery_id=?1 AND seq=?2", rusqlite::params![id, f.seq]);
                return Err(SftpError::SizeMismatch(format!("{}: yerel {} bayt, uzak {:?}", f.delivery_name, f.size, rsz)));
            }
            exec("UPDATE delivery_files SET status='done', bytes_sent=size, verified='size' WHERE delivery_id=?1 AND seq=?2", rusqlite::params![id, f.seq]);
            done_bytes += f.size;
            ev(ctx, id, "info", &format!("{} yüklendi ({} bayt, uzak boyut eşleşti).", f.delivery_name, f.size));
            ctx.events.changed(id);
        }
        Ok(())
    }
    .await;
    conn_s.close().await;
    result
}

pub fn package_dir_exists(p: &str) -> bool {
    Path::new(p).is_dir()
}
