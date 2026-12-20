//! Kontrollü yerel SFTP test sunucusu (russh + russh-sftp, 127.0.0.1, geçici klasör).
//! Gerçek sunucuya bağlanılmaz; anahtarlar test anında üretilir ve diske yalnızca
//! geçici klasöre yazılır.

#![allow(dead_code)]

use russh::keys::{Algorithm, PrivateKey, PublicKey};
use russh::server::{Auth, Msg, Session};
use russh::{Channel, ChannelId, MethodKind, MethodSet};
use russh_sftp::protocol::{Attrs, Data, File, FileAttributes, Handle, Name, OpenFlags, Status, StatusCode, Version};
use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

#[derive(Default)]
pub struct Fault {
    /// Toplam yazılan bayt bu değeri geçince bağlantı koparılır (bir kez).
    pub kill_after_bytes: AtomicU64,
    pub killed: AtomicBool,
    pub written: AtomicU64,
    /// Her yazmada gecikme (ms) — iptal/duraklatma testleri için.
    pub write_delay_ms: AtomicU64,
    pub sessions: Mutex<Vec<tokio::task::AbortHandle>>,
    /// Sunucunun dosya açma sırası (uzak yol).
    pub open_log: Mutex<Vec<String>>,
    pub auth_attempts: AtomicUsize,
}

impl Fault {
    fn kill_all(&self) {
        for h in self.sessions.lock().unwrap().drain(..) {
            h.abort();
        }
    }
}

#[derive(Clone)]
pub struct ServerConf {
    pub user: String,
    pub client_key: Option<PublicKey>,
    pub password: Option<String>,
    /// Anahtar + parola birlikte zorunlu
    pub require_both: bool,
}

pub struct TestServer {
    pub port: u16,
    pub root: PathBuf,
    pub host_key: PrivateKey,
    pub fault: Arc<Fault>,
    _dir: tempfile::TempDir,
}

pub fn random_key() -> PrivateKey {
    PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).unwrap()
}

pub fn fingerprint(k: &PrivateKey) -> (String, String) {
    let o = ocean_delivery_lib::sftp::fingerprint_of(k.public_key());
    (o.algorithm, o.fingerprint)
}

/// OpenSSH biçiminde .dat uzantılı anahtar dosyası (isteğe bağlı parolalı).
pub fn write_key_file(dir: &Path, name: &str, k: &PrivateKey, passphrase: Option<&str>) -> PathBuf {
    let p = dir.join(name);
    let k = match passphrase {
        Some(pp) => k.encrypt(&mut rand::rng(), pp).unwrap(),
        None => k.clone(),
    };
    std::fs::write(&p, k.to_openssh(russh::keys::ssh_key::LineEnding::LF).unwrap().as_bytes()).unwrap();
    p
}

impl TestServer {
    pub async fn start(conf: ServerConf) -> TestServer {
        Self::start_with_key(conf, random_key()).await
    }

    pub async fn start_with_key(conf: ServerConf, host_key: PrivateKey) -> TestServer {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_path_buf();
        std::fs::create_dir_all(root.join("upload")).unwrap();
        std::fs::create_dir_all(root.join("denied")).unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let fault = Arc::new(Fault::default());
        let config = Arc::new(russh::server::Config {
            keys: vec![host_key.clone()],
            auth_rejection_time: Duration::from_millis(10),
            auth_rejection_time_initial: Some(Duration::from_millis(0)),
            inactivity_timeout: Some(Duration::from_secs(30)),
            ..Default::default()
        });
        let (r2, f2) = (root.clone(), fault.clone());
        tokio::spawn(async move {
            loop {
                let Ok((sock, _)) = listener.accept().await else { break };
                let h = SshHandler { conf: conf.clone(), root: r2.clone(), fault: f2.clone(), key_ok: false, chans: HashMap::new() };
                let cfg = config.clone();
                let task = tokio::spawn(async move {
                    if let Ok(s) = russh::server::run_stream(cfg, sock, h).await {
                        let _ = s.await;
                    }
                });
                f2.sessions.lock().unwrap().push(task.abort_handle());
            }
        });
        TestServer { port, root, host_key, fault, _dir: dir }
    }
}

struct SshHandler {
    conf: ServerConf,
    root: PathBuf,
    fault: Arc<Fault>,
    key_ok: bool,
    chans: HashMap<ChannelId, Channel<Msg>>,
}

impl russh::server::Handler for SshHandler {
    type Error = russh::Error;

    async fn auth_password(&mut self, user: &str, password: &str) -> Result<Auth, Self::Error> {
        self.fault.auth_attempts.fetch_add(1, Ordering::SeqCst);
        let ok = user == self.conf.user && self.conf.password.as_deref() == Some(password);
        if ok && (!self.conf.require_both || self.key_ok) {
            return Ok(Auth::Accept);
        }
        Ok(Auth::Reject { proceed_with_methods: None, partial_success: false })
    }

    async fn auth_publickey(&mut self, user: &str, key: russh::server::VerifiedPublicKey<'_>) -> Result<Auth, Self::Error> {
        self.fault.auth_attempts.fetch_add(1, Ordering::SeqCst);
        let ok = user == self.conf.user && self.conf.client_key.as_ref().map(|k| k.key_data() == key.public_key.key_data()).unwrap_or(false);
        if !ok {
            return Ok(Auth::Reject { proceed_with_methods: None, partial_success: false });
        }
        if self.conf.require_both {
            self.key_ok = true;
            return Ok(Auth::Reject {
                proceed_with_methods: Some(MethodSet::from(&[MethodKind::Password][..])),
                partial_success: true,
            });
        }
        Ok(Auth::Accept)
    }

    async fn channel_open_session(
        &mut self,
        channel: Channel<Msg>,
        reply: russh::server::ChannelOpenHandle,
        _s: &mut Session,
    ) -> Result<(), Self::Error> {
        self.chans.insert(channel.id(), channel);
        reply.accept().await;
        Ok(())
    }

    async fn subsystem_request(&mut self, id: ChannelId, name: &str, session: &mut Session) -> Result<(), Self::Error> {
        if name == "sftp" {
            if let Some(ch) = self.chans.remove(&id) {
                session.channel_success(id)?;
                let fs = Fs { root: self.root.clone(), fault: self.fault.clone(), handles: HashMap::new(), next: 0 };
                russh_sftp::server::run(ch.into_stream(), fs).await;
                return Ok(());
            }
        }
        session.channel_failure(id)?;
        Ok(())
    }
}

enum H {
    File(std::fs::File),
    Dir(Vec<File>, bool),
}

struct Fs {
    root: PathBuf,
    fault: Arc<Fault>,
    handles: HashMap<String, H>,
    next: u64,
}

fn ok(id: u32) -> Status {
    Status { id, status_code: StatusCode::Ok, error_message: "Ok".into(), language_tag: "en-US".into() }
}

fn attrs_of(m: &std::fs::Metadata) -> FileAttributes {
    let mut a = FileAttributes::empty();
    a.size = Some(m.len());
    a.permissions = Some(if m.is_dir() { 0o040755 } else { 0o100644 });
    a
}

impl Fs {
    fn local(&self, p: &str) -> Result<PathBuf, StatusCode> {
        let mut out = self.root.clone();
        for c in p.split('/') {
            match c {
                "" | "." => {}
                ".." => return Err(StatusCode::PermissionDenied),
                c => out.push(c),
            }
        }
        Ok(out)
    }
    fn denied(p: &str) -> bool {
        p.starts_with("/denied")
    }
    fn handle(&mut self, h: H) -> String {
        self.next += 1;
        let k = format!("h{}", self.next);
        self.handles.insert(k.clone(), h);
        k
    }
}

impl russh_sftp::server::Handler for Fs {
    type Error = StatusCode;
    fn unimplemented(&self) -> Self::Error {
        StatusCode::OpUnsupported
    }
    async fn init(&mut self, _v: u32, _e: HashMap<String, String>) -> Result<Version, Self::Error> {
        Ok(Version::new())
    }
    async fn realpath(&mut self, id: u32, path: String) -> Result<Name, Self::Error> {
        let p = if path.is_empty() || path == "." { "/".to_string() } else { path };
        Ok(Name { id, files: vec![File::dummy(&p)] })
    }
    async fn stat(&mut self, id: u32, path: String) -> Result<Attrs, Self::Error> {
        let l = self.local(&path)?;
        let m = std::fs::metadata(&l).map_err(|_| StatusCode::NoSuchFile)?;
        Ok(Attrs { id, attrs: attrs_of(&m) })
    }
    async fn lstat(&mut self, id: u32, path: String) -> Result<Attrs, Self::Error> {
        self.stat(id, path).await
    }
    async fn fstat(&mut self, id: u32, handle: String) -> Result<Attrs, Self::Error> {
        match self.handles.get(&handle) {
            Some(H::File(f)) => Ok(Attrs { id, attrs: attrs_of(&f.metadata().map_err(|_| StatusCode::Failure)?) }),
            _ => Err(StatusCode::Failure),
        }
    }
    async fn open(&mut self, id: u32, filename: String, pflags: OpenFlags, _a: FileAttributes) -> Result<Handle, Self::Error> {
        if Self::denied(&filename) {
            return Err(StatusCode::PermissionDenied);
        }
        let l = self.local(&filename)?;
        if pflags.contains(OpenFlags::EXCLUDE) && l.exists() {
            return Err(StatusCode::Failure);
        }
        if !pflags.contains(OpenFlags::CREATE) && !l.exists() {
            return Err(StatusCode::NoSuchFile);
        }
        let f = std::fs::OpenOptions::new()
            .read(true)
            .write(pflags.contains(OpenFlags::WRITE))
            .create(pflags.contains(OpenFlags::CREATE))
            .truncate(pflags.contains(OpenFlags::TRUNCATE))
            .open(&l)
            .map_err(|_| StatusCode::NoSuchFile)?;
        if pflags.contains(OpenFlags::WRITE) {
            self.fault.open_log.lock().unwrap().push(filename.clone());
        }
        Ok(Handle { id, handle: self.handle(H::File(f)) })
    }
    async fn write(&mut self, id: u32, handle: String, offset: u64, data: Vec<u8>) -> Result<Status, Self::Error> {
        let d = self.fault.write_delay_ms.load(Ordering::SeqCst);
        if d > 0 {
            tokio::time::sleep(Duration::from_millis(d)).await;
        }
        let limit = self.fault.kill_after_bytes.load(Ordering::SeqCst);
        let total = self.fault.written.fetch_add(data.len() as u64, Ordering::SeqCst) + data.len() as u64;
        if limit > 0 && total > limit && !self.fault.killed.swap(true, Ordering::SeqCst) {
            // önce bu parçanın yarısını yaz, sonra bağlantıyı kopar (yarım aktarım)
            if let Some(H::File(f)) = self.handles.get_mut(&handle) {
                f.seek(SeekFrom::Start(offset)).ok();
                f.write_all(&data[..data.len() / 2]).ok();
                f.flush().ok();
            }
            self.fault.kill_all();
            return Err(StatusCode::ConnectionLost);
        }
        match self.handles.get_mut(&handle) {
            Some(H::File(f)) => {
                f.seek(SeekFrom::Start(offset)).map_err(|_| StatusCode::Failure)?;
                f.write_all(&data).map_err(|_| StatusCode::Failure)?;
                Ok(ok(id))
            }
            _ => Err(StatusCode::Failure),
        }
    }
    async fn read(&mut self, id: u32, handle: String, offset: u64, len: u32) -> Result<Data, Self::Error> {
        match self.handles.get_mut(&handle) {
            Some(H::File(f)) => {
                f.seek(SeekFrom::Start(offset)).map_err(|_| StatusCode::Failure)?;
                let mut buf = vec![0u8; len as usize];
                let n = f.read(&mut buf).map_err(|_| StatusCode::Failure)?;
                if n == 0 {
                    return Err(StatusCode::Eof);
                }
                buf.truncate(n);
                Ok(Data { id, data: buf })
            }
            _ => Err(StatusCode::Failure),
        }
    }
    async fn close(&mut self, id: u32, handle: String) -> Result<Status, Self::Error> {
        self.handles.remove(&handle);
        Ok(ok(id))
    }
    async fn opendir(&mut self, id: u32, path: String) -> Result<Handle, Self::Error> {
        let l = self.local(&path)?;
        let mut files = Vec::new();
        for e in std::fs::read_dir(&l).map_err(|_| StatusCode::NoSuchFile)? {
            let e = e.map_err(|_| StatusCode::Failure)?;
            let m = e.metadata().map_err(|_| StatusCode::Failure)?;
            files.push(File::new(e.file_name().to_string_lossy().to_string(), attrs_of(&m)));
        }
        Ok(Handle { id, handle: self.handle(H::Dir(files, false)) })
    }
    async fn readdir(&mut self, id: u32, handle: String) -> Result<Name, Self::Error> {
        match self.handles.get_mut(&handle) {
            Some(H::Dir(files, done)) if !*done => {
                *done = true;
                Ok(Name { id, files: files.clone() })
            }
            _ => Err(StatusCode::Eof),
        }
    }
    async fn mkdir(&mut self, id: u32, path: String, _a: FileAttributes) -> Result<Status, Self::Error> {
        if Self::denied(&path) {
            return Err(StatusCode::PermissionDenied);
        }
        std::fs::create_dir(self.local(&path)?).map_err(|_| StatusCode::Failure)?;
        Ok(ok(id))
    }
    async fn rename(&mut self, id: u32, old: String, new: String) -> Result<Status, Self::Error> {
        let (o, n) = (self.local(&old)?, self.local(&new)?);
        if n.exists() {
            return Err(StatusCode::Failure);
        }
        std::fs::rename(o, n).map_err(|_| StatusCode::Failure)?;
        Ok(ok(id))
    }
}
