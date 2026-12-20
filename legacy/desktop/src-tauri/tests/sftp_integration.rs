//! Kontrollü yerel SFTP sunucusunda uçtan uca testler. Gerçek partner sunucusu kullanılmaz.

mod common;

use common::*;
use ocean_delivery_lib::db;
use ocean_delivery_lib::error::AppResult;
use ocean_delivery_lib::model::{Release, Track};
use ocean_delivery_lib::package::{self, PrepareInput, Target};
use ocean_delivery_lib::rules::{Rule, RuleSet, RuleStatus};
use ocean_delivery_lib::sftp::{self, AuthMethod, ConnParams, SftpError};
use ocean_delivery_lib::transfer::{Ctx, Events, Progress, TransferManager};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const PASSWORD: &str = "Test-Hesap-Parolasi-42";

fn params(srv: &TestServer, key: Option<PathBuf>, pp: Option<&str>, pw: Option<&str>, auth: AuthMethod, trusted: bool) -> ConnParams {
    ConnParams {
        host: "127.0.0.1".into(),
        port: srv.port,
        user: "tester".into(),
        auth,
        key_path: key,
        key_passphrase: pp.map(String::from),
        password: pw.map(String::from),
        timeout: Duration::from_secs(10),
        trusted: if trusted { Some(fingerprint(&srv.host_key)) } else { None },
    }
}

fn conf(client: &russh::keys::PrivateKey) -> ServerConf {
    ServerConf { user: "tester".into(), client_key: Some(client.public_key().clone()), password: Some(PASSWORD.into()), require_both: false }
}

#[tokio::test(flavor = "multi_thread")]
async fn key_auth_and_unknown_host_key() {
    let client = random_key();
    let srv = TestServer::start(conf(&client)).await;
    let dir = tempfile::tempdir().unwrap();
    let key = write_key_file(dir.path(), "lost_label_test.dat", &client, None);

    // bilinmeyen host key: kimlik doğrulama yapılmadan durur, parmak izi gösterilir
    let e = sftp::test_connection(&params(&srv, Some(key.clone()), None, None, AuthMethod::Key, false), "/upload")
        .await
        .unwrap_err();
    match &e {
        SftpError::UnknownHostKey(o) => {
            assert_eq!((o.algorithm.clone(), o.fingerprint.clone()), fingerprint(&srv.host_key));
            assert!(o.fingerprint.starts_with("SHA256:"));
        }
        other => panic!("{other:?}"),
    }
    assert_eq!(srv.fault.auth_attempts.load(std::sync::atomic::Ordering::SeqCst), 0, "host key teyitsiz kimlik gönderilmemeli");

    // güvenildikten sonra
    let rep = sftp::test_connection(&params(&srv, Some(key), None, None, AuthMethod::Key, true), "/upload").await.unwrap();
    assert!(rep.authenticated && rep.remote_root_exists && rep.remote_root_listable);
    assert!(rep.note.contains("yazma izni"));
    // test hiçbir dosya oluşturmadı
    assert_eq!(std::fs::read_dir(srv.root.join("upload")).unwrap().count(), 0);
    assert!(srv.fault.open_log.lock().unwrap().is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn changed_host_key_is_refused() {
    let client = random_key();
    let srv = TestServer::start(conf(&client)).await;
    let dir = tempfile::tempdir().unwrap();
    let key = write_key_file(dir.path(), "k.dat", &client, None);
    let mut p = params(&srv, Some(key), None, None, AuthMethod::Key, true);
    let other = random_key();
    p.trusted = Some(fingerprint(&other));
    match sftp::test_connection(&p, "/upload").await.unwrap_err() {
        SftpError::HostKeyChanged { observed, .. } => assert_eq!(observed.fingerprint, fingerprint(&srv.host_key).1),
        e => panic!("{e:?}"),
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn passphrase_protected_key() {
    let client = random_key();
    let srv = TestServer::start(conf(&client)).await;
    let dir = tempfile::tempdir().unwrap();
    let key = write_key_file(dir.path(), "enc.dat", &client, Some("anahtar-parolasi"));
    assert_eq!(sftp::check_key(&key, None).unwrap_err(), SftpError::KeyPassphraseNeeded);
    assert_eq!(sftp::check_key(&key, Some("yanlis")).unwrap_err(), SftpError::KeyPassphraseWrong);
    assert_eq!(sftp::check_key(&key, Some("anahtar-parolasi")).unwrap(), "ssh-ed25519");
    let e = sftp::test_connection(&params(&srv, Some(key.clone()), None, None, AuthMethod::Key, true), "/upload").await.unwrap_err();
    assert_eq!(e, SftpError::KeyPassphraseNeeded);
    let e = sftp::test_connection(&params(&srv, Some(key.clone()), Some(PASSWORD), None, AuthMethod::Key, true), "/upload").await.unwrap_err();
    assert_eq!(e, SftpError::KeyPassphraseWrong, "hesap parolası anahtar parolası yerine kullanılamaz");
    sftp::test_connection(&params(&srv, Some(key), Some("anahtar-parolasi"), None, AuthMethod::Key, true), "/upload").await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn wrong_key_and_password_auth() {
    let client = random_key();
    let srv = TestServer::start(conf(&client)).await;
    let dir = tempfile::tempdir().unwrap();
    let wrong = write_key_file(dir.path(), "wrong.dat", &random_key(), None);
    let e = sftp::test_connection(&params(&srv, Some(wrong), None, None, AuthMethod::Key, true), "/upload").await.unwrap_err();
    assert!(matches!(e, SftpError::AuthFailed(_)), "{e:?}");
    assert!(!e.retryable());
    // eksik anahtar dosyası
    let e = sftp::test_connection(&params(&srv, Some(dir.path().join("yok.dat")), None, None, AuthMethod::Key, true), "/upload").await.unwrap_err();
    assert!(matches!(e, SftpError::KeyMissing(_)));
    // hesap parolası
    sftp::test_connection(&params(&srv, None, None, Some(PASSWORD), AuthMethod::Password, true), "/upload").await.unwrap();
    let e = sftp::test_connection(&params(&srv, None, None, Some("yanlis-parola"), AuthMethod::Password, true), "/upload").await.unwrap_err();
    assert!(matches!(e, SftpError::AuthFailed(_)));
    assert!(!e.message().contains("yanlis-parola"));
}

#[tokio::test(flavor = "multi_thread")]
async fn key_plus_password_multi_step() {
    let client = random_key();
    let mut c = conf(&client);
    c.require_both = true;
    let srv = TestServer::start(c).await;
    let dir = tempfile::tempdir().unwrap();
    let key = write_key_file(dir.path(), "k.dat", &client, None);
    let e = sftp::test_connection(&params(&srv, Some(key.clone()), None, None, AuthMethod::Key, true), "/upload").await.unwrap_err();
    assert!(matches!(e, SftpError::AuthMethodUnsupported(_)), "{e:?}");
    sftp::test_connection(&params(&srv, Some(key), None, Some(PASSWORD), AuthMethod::KeyPassword, true), "/upload").await.unwrap();
}

// ---------------- Aktarım motoru ----------------

struct Rec {
    progress: Mutex<Vec<Progress>>,
}
impl Events for Rec {
    fn progress(&self, p: &Progress) {
        self.progress.lock().unwrap().push(p.clone());
    }
    fn changed(&self, _: &str) {}
}

fn write_wav(path: &Path, secs: f32) {
    let rate = 44100u32;
    let frames = (rate as f32 * secs) as u32;
    let data_len = frames * 4;
    let mut f = std::fs::File::create(path).unwrap();
    f.write_all(b"RIFF").unwrap();
    f.write_all(&(36 + data_len).to_le_bytes()).unwrap();
    f.write_all(b"WAVEfmt ").unwrap();
    f.write_all(&16u32.to_le_bytes()).unwrap();
    f.write_all(&1u16.to_le_bytes()).unwrap();
    f.write_all(&2u16.to_le_bytes()).unwrap();
    f.write_all(&rate.to_le_bytes()).unwrap();
    f.write_all(&(rate * 4).to_le_bytes()).unwrap();
    f.write_all(&4u16.to_le_bytes()).unwrap();
    f.write_all(&16u16.to_le_bytes()).unwrap();
    f.write_all(b"data").unwrap();
    f.write_all(&data_len.to_le_bytes()).unwrap();
    let mut buf = Vec::with_capacity(data_len as usize);
    for i in 0..frames {
        let v = ((i as f32 * 0.05).sin() * 9000.0) as i16;
        buf.extend_from_slice(&v.to_le_bytes());
        buf.extend_from_slice(&v.to_le_bytes());
    }
    f.write_all(&buf).unwrap();
}

fn rules(redelivery: Option<&str>, staging: &str) -> RuleSet {
    let c = |k: &str, v: &str| Rule {
        key: k.into(),
        value: Some(v.into()),
        status: RuleStatus::Confirmed,
        source: "user_confirmation".into(),
        confirmed_at: None,
        note: String::new(),
    };
    let mut v = vec![
        c("release_folder", "{upc}"),
        c("asset_naming", "track_{nnn}.wav;image.jpg"),
        c("excel_filename", "{upc}.xlsx"),
        c("excel_submission_method", "sftp"),
        c("excel_remote_path", "{release_folder}"),
        c("media_reference_format", "ftp://{host}{root}/{folder}/{file}"),
        c("import_trigger", "automatic"),
        c("staging_policy", staging),
        c("acknowledgement_method", "manual"),
    ];
    if let Some(p) = redelivery {
        v.push(c("redelivery_policy", p));
    }
    RuleSet::from_vec(v)
}

struct Env {
    _dir: tempfile::TempDir,
    db_path: PathBuf,
    pkgs: PathBuf,
    release_id: String,
    key: PathBuf,
    srv: TestServer,
    rec: Arc<Rec>,
}

async fn setup(n_tracks: usize, secs: f32, root: &str) -> Env {
    let client = random_key();
    let srv = TestServer::start(conf(&client)).await;
    let dir = tempfile::tempdir().unwrap();
    let key = write_key_file(dir.path(), "lost_label_test.dat", &client, None);
    let db_path = dir.path().join("catalog.sqlite");
    let mut conn = db::open(&db_path).unwrap();
    let art = dir.path().join("cover.jpg");
    image::RgbImage::from_fn(1400, 1400, |x, y| image::Rgb([(x % 251) as u8, (y % 241) as u8, 30])).save(&art).unwrap();
    let mut r = Release {
        upc: "0012345678905".into(),
        title: "Entegrasyon Testi".into(),
        artists: vec!["Test Sanatçı".into()],
        label: "Örnek Label".into(),
        original_release_date: "2026-01-09".into(),
        territories: vec!["WW".into()],
        catalog_code: "OD0001".into(),
        artwork_path: Some(art.to_string_lossy().into()),
        ..Default::default()
    };
    for i in 0..n_tracks {
        let p = dir.path().join(format!("kaynak {i}.wav"));
        write_wav(&p, secs);
        r.tracks.push(Track {
            isrc: format!("TRA1B24{:05}", i + 1),
            title: format!("Parça {i}"),
            artists: vec!["Test Sanatçı".into()],
            composers: vec!["Besteci".into()],
            instrumental: true,
            genre: "Electronic".into(),
            wav_path: Some(p.to_string_lossy().into()),
            ..Default::default()
        });
    }
    db::save_release(&mut conn, &mut r).unwrap();
    let _ = root;
    Env { pkgs: dir.path().join("packages"), _dir: dir, db_path, release_id: r.id, key, srv, rec: Arc::new(Rec { progress: Mutex::new(vec![]) }) }
}

fn prepare(env: &Env, rs: &RuleSet, root: &str, redelivery: bool) -> AppResult<db::Delivery> {
    let mut conn = db::open(&env.db_path).unwrap();
    package::prepare(
        &mut conn,
        rs,
        PrepareInput {
            release_id: &env.release_id,
            target: Target { host: "127.0.0.1".into(), port: Some(env.srv.port), user: "tester".into(), root: root.into() },
            redelivery,
            packages_dir: &env.pkgs,
        },
    )
}

fn manager(env: &Env, rs: RuleSet) -> Arc<TransferManager> {
    let p = params(&env.srv, Some(env.key.clone()), None, None, AuthMethod::Key, true);
    let rs2 = rs.clone();
    let m = TransferManager::new(Ctx {
        db_path: env.db_path.clone(),
        events: env.rec.clone(),
        conn_params: Arc::new(move || Ok(p.clone())),
        rules: Arc::new(move || Ok(rs2.clone())),
        max_retries: Arc::new(|| 3),
        backoff_base: Duration::from_millis(50),
    });
    m.start_on(&tokio::runtime::Handle::current());
    m
}

async fn wait_status(env: &Env, id: &str, want: &[&str], secs: u64) -> db::Delivery {
    let deadline = std::time::Instant::now() + Duration::from_secs(secs);
    loop {
        let d = db::get_delivery(&db::open(&env.db_path).unwrap(), id).unwrap();
        if want.contains(&d.status.as_str()) {
            return d;
        }
        if std::time::Instant::now() > deadline {
            let ev = db::events(&db::open(&env.db_path).unwrap(), id).unwrap();
            panic!("durum {} bekleniyordu, şu an {} — olaylar: {:?}", want.join("/"), d.status, ev);
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

fn remote(env: &Env, p: &str) -> PathBuf {
    env.srv.root.join(p.trim_start_matches('/'))
}

#[tokio::test(flavor = "multi_thread")]
async fn full_delivery_order_and_integrity() {
    let env = setup(3, 0.4, "/upload").await;
    let rs = rules(None, "none");
    let d = prepare(&env, &rs, "/upload", false).unwrap();
    // kaydetmek/hazırlamak yüklemeyi başlatmaz
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(env.srv.fault.open_log.lock().unwrap().is_empty());
    let m = manager(&env, rs);
    assert!(env.srv.fault.open_log.lock().unwrap().is_empty(), "uygulama açılışı aktarım başlatmaz");
    m.enqueue(&d.id).unwrap();
    let done = wait_status(&env, &d.id, &["uploaded_awaiting", "failed"], 30).await;
    assert_eq!(done.status, "uploaded_awaiting", "{:?}", db::events(&db::open(&env.db_path).unwrap(), &d.id));
    // içerik bire bir
    for f in &done.files {
        let local = std::fs::read(Path::new(&d.package_dir).join(&f.delivery_name)).unwrap();
        let rem = std::fs::read(remote(&env, &f.remote_path)).unwrap();
        assert_eq!(local, rem, "{}", f.delivery_name);
        assert_eq!(f.status, "done");
        assert_eq!(f.verified.as_deref(), Some("size"));
    }
    // sıra: wav'lar, kapak, en son Excel
    let log = env.srv.fault.open_log.lock().unwrap().clone();
    assert_eq!(
        log,
        vec![
            "/upload/0012345678905/track_001.wav",
            "/upload/0012345678905/track_002.wav",
            "/upload/0012345678905/track_003.wav",
            "/upload/0012345678905/image.jpg",
            "/upload/0012345678905/0012345678905.xlsx",
        ]
    );
    // manifest sunucuya gitmedi
    assert!(!remote(&env, "/upload/0012345678905/manifest.json").exists());
    // ilerleme olayları
    let pr = env.rec.progress.lock().unwrap();
    let last = pr.iter().filter(|p| p.phase == "uploading").next_back().unwrap();
    assert_eq!(last.total_sent, last.total_bytes);
    // loglarda hassas veri yok
    let ev = db::events(&db::open(&env.db_path).unwrap(), &d.id).unwrap();
    for e in ev {
        assert!(!e.message.contains(PASSWORD));
        assert!(!e.message.contains("PRIVATE KEY"));
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn connection_drop_retries_and_resumes() {
    let env = setup(2, 3.0, "/upload").await; // ~529 KB/parça
    let rs = rules(None, "none");
    let d = prepare(&env, &rs, "/upload", false).unwrap();
    env.srv.fault.kill_after_bytes.store(700_000, std::sync::atomic::Ordering::SeqCst);
    let m = manager(&env, rs);
    m.enqueue(&d.id).unwrap();
    let done = wait_status(&env, &d.id, &["uploaded_awaiting", "failed"], 60).await;
    assert_eq!(done.status, "uploaded_awaiting", "{:?}", db::events(&db::open(&env.db_path).unwrap(), &d.id));
    assert!(done.retry_count >= 1);
    assert!(env.srv.fault.killed.load(std::sync::atomic::Ordering::SeqCst));
    for f in &done.files {
        let local = std::fs::read(Path::new(&d.package_dir).join(&f.delivery_name)).unwrap();
        let rem = std::fs::read(remote(&env, &f.remote_path)).unwrap();
        let diff = local.iter().zip(rem.iter()).position(|(a, b)| a != b);
        assert!(local == rem, "yarım dosya düzgün tamamlanmalı: {} yerel {} uzak {} ilk fark {:?} olaylar {:?}",
            f.delivery_name, local.len(), rem.len(), diff, db::events(&db::open(&env.db_path).unwrap(), &d.id).unwrap().iter().map(|e| e.message.clone()).collect::<Vec<_>>());
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn permission_denied_fails_without_retry() {
    let env = setup(1, 0.2, "/denied").await;
    let rs = rules(None, "none");
    let d = prepare(&env, &rs, "/denied", false).unwrap();
    let m = manager(&env, rs);
    m.enqueue(&d.id).unwrap();
    let done = wait_status(&env, &d.id, &["failed", "uploaded_awaiting"], 30).await;
    assert_eq!(done.status, "failed");
    assert_eq!(done.error_code.as_deref(), Some("permission_denied"));
    assert_eq!(done.retry_count, 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn remote_conflict_is_not_overwritten() {
    let env = setup(1, 0.2, "/upload").await;
    let rs = rules(None, "none");
    let d = prepare(&env, &rs, "/upload", false).unwrap();
    let existing = remote(&env, "/upload/0012345678905/track_001.wav");
    std::fs::create_dir_all(existing.parent().unwrap()).unwrap();
    std::fs::write(&existing, b"partner tarafinda mevcut dosya").unwrap();
    let m = manager(&env, rs);
    m.enqueue(&d.id).unwrap();
    let done = wait_status(&env, &d.id, &["failed", "uploaded_awaiting"], 30).await;
    assert_eq!(done.error_code.as_deref(), Some("remote_conflict"));
    assert_eq!(std::fs::read(&existing).unwrap(), b"partner tarafinda mevcut dosya");
}

#[tokio::test(flavor = "multi_thread")]
async fn cancel_and_pause_resume() {
    let env = setup(2, 2.0, "/upload").await;
    let rs = rules(None, "none");
    env.srv.fault.write_delay_ms.store(15, std::sync::atomic::Ordering::SeqCst);
    let d = prepare(&env, &rs, "/upload", false).unwrap();
    let m = manager(&env, rs.clone());
    m.enqueue(&d.id).unwrap();
    wait_status(&env, &d.id, &["uploading"], 10).await;
    // biraz veri gitsin
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    while env.srv.fault.written.load(std::sync::atomic::Ordering::SeqCst) < 100_000 && std::time::Instant::now() < deadline {
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    m.pause(&d.id).unwrap();
    let p = wait_status(&env, &d.id, &["paused"], 10).await;
    assert!(p.files.iter().any(|f| f.bytes_sent > 0), "devam için gönderilen bayt kaydedilmeli");
    env.srv.fault.write_delay_ms.store(0, std::sync::atomic::Ordering::SeqCst);
    m.enqueue(&d.id).unwrap();
    let done = wait_status(&env, &d.id, &["uploaded_awaiting", "failed"], 30).await;
    assert_eq!(done.status, "uploaded_awaiting", "{:?}", db::events(&db::open(&env.db_path).unwrap(), &d.id));
    for f in &done.files {
        assert_eq!(
            std::fs::read(Path::new(&d.package_dir).join(&f.delivery_name)).unwrap(),
            std::fs::read(remote(&env, &f.remote_path)).unwrap()
        );
    }

    // iptal: başka bir yayın klasörüne yeni teslimat (yeniden teslimat politikası 'overwrite')
    let rs2 = rules(Some("overwrite"), "none");
    let d2 = prepare(&env, &rs2, "/upload", true).unwrap();
    let m2 = manager(&env, rs2);
    env.srv.fault.write_delay_ms.store(15, std::sync::atomic::Ordering::SeqCst);
    m2.enqueue(&d2.id).unwrap();
    wait_status(&env, &d2.id, &["uploading"], 10).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    m2.cancel(&d2.id).unwrap();
    let c = wait_status(&env, &d2.id, &["cancelled"], 10).await;
    assert_eq!(c.status, "cancelled");
    let ev = db::events(&db::open(&env.db_path).unwrap(), &d2.id).unwrap();
    assert!(ev.iter().any(|e| e.message.contains("silinmedi")));
}

#[tokio::test(flavor = "multi_thread")]
async fn temp_suffix_staging_renames_after_complete() {
    let env = setup(1, 0.3, "/upload").await;
    let rs = rules(None, "temp_suffix:.part");
    let d = prepare(&env, &rs, "/upload", false).unwrap();
    let m = manager(&env, rs);
    m.enqueue(&d.id).unwrap();
    let done = wait_status(&env, &d.id, &["uploaded_awaiting", "failed"], 30).await;
    assert_eq!(done.status, "uploaded_awaiting");
    let log = env.srv.fault.open_log.lock().unwrap().clone();
    assert!(log.iter().all(|p| p.ends_with(".part")), "{log:?}");
    assert!(remote(&env, "/upload/0012345678905/track_001.wav").exists());
    assert!(!remote(&env, "/upload/0012345678905/track_001.wav.part").exists());
}

#[tokio::test(flavor = "multi_thread")]
async fn rules_change_after_prepare_blocks_send() {
    let env = setup(1, 0.2, "/upload").await;
    let d = prepare(&env, &rules(None, "none"), "/upload", false).unwrap();
    let m = manager(&env, rules(None, "temp_suffix:.part"));
    let e = m.enqueue(&d.id).unwrap_err();
    assert_eq!(e.code, "rules_changed");
}

#[tokio::test(flavor = "multi_thread")]
async fn interrupted_transfer_recovered_as_paused() {
    let env = setup(1, 0.2, "/upload").await;
    let d = prepare(&env, &rules(None, "none"), "/upload", false).unwrap();
    let conn = db::open(&env.db_path).unwrap();
    db::set_delivery_status(&conn, &d.id, "uploading").unwrap(); // uygulama çöktü gibi
    assert_eq!(db::recover_interrupted(&conn).unwrap(), 1);
    assert_eq!(db::get_delivery(&conn, &d.id).unwrap().status, "paused");
}

#[tokio::test(flavor = "multi_thread")]
async fn large_file_resumes_from_acknowledged_checkpoint() {
    let env = setup(1, 65.0, "/upload").await; // ~11.5 MB
    let rs = rules(None, "none");
    let d = prepare(&env, &rs, "/upload", false).unwrap();
    env.srv.fault.kill_after_bytes.store(10_000_000, std::sync::atomic::Ordering::SeqCst);
    let m = manager(&env, rs);
    m.enqueue(&d.id).unwrap();
    let done = wait_status(&env, &d.id, &["uploaded_awaiting", "failed"], 60).await;
    let ev: Vec<String> = db::events(&db::open(&env.db_path).unwrap(), &d.id).unwrap().into_iter().map(|e| e.message).collect();
    assert_eq!(done.status, "uploaded_awaiting", "{ev:?}");
    assert!(ev.iter().any(|m| m.contains("8388608 bayttan")), "8 MiB kontrol noktasından devam edilmeli: {ev:?}");
    let f = &done.files[0];
    assert_eq!(
        std::fs::read(Path::new(&d.package_dir).join(&f.delivery_name)).unwrap(),
        std::fs::read(remote(&env, &f.remote_path)).unwrap()
    );
}
