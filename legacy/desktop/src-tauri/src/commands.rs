//! Frontend'e açılan Tauri komutları. Dosya, ağ ve credential işlemleri yalnızca burada,
//! Rust tarafında yürür. Frontend'e parola, anahtar parolası veya anahtar içeriği dönmez.

use crate::config::{self, EnvConfig};
use crate::creds::{account_id, CredStore, SecretKind, SecretStatus};
use crate::db::{self, Delivery, HostKey};
use crate::error::{AppError, AppResult};
use crate::media::{self, ArtworkInfo, WavInfo};
use crate::model::{self, Release};
use crate::package::{self, Plan, PrepareInput, Target};
use crate::rules::{self, Rule, RuleSet, RuleStatus};
use crate::sftp::{self, AuthMethod, ConnParams, ObservedHostKey, SftpError, TestReport};
use crate::transfer::TransferManager;
use crate::validate::{self, Issue, MediaFacts};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

pub struct AppState {
    pub db: Mutex<Connection>,
    pub db_path: PathBuf,
    pub data_dir: PathBuf,
    pub config_dir: PathBuf,
    pub creds: Arc<CredStore>,
    pub transfers: Arc<TransferManager>,
    pub env_file: Mutex<Option<PathBuf>>,
    pub env_expected_fp: Mutex<Option<(Option<String>, String)>>,
    /// Son bağlantı testinde görülen (henüz güvenilmemiş) sunucu anahtarı.
    pub pending_host_key: Mutex<Option<(String, u16, ObservedHostKey)>>,
    pub artwork_cache: Mutex<HashMap<String, (u64, std::time::SystemTime, Result<ArtworkInfo, AppError>)>>,
}

type Cmd<T> = Result<T, AppError>;

// ---------------- ayarlar yardımcıları ----------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnSettings {
    pub host: String,
    pub port: Option<u16>,
    pub user: String,
    pub root: String,
    pub auth_method: Option<String>,
    pub timeout_secs: u64,
    pub max_retries: u32,
}

pub fn load_settings(conn: &Connection) -> AppResult<ConnSettings> {
    let g = |k: &str| db::get_setting(conn, k);
    Ok(ConnSettings {
        host: g("sftp_host")?.unwrap_or_default(),
        port: g("sftp_port")?.and_then(|p| p.parse().ok()),
        user: g("sftp_user")?.unwrap_or_default(),
        root: g("remote_root")?.unwrap_or_else(|| "/upload".into()),
        auth_method: g("auth_method")?,
        timeout_secs: g("timeout_secs")?.and_then(|p| p.parse().ok()).unwrap_or(30),
        max_retries: g("max_retries")?.and_then(|p| p.parse().ok()).unwrap_or(3).min(10),
    })
}

fn validate_settings(s: &ConnSettings) -> AppResult<()> {
    let host_ok = !s.host.is_empty()
        && s.host.len() < 254
        && s.host.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == ':' || c == '[' || c == ']');
    if !host_ok {
        return Err(AppError::new("settings", "Sunucu adı geçersiz."));
    }
    if s.user.is_empty() || s.user.chars().any(|c| c.is_whitespace() || c == '@' || c == ':') {
        return Err(AppError::new("settings", "Kullanıcı adı geçersiz."));
    }
    crate::naming::validate_remote_root(&s.root)?;
    if let Some(a) = &s.auth_method {
        if AuthMethod::parse(a).is_none() {
            return Err(AppError::new("settings", "Kimlik doğrulama yöntemi geçersiz."));
        }
    }
    Ok(())
}

fn account_of(s: &ConnSettings) -> Option<String> {
    Some(account_id(&s.user, &s.host, s.port?))
}

fn rules_of(conn: &Connection) -> AppResult<RuleSet> {
    Ok(RuleSet::from_vec(db::load_rules(conn)?))
}

pub fn build_conn_params(state_db: &Mutex<Connection>, creds: &CredStore) -> AppResult<ConnParams> {
    let (s, key_path, trusted) = {
        let c = state_db.lock().unwrap();
        let s = load_settings(&c)?;
        let kp = db::get_setting(&c, "key_path")?;
        let port = s.port.ok_or_else(|| AppError::new("port_missing", "SFTP portu ayarlanmadı."))?;
        let t = db::get_host_key(&c, &s.host, port)?;
        (s, kp, t)
    };
    validate_settings(&s)?;
    let port = s.port.unwrap();
    let auth = s
        .auth_method
        .as_deref()
        .and_then(AuthMethod::parse)
        .ok_or_else(|| AppError::new("auth_missing", "Kimlik doğrulama yöntemi seçilmedi."))?;
    let acc = account_id(&s.user, &s.host, port);
    let trusted = trusted.map(|h| (h.algorithm, h.fingerprint));
    if trusted.is_none() {
        return Err(AppError::new(
            "host_key_untrusted",
            "Sunucu kimliği henüz güvenilir olarak kaydedilmedi. Ayarlar > Bağlantıyı test et ile parmak izini teyit edin.",
        ));
    }
    Ok(ConnParams {
        host: s.host.clone(),
        port,
        user: s.user.clone(),
        auth,
        key_path: if auth.uses_key() { key_path.map(PathBuf::from) } else { None },
        key_passphrase: if auth.uses_key() { creds.get(SecretKind::KeyPassphrase, &acc)? } else { None },
        password: if auth.uses_password() { creds.get(SecretKind::AccountPassword, &acc)? } else { None },
        timeout: Duration::from_secs(s.timeout_secs.clamp(5, 300)),
        trusted,
    })
}

/// .env.local'u okur: gizli olmayan değerleri (henüz ayarlanmamışsa) ayarlara yazar,
/// parolaları yalnızca belleğe alır.
pub fn load_env_file(state: &AppState, overwrite: bool) -> AppResult<Option<PathBuf>> {
    let Some(p) = config::find_file(&state.config_dir, config::ENV_FILE) else {
        *state.env_file.lock().unwrap() = None;
        return Ok(None);
    };
    let text = std::fs::read_to_string(&p)?;
    let e: EnvConfig = config::parse_env_config(&text)?;
    {
        let c = state.db.lock().unwrap();
        let put = |k: &str, v: Option<String>| -> AppResult<()> {
            if let Some(v) = v {
                if overwrite || db::get_setting(&c, k)?.is_none() {
                    db::set_setting(&c, k, &v)?;
                }
            }
            Ok(())
        };
        put("sftp_host", e.host.clone())?;
        put("sftp_user", e.user.clone())?;
        put("remote_root", e.root.clone())?;
        put("sftp_port", e.port.map(|p| p.to_string()))?;
        put("auth_method", e.auth_method.clone())?;
        put("timeout_secs", e.timeout_secs.map(|p| p.to_string()))?;
        put("max_retries", e.max_retries.map(|p| p.to_string()))?;
        if let Some(kp) = &e.key_path {
            put("key_path", Some(kp.replace('/', std::path::MAIN_SEPARATOR_STR)))?;
        }
    }
    state.creds.set_env(SecretKind::AccountPassword, e.account_password.clone());
    state.creds.set_env(SecretKind::KeyPassphrase, e.key_passphrase.clone());
    *state.env_expected_fp.lock().unwrap() = e.fingerprint.clone().map(|f| (e.fingerprint_alg.clone(), f));
    *state.env_file.lock().unwrap() = Some(p.clone());
    Ok(Some(p))
}

/// İlk açılışta partner-rules.toml varsa ve kurallar hiç kaydedilmemişse içe aktarır.
pub fn import_rules_if_empty(state: &AppState) -> AppResult<()> {
    let c = state.db.lock().unwrap();
    if !db::load_rules(&c)?.is_empty() {
        return Ok(());
    }
    if let Some(p) = config::find_file(&state.config_dir, config::RULES_FILE) {
        let rules = rules::parse_rules_toml(&std::fs::read_to_string(p)?).map_err(|m| AppError::new("rules_file", m))?;
        for r in rules {
            db::save_rule(&c, &r)?;
        }
    } else {
        for r in rules::default_rules() {
            db::save_rule(&c, &r)?;
        }
    }
    Ok(())
}

// ---------------- genel ----------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    version: String,
    data_dir: String,
    schema_version: i64,
    env_file: Option<String>,
    rules_file: Option<String>,
    sqlite_encrypted: bool,
}

#[tauri::command]
pub fn app_info(app: AppHandle, state: State<AppState>) -> Cmd<AppInfo> {
    let c = state.db.lock().unwrap();
    Ok(AppInfo {
        version: app.package_info().version.to_string(),
        data_dir: crate::redact::redact(&state.data_dir.to_string_lossy()),
        schema_version: db::schema_version(&c)?,
        env_file: state.env_file.lock().unwrap().as_ref().map(|p| crate::redact::redact(&p.to_string_lossy())),
        rules_file: config::find_file(&state.config_dir, config::RULES_FILE).map(|p| crate::redact::redact(&p.to_string_lossy())),
        sqlite_encrypted: false,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reference {
    genres: Vec<&'static str>,
    countries: Vec<&'static str>,
    default_genre: &'static str,
}

#[tauri::command]
pub fn reference_lists() -> Reference {
    Reference {
        genres: crate::reference::GENRES.to_vec(),
        countries: crate::reference::COUNTRIES.to_vec(),
        default_genre: crate::reference::DEFAULT_GENRE,
    }
}

// ---------------- medya / doğrulama ----------------

fn artwork_cached(state: &AppState, p: &str) -> Result<ArtworkInfo, AppError> {
    let meta = std::fs::metadata(p).map_err(AppError::from)?;
    let (len, mtime) = (meta.len(), meta.modified().unwrap_or(std::time::UNIX_EPOCH));
    if let Some((l, m, r)) = state.artwork_cache.lock().unwrap().get(p) {
        if *l == len && *m == mtime {
            return r.clone();
        }
    }
    let r = media::probe_artwork(Path::new(p));
    state.artwork_cache.lock().unwrap().insert(p.to_string(), (len, mtime, r.clone()));
    r
}

fn facts(state: &AppState, r: &Release) -> MediaFacts {
    let mut f = MediaFacts::default();
    for t in &r.tracks {
        if let Some(p) = &t.wav_path {
            f.wav.insert(t.id.clone(), media::probe_wav(Path::new(p)));
        }
    }
    if let Some(p) = &r.artwork_path {
        f.artwork = Some(artwork_cached(state, p));
    }
    if let Some(p) = &r.artwork_converted_path {
        f.converted = Some(artwork_cached(state, p));
    }
    f
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseSummary {
    id: String,
    title: String,
    artists: Vec<String>,
    upc: String,
    track_count: usize,
    readiness: String,
    error_count: usize,
    warning_count: usize,
    last_delivery_status: Option<String>,
    thumbnail: Option<String>,
    updated_at: String,
}

fn readiness(r: &Release, issues: &[Issue]) -> String {
    let e = validate::error_count(issues);
    if e == 0 {
        "ready".into()
    } else if r.tracks.is_empty() || r.title.is_empty() {
        "draft".into()
    } else {
        "needs_validation".into()
    }
}

#[tauri::command]
pub async fn list_releases(state: State<'_, AppState>) -> Cmd<Vec<ReleaseSummary>> {
    let (releases, last): (Vec<Release>, HashMap<String, String>) = {
        let c = state.db.lock().unwrap();
        let ids = db::list_release_ids(&c)?;
        let rs = ids.iter().map(|id| db::get_release(&c, id)).collect::<AppResult<Vec<_>>>()?;
        let mut st = c.prepare(
            "SELECT release_id, status FROM deliveries d WHERE created_at = (SELECT MAX(created_at) FROM deliveries WHERE release_id=d.release_id)",
        )?;
        let m = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
        (rs, m)
    };
    let mut out = Vec::new();
    for r in releases {
        let f = facts(&state, &r);
        let issues = validate::validate(&r, &f);
        let thumb = r.artwork_path.as_ref().and_then(|_| f.artwork.as_ref()).and_then(|a| a.as_ref().ok()).map(|a| a.thumbnail.clone());
        out.push(ReleaseSummary {
            readiness: readiness(&r, &issues),
            error_count: validate::error_count(&issues),
            warning_count: issues.len() - validate::error_count(&issues),
            last_delivery_status: last.get(&r.id).cloned(),
            id: r.id,
            title: r.title,
            artists: r.artists,
            upc: r.upc,
            track_count: r.tracks.len(),
            thumbnail: thumb,
            updated_at: r.updated_at,
        });
    }
    Ok(out)
}

#[tauri::command]
pub fn get_release(id: String, state: State<AppState>) -> Cmd<Release> {
    db::get_release(&state.db.lock().unwrap(), &id)
}

#[tauri::command]
pub fn save_release(mut release: Release, state: State<AppState>) -> Cmd<Release> {
    // Medya yolları yalnızca backend'in seçtiği/var olan dosyalar olabilir.
    for t in &release.tracks {
        if let Some(p) = &t.wav_path {
            if !Path::new(p).is_absolute() {
                return Err(AppError::new("path", "Geçersiz dosya yolu."));
            }
        }
    }
    let mut c = state.db.lock().unwrap();
    db::save_release(&mut c, &mut release)?;
    db::get_release(&c, &release.id)
}

#[tauri::command]
pub fn delete_release(id: String, state: State<AppState>) -> Cmd<()> {
    db::delete_release(&state.db.lock().unwrap(), &id)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedWav {
    path: String,
    file_name: String,
    info: Result<WavInfo, AppError>,
}

fn pick_file(app: &AppHandle, title: &str, filters: &[(&str, &[&str])]) -> Option<PathBuf> {
    let mut d = app.dialog().file().set_title(title);
    for (n, e) in filters {
        d = d.add_filter(*n, e);
    }
    d.blocking_pick_file().and_then(|p| p.into_path().ok())
}

#[tauri::command]
pub async fn pick_wav_files(app: AppHandle) -> Cmd<Vec<PickedWav>> {
    let files = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("WAV dosyası seç")
            .add_filter("WAV ses", &["wav", "wave"])
            .add_filter("Tüm dosyalar", &["*"])
            .blocking_pick_files()
            .unwrap_or_default()
    })
    .await
    .map_err(|e| AppError::new("dialog", e.to_string()))?;
    Ok(files
        .into_iter()
        .filter_map(|f| f.into_path().ok())
        .map(|p| PickedWav {
            file_name: crate::redact::file_name_only(&p.to_string_lossy()),
            info: media::probe_wav(&p),
            path: p.to_string_lossy().into_owned(),
        })
        .collect())
}

#[tauri::command]
pub async fn pick_artwork(app: AppHandle, state: State<'_, AppState>) -> Cmd<Option<(String, Result<ArtworkInfo, AppError>)>> {
    let p = tauri::async_runtime::spawn_blocking(move || {
        pick_file(&app, "Kapak görseli seç", &[("Görsel", &["jpg", "jpeg", "png", "webp"]), ("Tüm dosyalar", &["*"])])
    })
    .await
    .map_err(|e| AppError::new("dialog", e.to_string()))?;
    Ok(p.map(|p| {
        let s = p.to_string_lossy().into_owned();
        let info = artwork_cached(&state, &s);
        (s, info)
    }))
}

#[tauri::command]
pub fn probe_wav(path: String) -> Cmd<WavInfo> {
    media::probe_wav(Path::new(&path))
}

#[tauri::command]
pub fn probe_artwork(path: String, state: State<AppState>) -> Cmd<ArtworkInfo> {
    artwork_cached(&state, &path)
}

fn parse_hex(s: &str) -> AppResult<[u8; 3]> {
    let h = s.trim().trim_start_matches('#');
    if h.len() != 6 {
        return Err(AppError::new("color", "Renk #RRGGBB biçiminde olmalı."));
    }
    let b = |i: usize| u8::from_str_radix(&h[i..i + 2], 16).map_err(|_| AppError::new("color", "Geçersiz renk."));
    Ok([b(0)?, b(2)?, b(4)?])
}

/// Kapak için 1400×1400 JPG teslimat kopyası üretir (kaynak dokunulmaz) ve yayına bağlar.
#[tauri::command]
pub async fn convert_artwork(release_id: String, background: Option<String>, state: State<'_, AppState>) -> Cmd<Release> {
    let r = db::get_release(&state.db.lock().unwrap(), &release_id)?;
    let src = r.artwork_path.clone().ok_or_else(|| AppError::new("artwork_required", "Önce kapak seçin."))?;
    let bg = background.as_deref().map(parse_hex).transpose()?;
    let dst = state.data_dir.join("artwork").join(format!("{}-{}.jpg", release_id, &model::new_id()[..8]));
    let (s2, d2) = (PathBuf::from(&src), dst.clone());
    tauri::async_runtime::spawn_blocking(move || media::convert_artwork(&s2, &d2, bg))
        .await
        .map_err(|e| AppError::new("convert", e.to_string()))??;
    let mut c = state.db.lock().unwrap();
    let mut r = db::get_release(&c, &release_id)?;
    r.artwork_converted_path = Some(dst.to_string_lossy().into_owned());
    db::save_release(&mut c, &mut r)?;
    Ok(r)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidationResult {
    issues: Vec<Issue>,
    wav: HashMap<String, Result<WavInfo, AppError>>,
    artwork: Option<Result<ArtworkInfo, AppError>>,
    converted: Option<Result<ArtworkInfo, AppError>>,
    readiness: String,
}

#[tauri::command]
pub async fn validate_release(id: String, state: State<'_, AppState>) -> Cmd<ValidationResult> {
    let r = db::get_release(&state.db.lock().unwrap(), &id)?;
    let f = facts(&state, &r);
    let issues = validate::validate(&r, &f);
    Ok(ValidationResult { readiness: readiness(&r, &issues), issues, wav: f.wav, artwork: f.artwork, converted: f.converted })
}

// ---------------- teslimat ----------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CredentialReadiness {
    settings_complete: bool,
    missing: Vec<String>,
    host_key_trusted: bool,
}

fn credential_readiness(state: &AppState) -> AppResult<CredentialReadiness> {
    let c = state.db.lock().unwrap();
    let s = load_settings(&c)?;
    let mut missing = Vec::new();
    if s.host.is_empty() {
        missing.push("Sunucu adı".to_string());
    }
    if s.user.is_empty() {
        missing.push("Kullanıcı adı".to_string());
    }
    if s.port.is_none() {
        missing.push("Port".to_string());
    }
    let auth = s.auth_method.as_deref().and_then(AuthMethod::parse);
    if auth.is_none() {
        missing.push("Kimlik doğrulama yöntemi".to_string());
    }
    let mut trusted = false;
    if let (Some(acc), Some(a)) = (account_of(&s), auth) {
        if a.uses_key() && db::get_setting(&c, "key_path")?.filter(|p| Path::new(p).is_file()).is_none() {
            missing.push("Özel anahtar dosyası".to_string());
        }
        if a.uses_password() && matches!(state.creds.status(SecretKind::AccountPassword, &acc), SecretStatus::Missing | SecretStatus::StoreUnavailable) {
            missing.push("Hesap parolası".to_string());
        }
        trusted = db::get_host_key(&c, &s.host, s.port.unwrap())?.is_some();
    }
    Ok(CredentialReadiness { settings_complete: missing.is_empty(), missing, host_key_trusted: trusted })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeliveryPreview {
    plan: Option<Plan>,
    plan_error: Option<AppError>,
    target: Target,
    issues: Vec<Issue>,
    prior: Vec<package::PriorDelivery>,
    needs_redelivery: bool,
    redelivery_allowed: bool,
    diff: package::Diff,
    credentials: CredentialReadiness,
    total_bytes: u64,
    rules_fingerprint: String,
    ready_packages: Vec<Delivery>,
}

fn target_of(conn: &Connection) -> AppResult<Target> {
    let s = load_settings(conn)?;
    Ok(Target { host: s.host, port: s.port, user: s.user, root: s.root })
}

#[tauri::command]
pub async fn delivery_preview(id: String, state: State<'_, AppState>) -> Cmd<DeliveryPreview> {
    let (r, rs, target, prior, diff, ready) = {
        let c = state.db.lock().unwrap();
        let r = db::get_release(&c, &id)?;
        let prior = package::prior_deliveries(&c, &r.upc)?;
        let diff = package::diff_with_previous(&c, &r)?;
        let ready = db::list_deliveries(&c, "WHERE d.release_id=?1 AND d.status IN ('ready','paused','failed')", &[&id])?;
        (r, rules_of(&c)?, target_of(&c)?, prior, diff, ready)
    };
    let f = facts(&state, &r);
    let issues = validate::validate(&r, &f);
    let (plan, plan_error) = match package::plan(&r, &rs, &target) {
        Ok(p) => (Some(p), None),
        Err(e) => (None, Some(e)),
    };
    let total = plan.as_ref().map(|p| p.files.iter().filter(|f| f.upload).map(|f| f.size).sum()).unwrap_or(0);
    Ok(DeliveryPreview {
        plan,
        plan_error,
        target,
        issues,
        needs_redelivery: package::has_reached_server(&prior),
        redelivery_allowed: rules::redelivery_allowed(&rs),
        prior,
        diff,
        credentials: credential_readiness(&state)?,
        total_bytes: total,
        rules_fingerprint: rs.fingerprint(),
        ready_packages: ready,
    })
}

#[tauri::command]
pub async fn prepare_delivery(id: String, redelivery: bool, state: State<'_, AppState>) -> Cmd<Delivery> {
    let db_path = state.db_path.clone();
    let pk = state.data_dir.join("packages");
    let (rs, target) = {
        let c = state.db.lock().unwrap();
        (rules_of(&c)?, target_of(&c)?)
    };
    if target.port.is_none() || target.host.is_empty() {
        return Err(AppError::new("settings", "Önce bağlantı ayarlarını tamamlayın (sunucu, port, kullanıcı)."));
    }
    // Ağır dosya işlemi: ayrı iş parçacığında, ayrı bağlantıyla.
    tauri::async_runtime::spawn_blocking(move || {
        let mut c = db::open(&db_path)?;
        package::prepare(&mut c, &rs, PrepareInput { release_id: &id, target, redelivery, packages_dir: &pk })
    })
    .await
    .map_err(|e| AppError::new("prepare", e.to_string()))?
}

#[tauri::command]
pub fn enqueue_delivery(id: String, state: State<AppState>) -> Cmd<()> {
    let cr = credential_readiness(&state)?;
    if !cr.settings_complete {
        return Err(AppError::new("settings", format!("Eksik ayarlar: {}", cr.missing.join(", "))));
    }
    if !cr.host_key_trusted {
        return Err(AppError::new("host_key_untrusted", "Sunucu kimliği güvenilir olarak kaydedilmedi; önce bağlantıyı test edin."));
    }
    state.transfers.enqueue(&id)
}

#[tauri::command]
pub fn pause_delivery(id: String, state: State<AppState>) -> Cmd<()> {
    state.transfers.pause(&id)
}

#[tauri::command]
pub fn cancel_delivery(id: String, state: State<AppState>) -> Cmd<()> {
    state.transfers.cancel(&id)
}

#[tauri::command]
pub fn list_deliveries(scope: String, state: State<AppState>) -> Cmd<Vec<Delivery>> {
    let c = state.db.lock().unwrap();
    match scope.as_str() {
        "queue" => db::list_deliveries(&c, "WHERE d.status IN ('ready','queued','uploading','paused','failed')", &[]),
        "history" => db::list_deliveries(&c, "", &[]),
        _ => Err(AppError::new("scope", "Geçersiz liste türü.")),
    }
}

#[tauri::command]
pub fn delivery_events(id: String, state: State<AppState>) -> Cmd<Vec<db::Event>> {
    db::events(&state.db.lock().unwrap(), &id)
}

/// Partner geri bildirim API'si yok: kabul/red kullanıcı tarafından elle kaydedilir.
#[tauri::command]
pub fn set_partner_result(id: String, result: String, note: String, state: State<AppState>) -> Cmd<()> {
    let c = state.db.lock().unwrap();
    let d = db::get_delivery(&c, &id)?;
    if !["uploaded_awaiting", "accepted", "rejected"].contains(&d.status.as_str()) {
        return Err(AppError::new("bad_state", "Yalnızca yüklenmiş teslimatlar için partner sonucu kaydedilebilir."));
    }
    let st = match result.as_str() {
        "accepted" => "accepted",
        "rejected" => "rejected",
        "awaiting" => "uploaded_awaiting",
        _ => return Err(AppError::new("bad_value", "Geçersiz sonuç.")),
    };
    let note = note.chars().take(2000).collect::<String>();
    c.execute("UPDATE deliveries SET status=?2, partner_note=?3 WHERE id=?1", rusqlite::params![id, st, note])?;
    db::add_event(&c, &id, "info", &format!("Partner sonucu kullanıcı tarafından elle kaydedildi: {st}"))?;
    Ok(())
}

/// Hazırlanmış paketteki Excel'i kullanıcının seçtiği yere kopyalar (ör. e-postayla göndermek için).
#[tauri::command]
pub async fn save_delivery_excel(id: String, app: AppHandle, state: State<'_, AppState>) -> Cmd<Option<String>> {
    let d = db::get_delivery(&state.db.lock().unwrap(), &id)?;
    let f = d.files.iter().find(|f| f.kind == "excel").ok_or_else(|| AppError::new("not_found", "Pakette Excel yok."))?.clone();
    let src = Path::new(&d.package_dir).join(&f.delivery_name);
    let name = f.delivery_name.clone();
    let dst = tauri::async_runtime::spawn_blocking(move || {
        app.dialog().file().set_file_name(&name).add_filter("Excel", &["xlsx"]).blocking_save_file().and_then(|p| p.into_path().ok())
    })
    .await
    .map_err(|e| AppError::new("dialog", e.to_string()))?;
    match dst {
        Some(dst) => {
            std::fs::copy(&src, &dst)?;
            Ok(Some(crate::redact::file_name_only(&dst.to_string_lossy())))
        }
        None => Ok(None),
    }
}

// ---------------- bağlantı ayarları ve credential ----------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyStatus {
    selected: bool,
    file_name: Option<String>,
    /// ok | missing | passphrase_needed | passphrase_wrong | unsupported | not_selected
    status: String,
    algorithm: Option<String>,
    message: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsView {
    settings: ConnSettings,
    key: KeyStatus,
    account_password: SecretStatus,
    key_passphrase: SecretStatus,
    host_key: Option<HostKey>,
    pending_host_key: Option<ObservedHostKey>,
    expected_fingerprint: Option<String>,
    env_file: Option<String>,
    env_has_secrets: bool,
}

fn key_status(state: &AppState, s: &ConnSettings) -> AppResult<KeyStatus> {
    let kp = db::get_setting(&state.db.lock().unwrap(), "key_path")?;
    let Some(kp) = kp else {
        return Ok(KeyStatus { selected: false, file_name: None, status: "not_selected".into(), algorithm: None, message: None });
    };
    let pp = account_of(s).and_then(|a| state.creds.get(SecretKind::KeyPassphrase, &a).ok().flatten());
    let (status, alg, msg) = match sftp::check_key(Path::new(&kp), pp.as_deref()) {
        Ok(a) => ("ok", Some(a), None),
        Err(e) => (
            match e {
                SftpError::KeyMissing(_) => "missing",
                SftpError::KeyPassphraseNeeded => "passphrase_needed",
                SftpError::KeyPassphraseWrong => "passphrase_wrong",
                _ => "unsupported",
            },
            None,
            Some(e.message()),
        ),
    };
    Ok(KeyStatus { selected: true, file_name: Some(crate::redact::file_name_only(&kp)), status: status.into(), algorithm: alg, message: msg })
}

#[tauri::command]
pub fn get_settings(state: State<AppState>) -> Cmd<SettingsView> {
    let (s, hk) = {
        let c = state.db.lock().unwrap();
        let s = load_settings(&c)?;
        let hk = match s.port {
            Some(p) if !s.host.is_empty() => db::get_host_key(&c, &s.host, p)?,
            _ => None,
        };
        (s, hk)
    };
    let acc = account_of(&s).unwrap_or_default();
    let pending = state.pending_host_key.lock().unwrap().clone().filter(|(h, p, _)| *h == s.host && Some(*p) == s.port).map(|x| x.2);
    let st = |k| if acc.is_empty() { SecretStatus::Missing } else { state.creds.status(k, &acc) };
    let ap = st(SecretKind::AccountPassword);
    let kpp = st(SecretKind::KeyPassphrase);
    Ok(SettingsView {
        key: key_status(&state, &s)?,
        env_has_secrets: ap == SecretStatus::EnvFile || kpp == SecretStatus::EnvFile,
        account_password: ap,
        key_passphrase: kpp,
        host_key: hk,
        pending_host_key: pending,
        expected_fingerprint: state.env_expected_fp.lock().unwrap().as_ref().map(|x| x.1.clone()),
        env_file: state.env_file.lock().unwrap().as_ref().map(|p| crate::redact::redact(&p.to_string_lossy())),
        settings: s,
    })
}

#[tauri::command]
pub fn save_settings(settings: ConnSettings, state: State<AppState>) -> Cmd<()> {
    let mut s = settings;
    s.host = s.host.trim().to_ascii_lowercase();
    s.user = s.user.trim().to_string();
    s.root = crate::naming::validate_remote_root(&s.root)?;
    validate_settings(&s)?;
    let c = state.db.lock().unwrap();
    db::set_setting(&c, "sftp_host", &s.host)?;
    db::set_setting(&c, "sftp_user", &s.user)?;
    db::set_setting(&c, "remote_root", &s.root)?;
    match s.port {
        Some(p) if p > 0 => db::set_setting(&c, "sftp_port", &p.to_string())?,
        _ => {
            c.execute("DELETE FROM settings WHERE key='sftp_port'", [])?;
        }
    }
    match &s.auth_method {
        Some(a) => db::set_setting(&c, "auth_method", a)?,
        None => {
            c.execute("DELETE FROM settings WHERE key='auth_method'", [])?;
        }
    }
    db::set_setting(&c, "timeout_secs", &s.timeout_secs.clamp(5, 300).to_string())?;
    db::set_setting(&c, "max_retries", &s.max_retries.min(10).to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn pick_key_file(app: AppHandle, state: State<'_, AppState>) -> Cmd<bool> {
    let p = tauri::async_runtime::spawn_blocking(move || pick_file(&app, "Özel anahtar dosyası seç (ör. lost_label.dat)", &[("Tüm dosyalar", &["*"])]))
        .await
        .map_err(|e| AppError::new("dialog", e.to_string()))?;
    match p {
        Some(p) => {
            // Dosya kopyalanmaz; yalnızca yolu backend'de saklanır. İçerik frontend'e dönmez.
            db::set_setting(&state.db.lock().unwrap(), "key_path", &p.to_string_lossy())?;
            Ok(true)
        }
        None => Ok(false),
    }
}

#[tauri::command]
pub fn clear_key_file(state: State<AppState>) -> Cmd<()> {
    state.db.lock().unwrap().execute("DELETE FROM settings WHERE key='key_path'", [])?;
    Ok(())
}

fn current_account(state: &AppState) -> AppResult<String> {
    let s = load_settings(&state.db.lock().unwrap())?;
    account_of(&s).filter(|_| !s.host.is_empty() && !s.user.is_empty()).ok_or_else(|| {
        AppError::new("settings", "Önce sunucu, port ve kullanıcı adını kaydedin; parola bu hesaba bağlanır.")
    })
}

#[tauri::command]
pub fn set_secret(kind: SecretKind, value: String, persist: bool, state: State<AppState>) -> Cmd<SecretStatus> {
    let acc = current_account(&state)?;
    state.creds.set(kind, &acc, &value, persist)?;
    Ok(state.creds.status(kind, &acc))
}

#[tauri::command]
pub fn clear_secret(kind: SecretKind, state: State<AppState>) -> Cmd<SecretStatus> {
    let acc = current_account(&state)?;
    state.creds.clear(kind, &acc)?;
    Ok(state.creds.status(kind, &acc))
}

/// .env.local'daki parolaları Credential Manager'a taşır; isteğe bağlı olarak dosyadan siler.
#[tauri::command]
pub fn move_env_secrets(blank_file: bool, state: State<AppState>) -> Cmd<u32> {
    let acc = current_account(&state)?;
    let mut n = 0;
    for k in [SecretKind::AccountPassword, SecretKind::KeyPassphrase] {
        if state.creds.move_env_to_store(k, &acc)? {
            n += 1;
        }
    }
    if blank_file {
        if let Some(p) = state.env_file.lock().unwrap().clone() {
            config::blank_secrets_in_env_file(&p)?;
        }
        state.creds.set_env(SecretKind::AccountPassword, None);
        state.creds.set_env(SecretKind::KeyPassphrase, None);
    }
    Ok(n)
}

#[tauri::command]
pub fn reload_env_file(overwrite: bool, state: State<AppState>) -> Cmd<Option<String>> {
    Ok(load_env_file(&state, overwrite)?.map(|p| crate::redact::redact(&p.to_string_lossy())))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestOutcome {
    ok: bool,
    report: Option<TestReport>,
    error: Option<AppError>,
    unknown_host_key: Option<ObservedHostKey>,
    expected_fingerprint_match: Option<bool>,
}

/// Bağlantı testi: dosya yüklemez/silmez/yeniden adlandırmaz.
#[tauri::command]
pub async fn test_connection(state: State<'_, AppState>) -> Cmd<TestOutcome> {
    let (s, key_path, trusted) = {
        let c = state.db.lock().unwrap();
        let s = load_settings(&c)?;
        let port = s.port.ok_or_else(|| AppError::new("port_missing", "Port girilmedi."))?;
        (s.clone(), db::get_setting(&c, "key_path")?, db::get_host_key(&c, &s.host, port)?)
    };
    validate_settings(&s)?;
    let port = s.port.unwrap();
    let auth = s.auth_method.as_deref().and_then(AuthMethod::parse).ok_or_else(|| AppError::new("auth_missing", "Kimlik doğrulama yöntemi seçilmedi."))?;
    let acc = account_id(&s.user, &s.host, port);
    let p = ConnParams {
        host: s.host.clone(),
        port,
        user: s.user.clone(),
        auth,
        key_path: key_path.map(PathBuf::from),
        key_passphrase: state.creds.get(SecretKind::KeyPassphrase, &acc)?,
        password: state.creds.get(SecretKind::AccountPassword, &acc)?,
        timeout: Duration::from_secs(s.timeout_secs.clamp(5, 300)),
        trusted: trusted.map(|h| (h.algorithm, h.fingerprint)),
    };
    let root = s.root.clone();
    let expected = state.env_expected_fp.lock().unwrap().clone();
    match sftp::test_connection(&p, &root).await {
        Ok(rep) => Ok(TestOutcome { ok: true, report: Some(rep), error: None, unknown_host_key: None, expected_fingerprint_match: None }),
        Err(SftpError::UnknownHostKey(o)) => {
            *state.pending_host_key.lock().unwrap() = Some((s.host.clone(), port, o.clone()));
            let m = expected.map(|(alg, fp)| fp == o.fingerprint && alg.map(|a| a == o.algorithm).unwrap_or(true));
            Ok(TestOutcome {
                ok: false,
                report: None,
                error: Some(SftpError::UnknownHostKey(o.clone()).to_app()),
                unknown_host_key: Some(o),
                expected_fingerprint_match: m,
            })
        }
        Err(e) => Ok(TestOutcome { ok: false, report: None, error: Some(e.to_app()), unknown_host_key: None, expected_fingerprint_match: None }),
    }
}

/// Kullanıcı parmak izini partnerden teyit ettikten sonra güven kaydı oluşturur.
/// Yalnızca son testte sunucudan GERÇEKTEN görülen anahtar kaydedilebilir.
#[tauri::command]
pub fn trust_host_key(fingerprint: String, state: State<AppState>) -> Cmd<HostKey> {
    let s = load_settings(&state.db.lock().unwrap())?;
    let port = s.port.ok_or_else(|| AppError::new("port_missing", "Port girilmedi."))?;
    let pending = state.pending_host_key.lock().unwrap().clone();
    let Some((h, p, o)) = pending else {
        return Err(AppError::new("no_pending", "Önce bağlantıyı test edin."));
    };
    if h != s.host || p != port || o.fingerprint != fingerprint {
        return Err(AppError::new("fingerprint_mismatch", "Parmak izi son testte görülen anahtarla eşleşmiyor."));
    }
    if let Some((alg, fp)) = state.env_expected_fp.lock().unwrap().clone() {
        if fp != o.fingerprint || alg.map(|a| a != o.algorithm).unwrap_or(false) {
            return Err(AppError::new(
                "fingerprint_mismatch",
                ".env.local'daki teyitli parmak izi sunucunun gösterdiğiyle eşleşmiyor; güvenilmedi.",
            ));
        }
    }
    let c = state.db.lock().unwrap();
    db::trust_host_key(&c, &s.host, port, &o.algorithm, &o.fingerprint)?;
    *state.pending_host_key.lock().unwrap() = None;
    db::get_host_key(&c, &s.host, port)?.ok_or_else(|| AppError::new("db", "Kayıt okunamadı."))
}

#[tauri::command]
pub fn forget_host_key(state: State<AppState>) -> Cmd<()> {
    let c = state.db.lock().unwrap();
    let s = load_settings(&c)?;
    if let Some(p) = s.port {
        db::forget_host_key(&c, &s.host, p)?;
    }
    Ok(())
}

// ---------------- partner kuralları ----------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RulesView {
    rules: Vec<Rule>,
    gates: Vec<rules::RuleGate>,
    fingerprint: String,
    /// Kural değişikliği sonrası yeniden hazırlanması gereken paket sayısı.
    stale_packages: i64,
}

#[tauri::command]
pub fn get_rules(state: State<AppState>) -> Cmd<RulesView> {
    let c = state.db.lock().unwrap();
    let rs = rules_of(&c)?;
    let fp = rs.fingerprint();
    let stale: i64 = c.query_row(
        "SELECT COUNT(*) FROM deliveries WHERE status IN ('ready','paused','failed') AND rules_fingerprint != ?1",
        [&fp],
        |r| r.get(0),
    )?;
    Ok(RulesView { gates: rules::delivery_gates(&rs), rules: rs.0.into_values().collect(), fingerprint: fp, stale_packages: stale })
}

#[tauri::command]
pub fn save_rule(rule: Rule, state: State<AppState>) -> Cmd<()> {
    if !rules::RULE_KEYS.contains(&rule.key.as_str()) {
        return Err(AppError::new("rule", "Bilinmeyen kural."));
    }
    let mut r = rule;
    r.value = r.value.map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
    if !["manual", "partner_message", "user_confirmation"].contains(&r.source.as_str()) {
        return Err(AppError::new("rule", "Geçersiz kaynak."));
    }
    if r.status == RuleStatus::Confirmed {
        let v = r.value.clone().ok_or_else(|| AppError::new("rule", "Teyitli kuralın değeri boş olamaz."))?;
        // değer biçim kontrolleri
        let ctx = crate::naming::NameContext { upc: "0000000000000", catalog_code: "X" };
        match r.key.as_str() {
            "release_folder" => {
                crate::naming::render_segment(&v, &ctx)?;
            }
            "excel_filename" => {
                crate::naming::render_segment(&v, &ctx)?;
            }
            "asset_naming" => {
                crate::naming::AssetNaming::parse(&v)?;
            }
            "media_reference_format" => crate::excel::validate_link_template(&v)?,
            _ => {}
        }
        if r.confirmed_at.is_none() {
            r.confirmed_at = Some(chrono::Local::now().format("%Y-%m-%d").to_string());
        }
    } else {
        r.confirmed_at = None;
    }
    r.note = r.note.chars().take(500).collect();
    db::save_rule(&state.db.lock().unwrap(), &r)
}

#[tauri::command]
pub async fn import_rules_file(app: AppHandle, state: State<'_, AppState>) -> Cmd<usize> {
    let p = tauri::async_runtime::spawn_blocking(move || pick_file(&app, "partner-rules.toml seç", &[("TOML", &["toml"])]))
        .await
        .map_err(|e| AppError::new("dialog", e.to_string()))?;
    let Some(p) = p else { return Ok(0) };
    let rules = rules::parse_rules_toml(&std::fs::read_to_string(p)?).map_err(|m| AppError::new("rules_file", m))?;
    let c = state.db.lock().unwrap();
    for r in &rules {
        db::save_rule(&c, r)?;
    }
    Ok(rules.len())
}

// ---------------- yedekleme / tanılama ----------------

fn pick_folder(app: &AppHandle, title: &str) -> Option<PathBuf> {
    app.dialog().file().set_title(title).blocking_pick_folder().and_then(|p| p.into_path().ok())
}

#[tauri::command]
pub async fn backup_create(include_media: bool, app: AppHandle, state: State<'_, AppState>) -> Cmd<Option<String>> {
    let a2 = app.clone();
    let dir = tauri::async_runtime::spawn_blocking(move || pick_folder(&a2, "Yedeğin kaydedileceği klasör"))
        .await
        .map_err(|e| AppError::new("dialog", e.to_string()))?;
    let Some(dir) = dir else { return Ok(None) };
    let ver = app.package_info().version.to_string();
    let db_path = state.db_path.clone();
    let out = tauri::async_runtime::spawn_blocking(move || {
        let c = db::open(&db_path)?;
        crate::backup::create_backup(&c, &dir, include_media, &ver)
    })
    .await
    .map_err(|e| AppError::new("backup", e.to_string()))??;
    Ok(Some(crate::redact::redact(&out.to_string_lossy())))
}

#[tauri::command]
pub async fn backup_restore(app: AppHandle, state: State<'_, AppState>) -> Cmd<Option<String>> {
    let p = tauri::async_runtime::spawn_blocking(move || pick_file(&app, "Yedek dosyası seç", &[("Ocean Delivery yedeği", &["zip"])]))
        .await
        .map_err(|e| AppError::new("dialog", e.to_string()))?;
    let Some(p) = p else { return Ok(None) };
    if state.transfers.active_id().is_some() {
        return Err(AppError::new("busy", "Aktif bir aktarım varken geri yükleme yapılamaz."));
    }
    let mut guard = state.db.lock().unwrap();
    guard.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")?;
    // dosyayı serbest bırakmak için bağlantıyı geçici bellek bağlantısıyla değiştir
    let old = std::mem::replace(&mut *guard, Connection::open_in_memory()?);
    drop(old);
    let res = crate::backup::restore_backup(&p, &state.db_path, &state.data_dir);
    *guard = db::open(&state.db_path)?;
    let r = res?;
    Ok(Some(format!(
        "Geri yüklendi. Önceki veri yedeği: {} ({} medya dosyası geri yüklendi)",
        crate::redact::redact(&r.pre_restore_copy.to_string_lossy()),
        r.media_restored
    )))
}

#[tauri::command]
pub async fn diagnostics_export(app: AppHandle, state: State<'_, AppState>) -> Cmd<Option<String>> {
    let a2 = app.clone();
    let dir = tauri::async_runtime::spawn_blocking(move || pick_folder(&a2, "Tanılama dosyasının kaydedileceği klasör"))
        .await
        .map_err(|e| AppError::new("dialog", e.to_string()))?;
    let Some(dir) = dir else { return Ok(None) };
    let mut out = String::new();
    {
        let c = state.db.lock().unwrap();
        let s = load_settings(&c)?;
        out.push_str(&format!("Ocean Delivery tanılama — {}\n", model::now_iso()));
        out.push_str(&format!("Sürüm: {}\nİşletim sistemi: {} {}\n", app.package_info().version, std::env::consts::OS, std::env::consts::ARCH));
        out.push_str(&format!("Şema: {}\n", db::schema_version(&c)?));
        let n: i64 = c.query_row("SELECT COUNT(*) FROM releases", [], |r| r.get(0))?;
        let m: i64 = c.query_row("SELECT COUNT(*) FROM deliveries", [], |r| r.get(0))?;
        out.push_str(&format!("Yayın sayısı: {n}\nTeslimat sayısı: {m}\n\n[Bağlantı]\n"));
        out.push_str(&format!(
            "Sunucu: {}\nPort: {}\nKullanıcı: {}\nUzak dizin: {}\nYöntem: {}\n",
            s.host,
            s.port.map(|p| p.to_string()).unwrap_or("-".into()),
            s.user,
            s.root,
            s.auth_method.clone().unwrap_or("-".into())
        ));
        out.push_str(&format!("Anahtar dosyası seçili: {}\n", db::get_setting(&c, "key_path")?.is_some()));
        if let Some(acc) = account_of(&s) {
            out.push_str(&format!(
                "Hesap parolası: {:?}\nAnahtar parolası: {:?}\n",
                state.creds.status(SecretKind::AccountPassword, &acc),
                state.creds.status(SecretKind::KeyPassphrase, &acc)
            ));
        }
        out.push_str("\n[Partner kuralları]\n");
        for r in rules_of(&c)?.0.values() {
            out.push_str(&format!("{}: {} = {}\n", r.key, r.status.as_str(), r.value.clone().unwrap_or_default()));
        }
        out.push_str("\n[Son olaylar]\n");
        let mut st = c.prepare("SELECT ts, level, delivery_id, message FROM delivery_events ORDER BY id DESC LIMIT 300")?;
        let rows = st.query_map([], |r| Ok(format!("{} {} {} {}", r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?)))?;
        for r in rows {
            out.push_str(&r?);
            out.push('\n');
        }
    }
    let out = crate::redact::redact(&out);
    let p = dir.join(format!("OceanDelivery-tanilama-{}.txt", chrono::Local::now().format("%Y%m%d-%H%M%S")));
    std::fs::write(&p, out)?;
    Ok(Some(crate::redact::redact(&p.to_string_lossy())))
}
