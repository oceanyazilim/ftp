//! SFTP bağlantısı (yalnızca SSH/SFTP; şifresiz FTP'ye asla düşülmez).
//!
//! - Host key doğrulaması zorunludur ve atlanamaz. Bilinmeyen anahtarla
//!   kimlik doğrulama yapılmadan bağlantı kesilir; kullanıcı parmak izini
//!   partnerle teyit edip güven kaydı oluşturur. Kayıtlı anahtar değişirse durur.
//! - Özel anahtar uzantıya bakılmadan içeriğinden okunur (.dat içindeki OpenSSH dahil).
//!   Anahtar içeriği hiçbir loga/arayüze gitmez.

use crate::error::AppError;
use russh::client;
use russh::keys::{HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh_sftp::client::SftpSession;
use russh_sftp::protocol::{OpenFlags, StatusCode};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AuthMethod {
    Key,
    Password,
    KeyPassword,
}

impl AuthMethod {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "key" => Some(Self::Key),
            "password" => Some(Self::Password),
            "key+password" => Some(Self::KeyPassword),
            _ => None,
        }
    }
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Key => "key",
            Self::Password => "password",
            Self::KeyPassword => "key+password",
        }
    }
    pub fn uses_key(&self) -> bool {
        matches!(self, Self::Key | Self::KeyPassword)
    }
    pub fn uses_password(&self) -> bool {
        matches!(self, Self::Password | Self::KeyPassword)
    }
}

#[derive(Clone)]
pub struct ConnParams {
    pub host: String,
    pub port: u16,
    pub user: String,
    pub auth: AuthMethod,
    pub key_path: Option<PathBuf>,
    pub key_passphrase: Option<String>,
    pub password: Option<String>,
    pub timeout: Duration,
    /// Kayıtlı güven: (algoritma, "SHA256:...")
    pub trusted: Option<(String, String)>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ObservedHostKey {
    pub algorithm: String,
    pub fingerprint: String,
}

/// Sınıflandırılmış SFTP hatası. Yalnızca `Network` tekrar denenir.
#[derive(Debug, Clone, PartialEq)]
pub enum SftpError {
    UnknownHostKey(ObservedHostKey),
    HostKeyChanged { expected: String, observed: ObservedHostKey },
    AuthFailed(String),
    AuthMethodUnsupported(String),
    KeyMissing(String),
    KeyPassphraseNeeded,
    KeyPassphraseWrong,
    KeyUnsupported(String),
    PasswordMissing,
    Network(String),
    PermissionDenied(String),
    NoSuchPath(String),
    DiskFull(String),
    RemoteConflict(String),
    SizeMismatch(String),
    LocalFile(String),
    Protocol(String),
    Cancelled,
}

impl SftpError {
    pub fn retryable(&self) -> bool {
        matches!(self, SftpError::Network(_))
    }
    pub fn code(&self) -> &'static str {
        match self {
            SftpError::UnknownHostKey(_) => "host_key_unknown",
            SftpError::HostKeyChanged { .. } => "host_key_changed",
            SftpError::AuthFailed(_) => "auth_failed",
            SftpError::AuthMethodUnsupported(_) => "auth_unsupported",
            SftpError::KeyMissing(_) => "key_missing",
            SftpError::KeyPassphraseNeeded => "key_passphrase_needed",
            SftpError::KeyPassphraseWrong => "key_passphrase_wrong",
            SftpError::KeyUnsupported(_) => "key_unsupported",
            SftpError::PasswordMissing => "password_missing",
            SftpError::Network(_) => "network",
            SftpError::PermissionDenied(_) => "permission_denied",
            SftpError::NoSuchPath(_) => "no_such_path",
            SftpError::DiskFull(_) => "remote_disk_full",
            SftpError::RemoteConflict(_) => "remote_conflict",
            SftpError::SizeMismatch(_) => "size_mismatch",
            SftpError::LocalFile(_) => "local_file",
            SftpError::Protocol(_) => "protocol",
            SftpError::Cancelled => "cancelled",
        }
    }
    pub fn message(&self) -> String {
        match self {
            SftpError::UnknownHostKey(o) => format!(
                "Sunucu kimliği tanınmıyor. Parmak izi: {} ({}). Partnerden teyit edip güvenin; teyit edilmeden bağlanılmaz.",
                o.fingerprint, o.algorithm
            ),
            SftpError::HostKeyChanged { expected, observed } => format!(
                "UYARI: Sunucu anahtarı değişmiş! Kayıtlı: {expected}, şu an: {} ({}). Bağlantı durduruldu. Partnerle teyit edilmeden devam etmeyin.",
                observed.fingerprint, observed.algorithm
            ),
            SftpError::AuthFailed(m) => format!("Kimlik doğrulama başarısız: {m}. Tekrar denenmedi."),
            SftpError::AuthMethodUnsupported(m) => format!("Sunucu desteklenmeyen bir doğrulama yöntemi istiyor: {m}"),
            SftpError::KeyMissing(m) => format!("Özel anahtar dosyası okunamadı ({m}). Dosya taşınmış olabilir; ayarlardan yeniden seçin."),
            SftpError::KeyPassphraseNeeded => "Özel anahtar parolalı; anahtar parolasını girin.".into(),
            SftpError::KeyPassphraseWrong => "Anahtar parolası yanlış (sunucu hesap parolasıyla karıştırılmış olabilir).".into(),
            SftpError::KeyUnsupported(m) => format!("Anahtar biçimi veya şifreleme algoritması desteklenmiyor: {m}"),
            SftpError::PasswordMissing => "Hesap parolası tanımlı değil.".into(),
            SftpError::Network(m) => format!("Ağ/bağlantı hatası: {m}"),
            SftpError::PermissionDenied(p) => format!("Sunucu izin vermedi: {p}"),
            SftpError::NoSuchPath(p) => format!("Uzak yol bulunamadı: {p}"),
            SftpError::DiskFull(m) => format!("Sunucuda yer yok / kota doldu: {m}"),
            SftpError::RemoteConflict(p) => format!("Uzak dosya zaten var, üzerine yazılmadı: {p}"),
            SftpError::SizeMismatch(m) => format!("Uzak dosya boyutu yerel dosyayla uyuşmuyor: {m}"),
            SftpError::LocalFile(m) => format!("Yerel dosya hatası: {m}"),
            SftpError::Protocol(m) => format!("SFTP protokol hatası: {m}"),
            SftpError::Cancelled => "İşlem kullanıcı tarafından durduruldu.".into(),
        }
    }
    pub fn to_app(&self) -> AppError {
        AppError::new(self.code(), self.message())
    }
}

fn classify_status(s: &russh_sftp::protocol::Status, path: &str) -> SftpError {
    let msg = s.error_message.to_lowercase();
    match s.status_code {
        StatusCode::NoSuchFile => SftpError::NoSuchPath(path.into()),
        StatusCode::PermissionDenied => SftpError::PermissionDenied(path.into()),
        StatusCode::NoConnection | StatusCode::ConnectionLost => SftpError::Network(s.error_message.clone()),
        _ if msg.contains("space") || msg.contains("quota") || msg.contains("disk full") => {
            SftpError::DiskFull(s.error_message.clone())
        }
        _ if msg.contains("permission") || msg.contains("denied") => SftpError::PermissionDenied(path.into()),
        _ => SftpError::Protocol(format!("{} ({})", s.error_message, path)),
    }
}

pub fn classify_sftp(e: russh_sftp::client::error::Error, path: &str) -> SftpError {
    use russh_sftp::client::error::Error as E;
    match e {
        E::Status(s) => classify_status(&s, path),
        E::IO(m) => classify_io_msg(&m, path),
        E::Timeout => SftpError::Network("zaman aşımı".into()),
        other => SftpError::Protocol(other.to_string()),
    }
}

fn classify_io_msg(m: &str, path: &str) -> SftpError {
    let l = m.to_lowercase();
    if l.contains("space") || l.contains("quota") {
        SftpError::DiskFull(m.into())
    } else if l.contains("permission") || l.contains("denied") {
        SftpError::PermissionDenied(path.into())
    } else {
        SftpError::Network(m.into())
    }
}

fn classify_russh(e: russh::Error) -> SftpError {
    match e {
        russh::Error::Keys(k) => key_error(k),
        russh::Error::NoCommonAlgo { kind, ours, theirs } => {
            SftpError::Protocol(format!("Ortak {kind:?} algoritması yok (sunucu: {theirs:?}, istemci: {ours:?})"))
        }
        other => SftpError::Network(other.to_string()),
    }
}

fn key_error(k: russh::keys::Error) -> SftpError {
    use russh::keys::Error as K;
    match k {
        K::KeyIsEncrypted => SftpError::KeyPassphraseNeeded,
        K::IO(e) => SftpError::KeyMissing(e.kind().to_string()),
        K::UnsupportedKeyType { key_type_string, .. } => SftpError::KeyUnsupported(key_type_string),
        K::SshKey(e) => {
            let s = e.to_string();
            if s.to_lowercase().contains("crypto") || s.to_lowercase().contains("decrypt") || s.contains("Crypto") {
                SftpError::KeyPassphraseWrong
            } else {
                SftpError::KeyUnsupported(s)
            }
        }
        K::CouldNotReadKey | K::KeyIsCorrupt => SftpError::KeyUnsupported("anahtar dosyası tanınmadı veya bozuk".into()),
        other => SftpError::KeyUnsupported(other.to_string()),
    }
}

/// Anahtar dosyasının durumunu inceler (içerik döndürmez).
pub fn check_key(path: &std::path::Path, passphrase: Option<&str>) -> Result<String, SftpError> {
    if !path.is_file() {
        return Err(SftpError::KeyMissing("dosya bulunamadı".into()));
    }
    match russh::keys::load_secret_key(path, passphrase) {
        Ok(k) => Ok(k.algorithm().as_str().to_string()),
        Err(e) => {
            let mapped = key_error(e);
            // parola verildiği halde "şifreli" diyorsa parola yanlıştır
            if mapped == SftpError::KeyPassphraseNeeded && passphrase.is_some() {
                Err(SftpError::KeyPassphraseWrong)
            } else {
                Err(mapped)
            }
        }
    }
}

pub fn fingerprint_of(k: &russh::keys::PublicKey) -> ObservedHostKey {
    ObservedHostKey { algorithm: k.algorithm().as_str().to_string(), fingerprint: k.fingerprint(HashAlg::Sha256).to_string() }
}

struct Verifier {
    trusted: Option<(String, String)>,
    observed: Arc<Mutex<Option<ObservedHostKey>>>,
}

impl client::Handler for Verifier {
    type Error = russh::Error;

    async fn check_server_key(&mut self, key: &PublicKeyOrCertificate) -> Result<bool, Self::Error> {
        let obs = fingerprint_of(&key.public_key());
        let ok = matches!(&self.trusted, Some((alg, fp)) if *fp == obs.fingerprint && *alg == obs.algorithm);
        *self.observed.lock().unwrap() = Some(obs);
        Ok(ok)
    }
}

pub struct Conn {
    handle: client::Handle<Verifier>,
    pub sftp: SftpSession,
    pub host_key: ObservedHostKey,
}

pub async fn connect(p: &ConnParams, cancel: &CancellationToken) -> Result<Conn, SftpError> {
    // Anahtarı ağ bağlantısından önce yükle: eksik/yanlış parola hatası sunucuyu meşgul etmesin.
    let key = if p.auth.uses_key() {
        let path = p.key_path.as_ref().ok_or_else(|| SftpError::KeyMissing("anahtar dosyası seçilmedi".into()))?;
        if !path.is_file() {
            return Err(SftpError::KeyMissing("dosya bulunamadı".into()));
        }
        let pp = p.key_passphrase.as_deref();
        Some(Arc::new(russh::keys::load_secret_key(path, pp).map_err(|e| {
            let m = key_error(e);
            if m == SftpError::KeyPassphraseNeeded && pp.is_some() { SftpError::KeyPassphraseWrong } else { m }
        })?))
    } else {
        None
    };
    if p.auth.uses_password() && p.password.as_deref().unwrap_or("").is_empty() {
        return Err(SftpError::PasswordMissing);
    }

    let config = Arc::new(client::Config {
        inactivity_timeout: Some(Duration::from_secs(120)),
        keepalive_interval: Some(Duration::from_secs(20)),
        keepalive_max: 3,
        ..Default::default()
    });
    let observed = Arc::new(Mutex::new(None));
    let handler = Verifier { trusted: p.trusted.clone(), observed: observed.clone() };
    let addr = (p.host.as_str(), p.port);

    let connect_fut = client::connect(config, addr, handler);
    let res = tokio::select! {
        _ = cancel.cancelled() => return Err(SftpError::Cancelled),
        r = tokio::time::timeout(p.timeout, connect_fut) => r,
    };
    let obs = observed.lock().unwrap().clone();
    let mut handle = match res {
        Err(_) => return Err(SftpError::Network("bağlantı zaman aşımı".into())),
        Ok(Err(e)) => {
            if let Some(o) = obs {
                return Err(match &p.trusted {
                    None => SftpError::UnknownHostKey(o),
                    Some((alg, fp)) if *fp != o.fingerprint || *alg != o.algorithm => {
                        SftpError::HostKeyChanged { expected: format!("{fp} ({alg})"), observed: o }
                    }
                    _ => classify_russh(e),
                });
            }
            return Err(classify_russh(e));
        }
        Ok(Ok(h)) => h,
    };
    let host_key = obs.ok_or_else(|| SftpError::Protocol("sunucu anahtarı alınamadı".into()))?;

    let auth = async {
        let mut done = false;
        let mut remaining = String::new();
        if let Some(k) = key {
            let hash = handle.best_supported_rsa_hash().await.map_err(classify_russh)?.flatten();
            let r = handle
                .authenticate_publickey(p.user.clone(), PrivateKeyWithHashAlg::new(k, hash))
                .await
                .map_err(classify_russh)?;
            match r {
                client::AuthResult::Success => done = true,
                client::AuthResult::Failure { remaining_methods, partial_success } => {
                    remaining = format!("{:?}", remaining_methods.iter().collect::<Vec<_>>());
                    if !partial_success && !p.auth.uses_password() {
                        return Err(SftpError::AuthFailed("sunucu anahtarı kabul etmedi".into()));
                    }
                }
            }
        }
        if !done && p.auth.uses_password() {
            let r = handle
                .authenticate_password(p.user.clone(), p.password.clone().unwrap_or_default())
                .await
                .map_err(classify_russh)?;
            match r {
                client::AuthResult::Success => done = true,
                client::AuthResult::Failure { remaining_methods, partial_success } => {
                    remaining = format!("{:?}", remaining_methods.iter().collect::<Vec<_>>());
                    if partial_success {
                        return Err(SftpError::AuthMethodUnsupported(format!("ek doğrulama adımı gerekli: {remaining}")));
                    }
                    return Err(SftpError::AuthFailed("kullanıcı adı/parola veya anahtar kabul edilmedi".into()));
                }
            }
        }
        if !done {
            return Err(SftpError::AuthMethodUnsupported(format!(
                "sunucu ek yöntem istiyor ({remaining}); ayarlarda 'anahtar + parola' seçmeyi deneyin"
            )));
        }
        Ok::<_, SftpError>(())
    };
    tokio::select! {
        _ = cancel.cancelled() => return Err(SftpError::Cancelled),
        r = tokio::time::timeout(p.timeout, auth) => match r {
            Err(_) => return Err(SftpError::Network("kimlik doğrulama zaman aşımı".into())),
            Ok(r) => r?,
        },
    }

    let channel = handle.channel_open_session().await.map_err(classify_russh)?;
    channel.request_subsystem(true, "sftp").await.map_err(classify_russh)?;
    let sftp = tokio::time::timeout(p.timeout, SftpSession::new(channel.into_stream()))
        .await
        .map_err(|_| SftpError::Network("SFTP alt sistemi zaman aşımı".into()))?
        .map_err(|e| classify_sftp(e, "sftp"))?;
    sftp.set_timeout(60);
    Ok(Conn { handle, sftp, host_key })
}

impl Conn {
    pub async fn close(self) {
        let _ = self.sftp.close().await;
        let _ = self.handle.disconnect(russh::Disconnect::ByApplication, "", "tr").await;
    }

    /// Uzak dosya boyutu; yoksa None.
    pub async fn remote_size(&self, path: &str) -> Result<Option<u64>, SftpError> {
        match self.sftp.metadata(path).await {
            Ok(m) => Ok(Some(m.len())),
            Err(e) => match classify_sftp(e, path) {
                SftpError::NoSuchPath(_) => Ok(None),
                other => Err(other),
            },
        }
    }

    pub async fn is_dir(&self, path: &str) -> Result<bool, SftpError> {
        match self.sftp.metadata(path).await {
            Ok(m) => Ok(m.is_dir()),
            Err(e) => match classify_sftp(e, path) {
                SftpError::NoSuchPath(_) => Ok(false),
                other => Err(other),
            },
        }
    }

    pub async fn ensure_dir(&self, path: &str) -> Result<(), SftpError> {
        if self.is_dir(path).await? {
            return Ok(());
        }
        self.sftp.create_dir(path).await.map_err(|e| classify_sftp(e, path))
    }

    /// Yerel dosyayı akış halinde yükler. `offset > 0` ise onaylı kontrol noktasından devam eder.
    /// `progress(gönderilen, kontrol_noktası)`: SFTP yazmaları ardışık gönderildiğinden uzak
    /// boyut, kesintisiz yazılmış ön eki garanti etmez. Bu yüzden her CHECKPOINT baytta
    /// bekleyen tüm yazma onayları alınır ve yalnızca bu nokta devam için güvenilir sayılır.
    pub async fn upload(
        &self,
        local: &std::path::Path,
        remote: &str,
        offset: u64,
        cancel: &CancellationToken,
        progress: &mut (dyn FnMut(u64, Option<u64>) + Send),
    ) -> Result<u64, SftpError> {
        const CHECKPOINT: u64 = 8 * 1024 * 1024;
        let mut lf = tokio::fs::File::open(local).await.map_err(|e| SftpError::LocalFile(e.to_string()))?;
        let total = lf.metadata().await.map_err(|e| SftpError::LocalFile(e.to_string()))?.len();
        if offset > total {
            return Err(SftpError::SizeMismatch(format!("{remote}: uzak dosya yerel dosyadan büyük")));
        }
        let flags = if offset == 0 {
            OpenFlags::CREATE | OpenFlags::TRUNCATE | OpenFlags::WRITE
        } else {
            OpenFlags::WRITE
        };
        let mut rf = self.sftp.open_with_flags(remote, flags).await.map_err(|e| classify_sftp(e, remote))?;
        if offset > 0 {
            lf.seek(std::io::SeekFrom::Start(offset)).await.map_err(|e| SftpError::LocalFile(e.to_string()))?;
            rf.seek(std::io::SeekFrom::Start(offset)).await.map_err(|e| classify_io_msg(&e.to_string(), remote))?;
        }
        let mut buf = vec![0u8; 256 * 1024];
        let mut sent = offset;
        let mut next_cp = offset + CHECKPOINT;
        loop {
            if cancel.is_cancelled() {
                let _ = rf.flush().await;
                return Err(SftpError::Cancelled);
            }
            let n = lf.read(&mut buf).await.map_err(|e| SftpError::LocalFile(e.to_string()))?;
            if n == 0 {
                break;
            }
            tokio::select! {
                _ = cancel.cancelled() => { return Err(SftpError::Cancelled); }
                r = rf.write_all(&buf[..n]) => r.map_err(|e| classify_io_msg(&e.to_string(), remote))?,
            }
            sent += n as u64;
            if sent >= next_cp {
                // bekleyen yazma onaylarını topla: buraya kadar uzak veri kesintisiz
                rf.flush().await.map_err(|e| classify_io_msg(&e.to_string(), remote))?;
                next_cp = sent + CHECKPOINT;
                progress(sent, Some(sent));
            } else {
                progress(sent, None);
            }
        }
        rf.shutdown().await.map_err(|e| classify_io_msg(&e.to_string(), remote))?;
        progress(sent, Some(sent));
        Ok(sent)
    }

    pub async fn rename(&self, from: &str, to: &str) -> Result<(), SftpError> {
        self.sftp.rename(from, to).await.map_err(|e| classify_sftp(e, to))
    }

    pub async fn list_count(&self, path: &str) -> Result<usize, SftpError> {
        let rd = self.sftp.read_dir(path).await.map_err(|e| classify_sftp(e, path))?;
        Ok(rd.count())
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestReport {
    pub host_key: ObservedHostKey,
    pub authenticated: bool,
    pub remote_root_exists: bool,
    pub remote_root_listable: bool,
    pub entry_count: Option<usize>,
    pub note: String,
}

/// "Bağlantıyı test et": bağlanır, doğrular, uzak dizini kontrol eder.
/// Dosya yüklemez, silmez veya yeniden adlandırmaz.
pub async fn test_connection(p: &ConnParams, root: &str) -> Result<TestReport, SftpError> {
    let cancel = CancellationToken::new();
    let conn = connect(p, &cancel).await?;
    let exists = conn.is_dir(root).await;
    let (exists, listable, count) = match exists {
        Ok(true) => match conn.list_count(root).await {
            Ok(n) => (true, true, Some(n)),
            Err(_) => (true, false, None),
        },
        Ok(false) => (false, false, None),
        Err(SftpError::PermissionDenied(_)) => (true, false, None),
        Err(e) => {
            let hk = conn.host_key.clone();
            conn.close().await;
            let _ = hk;
            return Err(e);
        }
    };
    let host_key = conn.host_key.clone();
    conn.close().await;
    Ok(TestReport {
        host_key,
        authenticated: true,
        remote_root_exists: exists,
        remote_root_listable: listable,
        entry_count: count,
        note: "Listeleme başarılı olsa bile yazma izni bu testte doğrulanmaz (test dosya yüklemez).".into(),
    })
}
