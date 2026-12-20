//! Yerel SQLite deposu. NOT: SQLite dosyası varsayılan olarak ŞİFRELİ DEĞİLDİR;
//! Windows kullanıcı profili izinleriyle korunur. Parolalar burada tutulmaz.

use crate::error::{AppError, AppResult};
use crate::model::{now_iso, Release, Track};
use crate::rules::{Rule, RuleStatus};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::path::Path;

pub const SCHEMA_VERSION: i64 = 1;

const MIGRATIONS: &[&str] = &[
    // v1
    r#"
CREATE TABLE releases (
  id TEXT PRIMARY KEY,
  upc TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  artists TEXT NOT NULL DEFAULT '[]',
  label TEXT NOT NULL DEFAULT '',
  original_release_date TEXT NOT NULL DEFAULT '',
  territories TEXT NOT NULL DEFAULT '[]',
  catalog_code TEXT NOT NULL DEFAULT '',
  artwork_path TEXT,
  artwork_converted_path TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE tracks (
  id TEXT PRIMARY KEY,
  release_id TEXT NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  isrc TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  artists TEXT NOT NULL DEFAULT '[]',
  composers TEXT NOT NULL DEFAULT '[]',
  lyricists TEXT NOT NULL DEFAULT '[]',
  producers TEXT NOT NULL DEFAULT '[]',
  instrumental INTEGER NOT NULL DEFAULT 0,
  genre TEXT NOT NULL DEFAULT '',
  wav_path TEXT
);
CREATE INDEX tracks_release ON tracks(release_id, position);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE partner_rules (
  key TEXT PRIMARY KEY,
  value TEXT,
  status TEXT NOT NULL,
  source TEXT NOT NULL,
  confirmed_at TEXT,
  note TEXT NOT NULL DEFAULT ''
);
CREATE TABLE host_keys (
  host TEXT NOT NULL,
  port INTEGER NOT NULL,
  algorithm TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  trusted_at TEXT NOT NULL,
  PRIMARY KEY (host, port)
);
CREATE TABLE deliveries (
  id TEXT PRIMARY KEY,
  release_id TEXT NOT NULL,
  upc TEXT NOT NULL,
  attempt_no INTEGER NOT NULL,
  package_version INTEGER NOT NULL,
  status TEXT NOT NULL,
  is_redelivery INTEGER NOT NULL DEFAULT 0,
  rules_fingerprint TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  remote_dir TEXT NOT NULL,
  target TEXT NOT NULL,
  package_dir TEXT NOT NULL,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  error_code TEXT,
  error_summary TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  partner_note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX deliveries_release ON deliveries(release_id, created_at);
CREATE INDEX deliveries_upc ON deliveries(upc);
CREATE TABLE delivery_files (
  delivery_id TEXT NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL,
  source_name TEXT NOT NULL,
  delivery_name TEXT NOT NULL,
  remote_path TEXT NOT NULL,
  upload BOOLEAN NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  bytes_sent INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  verified TEXT,
  PRIMARY KEY (delivery_id, seq)
);
CREATE TABLE delivery_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  delivery_id TEXT NOT NULL,
  ts TEXT NOT NULL,
  level TEXT NOT NULL,
  message TEXT NOT NULL
);
CREATE INDEX events_delivery ON delivery_events(delivery_id, id);
"#,
];

pub fn open(path: &Path) -> AppResult<Connection> {
    let conn = Connection::open(path)?;
    conn.busy_timeout(std::time::Duration::from_secs(5))?;
    conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL;")?;
    migrate(&conn)?;
    Ok(conn)
}

pub fn migrate(conn: &Connection) -> AppResult<()> {
    let v: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if v > SCHEMA_VERSION {
        return Err(AppError::new(
            "schema_newer",
            format!("Veritabanı daha yeni bir sürümle oluşturulmuş (şema {v}). Uygulamayı güncelleyin."),
        ));
    }
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(v as usize) {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(sql)?;
        tx.execute_batch(&format!("PRAGMA user_version = {}", i + 1))?;
        tx.commit()?;
    }
    Ok(())
}

pub fn schema_version(conn: &Connection) -> AppResult<i64> {
    Ok(conn.query_row("PRAGMA user_version", [], |r| r.get(0))?)
}

fn j(v: &[String]) -> String {
    serde_json::to_string(v).unwrap()
}
fn uj(s: String) -> Vec<String> {
    serde_json::from_str(&s).unwrap_or_default()
}

// ---------------- Yayınlar ----------------

pub fn save_release(conn: &mut Connection, r: &mut Release) -> AppResult<()> {
    r.normalize();
    let now = now_iso();
    if r.id.is_empty() {
        r.id = crate::model::new_id();
    }
    if r.created_at.is_empty() {
        r.created_at = now.clone();
    }
    r.updated_at = now;
    let tx = conn.transaction()?;
    tx.execute(
        "INSERT INTO releases (id, upc, title, artists, label, original_release_date, territories, catalog_code,
            artwork_path, artwork_converted_path, notes, created_at, updated_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)
         ON CONFLICT(id) DO UPDATE SET upc=excluded.upc, title=excluded.title, artists=excluded.artists,
            label=excluded.label, original_release_date=excluded.original_release_date,
            territories=excluded.territories, catalog_code=excluded.catalog_code,
            artwork_path=excluded.artwork_path, artwork_converted_path=excluded.artwork_converted_path,
            notes=excluded.notes, updated_at=excluded.updated_at",
        params![
            r.id, r.upc, r.title, j(&r.artists), r.label, r.original_release_date, j(&r.territories),
            r.catalog_code, r.artwork_path, r.artwork_converted_path, r.notes, r.created_at, r.updated_at
        ],
    )?;
    tx.execute("DELETE FROM tracks WHERE release_id = ?1", params![r.id])?;
    for t in &r.tracks {
        tx.execute(
            "INSERT INTO tracks (id, release_id, position, isrc, title, artists, composers, lyricists, producers,
                instrumental, genre, wav_path) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
            params![
                t.id, r.id, t.position, t.isrc, t.title, j(&t.artists), j(&t.composers), j(&t.lyricists),
                j(&t.producers), t.instrumental, t.genre, t.wav_path
            ],
        )?;
    }
    tx.commit()?;
    Ok(())
}

pub fn get_release(conn: &Connection, id: &str) -> AppResult<Release> {
    let mut r = conn
        .query_row(
            "SELECT id, upc, title, artists, label, original_release_date, territories, catalog_code,
                artwork_path, artwork_converted_path, notes, created_at, updated_at FROM releases WHERE id = ?1",
            params![id],
            |row| {
                Ok(Release {
                    id: row.get(0)?,
                    upc: row.get(1)?,
                    title: row.get(2)?,
                    artists: uj(row.get(3)?),
                    label: row.get(4)?,
                    original_release_date: row.get(5)?,
                    territories: uj(row.get(6)?),
                    catalog_code: row.get(7)?,
                    artwork_path: row.get(8)?,
                    artwork_converted_path: row.get(9)?,
                    notes: row.get(10)?,
                    created_at: row.get(11)?,
                    updated_at: row.get(12)?,
                    tracks: vec![],
                })
            },
        )
        .optional()?
        .ok_or_else(|| AppError::new("not_found", "Yayın bulunamadı."))?;
    let mut st = conn.prepare(
        "SELECT id, position, isrc, title, artists, composers, lyricists, producers, instrumental, genre, wav_path
         FROM tracks WHERE release_id = ?1 ORDER BY position",
    )?;
    r.tracks = st
        .query_map(params![id], |row| {
            Ok(Track {
                id: row.get(0)?,
                position: row.get(1)?,
                isrc: row.get(2)?,
                title: row.get(3)?,
                artists: uj(row.get(4)?),
                composers: uj(row.get(5)?),
                lyricists: uj(row.get(6)?),
                producers: uj(row.get(7)?),
                instrumental: row.get(8)?,
                genre: row.get(9)?,
                wav_path: row.get(10)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(r)
}

pub fn list_release_ids(conn: &Connection) -> AppResult<Vec<String>> {
    let mut st = conn.prepare("SELECT id FROM releases ORDER BY updated_at DESC")?;
    let v = st.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?;
    Ok(v)
}

pub fn delete_release(conn: &Connection, id: &str) -> AppResult<()> {
    let active: i64 = conn.query_row(
        "SELECT COUNT(*) FROM deliveries WHERE release_id=?1 AND status IN ('queued','uploading')",
        params![id],
        |r| r.get(0),
    )?;
    if active > 0 {
        return Err(AppError::new("release_busy", "Bu yayının aktif bir aktarımı var; önce iptal edin."));
    }
    conn.execute("DELETE FROM releases WHERE id=?1", params![id])?;
    Ok(())
}

// ---------------- Ayarlar ----------------

pub fn get_setting(conn: &Connection, k: &str) -> AppResult<Option<String>> {
    Ok(conn.query_row("SELECT value FROM settings WHERE key=?1", params![k], |r| r.get(0)).optional()?)
}
pub fn set_setting(conn: &Connection, k: &str, v: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params![k, v],
    )?;
    Ok(())
}

// ---------------- Kurallar ----------------

pub fn load_rules(conn: &Connection) -> AppResult<Vec<Rule>> {
    let mut st = conn.prepare("SELECT key, value, status, source, confirmed_at, note FROM partner_rules")?;
    let v = st
        .query_map([], |r| {
            let status: String = r.get(2)?;
            Ok(Rule {
                key: r.get(0)?,
                value: r.get(1)?,
                status: RuleStatus::parse(&status).unwrap_or(RuleStatus::Unconfirmed),
                source: r.get(3)?,
                confirmed_at: r.get(4)?,
                note: r.get(5)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(v)
}

pub fn save_rule(conn: &Connection, r: &Rule) -> AppResult<()> {
    conn.execute(
        "INSERT INTO partner_rules(key,value,status,source,confirmed_at,note) VALUES(?1,?2,?3,?4,?5,?6)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value, status=excluded.status, source=excluded.source,
           confirmed_at=excluded.confirmed_at, note=excluded.note",
        params![r.key, r.value, r.status.as_str(), r.source, r.confirmed_at, r.note],
    )?;
    Ok(())
}

// ---------------- Host key ----------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostKey {
    pub host: String,
    pub port: u16,
    pub algorithm: String,
    pub fingerprint: String,
    pub trusted_at: String,
}

pub fn get_host_key(conn: &Connection, host: &str, port: u16) -> AppResult<Option<HostKey>> {
    Ok(conn
        .query_row(
            "SELECT host, port, algorithm, fingerprint, trusted_at FROM host_keys WHERE host=?1 AND port=?2",
            params![host.to_ascii_lowercase(), port],
            |r| {
                Ok(HostKey { host: r.get(0)?, port: r.get(1)?, algorithm: r.get(2)?, fingerprint: r.get(3)?, trusted_at: r.get(4)? })
            },
        )
        .optional()?)
}

pub fn trust_host_key(conn: &Connection, host: &str, port: u16, algorithm: &str, fingerprint: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO host_keys(host,port,algorithm,fingerprint,trusted_at) VALUES(?1,?2,?3,?4,?5)
         ON CONFLICT(host,port) DO UPDATE SET algorithm=excluded.algorithm, fingerprint=excluded.fingerprint, trusted_at=excluded.trusted_at",
        params![host.to_ascii_lowercase(), port, algorithm, fingerprint, now_iso()],
    )?;
    Ok(())
}

pub fn forget_host_key(conn: &Connection, host: &str, port: u16) -> AppResult<()> {
    conn.execute("DELETE FROM host_keys WHERE host=?1 AND port=?2", params![host.to_ascii_lowercase(), port])?;
    Ok(())
}

// ---------------- Teslimatlar ----------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeliveryFile {
    pub seq: i64,
    pub kind: String,
    pub source_name: String,
    pub delivery_name: String,
    pub remote_path: String,
    pub upload: bool,
    pub size: u64,
    pub sha256: String,
    pub bytes_sent: u64,
    pub status: String,
    pub verified: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Delivery {
    pub id: String,
    pub release_id: String,
    pub upc: String,
    pub attempt_no: i64,
    pub package_version: i64,
    pub status: String,
    pub is_redelivery: bool,
    pub rules_fingerprint: String,
    pub remote_dir: String,
    pub target: String,
    pub package_dir: String,
    pub created_at: String,
    pub started_at: Option<String>,
    pub finished_at: Option<String>,
    pub error_code: Option<String>,
    pub error_summary: Option<String>,
    pub retry_count: i64,
    pub partner_note: String,
    pub release_title: String,
    pub files: Vec<DeliveryFile>,
}

pub const ACTIVE_STATUSES: &[&str] = &["queued", "uploading"];
/// Sunucuya en az bir kez başarıyla ulaşmış teslimat durumları (yeniden teslimat kontrolü için).
pub const DELIVERED_STATUSES: &[&str] = &["uploaded_awaiting", "accepted", "rejected"];

#[allow(clippy::too_many_arguments)]
pub fn insert_delivery(
    conn: &mut Connection,
    id: &str,
    release_id: &str,
    upc: &str,
    is_redelivery: bool,
    rules_fp: &str,
    snapshot: &str,
    remote_dir: &str,
    target: &str,
    package_dir: &str,
    files: &[DeliveryFile],
) -> AppResult<()> {
    let tx = conn.transaction()?;
    let attempt: i64 = tx.query_row("SELECT COUNT(*)+1 FROM deliveries WHERE upc=?1", params![upc], |r| r.get(0))?;
    let version: i64 =
        tx.query_row("SELECT COUNT(*)+1 FROM deliveries WHERE release_id=?1", params![release_id], |r| r.get(0))?;
    tx.execute(
        "INSERT INTO deliveries (id, release_id, upc, attempt_no, package_version, status, is_redelivery, rules_fingerprint,
            snapshot, remote_dir, target, package_dir, created_at) VALUES (?1,?2,?3,?4,?5,'ready',?6,?7,?8,?9,?10,?11,?12)",
        params![id, release_id, upc, attempt, version, is_redelivery, rules_fp, snapshot, remote_dir, target, package_dir, now_iso()],
    )?;
    for f in files {
        tx.execute(
            "INSERT INTO delivery_files (delivery_id, seq, kind, source_name, delivery_name, remote_path, upload, size, sha256)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![id, f.seq, f.kind, f.source_name, f.delivery_name, f.remote_path, f.upload, f.size as i64, f.sha256],
        )?;
    }
    tx.commit()?;
    Ok(())
}

fn row_delivery(r: &rusqlite::Row) -> rusqlite::Result<Delivery> {
    Ok(Delivery {
        id: r.get(0)?,
        release_id: r.get(1)?,
        upc: r.get(2)?,
        attempt_no: r.get(3)?,
        package_version: r.get(4)?,
        status: r.get(5)?,
        is_redelivery: r.get(6)?,
        rules_fingerprint: r.get(7)?,
        remote_dir: r.get(8)?,
        target: r.get(9)?,
        package_dir: r.get(10)?,
        created_at: r.get(11)?,
        started_at: r.get(12)?,
        finished_at: r.get(13)?,
        error_code: r.get(14)?,
        error_summary: r.get(15)?,
        retry_count: r.get(16)?,
        partner_note: r.get(17)?,
        release_title: r.get::<_, Option<String>>(18)?.unwrap_or_default(),
        files: vec![],
    })
}

const DELIVERY_COLS: &str = "d.id, d.release_id, d.upc, d.attempt_no, d.package_version, d.status, d.is_redelivery,
    d.rules_fingerprint, d.remote_dir, d.target, d.package_dir, d.created_at, d.started_at, d.finished_at, d.error_code,
    d.error_summary, d.retry_count, d.partner_note, json_extract(d.snapshot, '$.title')";

pub fn get_delivery(conn: &Connection, id: &str) -> AppResult<Delivery> {
    let mut d = conn
        .query_row(&format!("SELECT {DELIVERY_COLS} FROM deliveries d WHERE d.id=?1"), params![id], row_delivery)
        .optional()?
        .ok_or_else(|| AppError::new("not_found", "Teslimat bulunamadı."))?;
    d.files = delivery_files(conn, id)?;
    Ok(d)
}

pub fn delivery_files(conn: &Connection, id: &str) -> AppResult<Vec<DeliveryFile>> {
    let mut st = conn.prepare(
        "SELECT seq, kind, source_name, delivery_name, remote_path, upload, size, sha256, bytes_sent, status, verified
         FROM delivery_files WHERE delivery_id=?1 ORDER BY seq",
    )?;
    let v = st
        .query_map(params![id], |r| {
            Ok(DeliveryFile {
                seq: r.get(0)?,
                kind: r.get(1)?,
                source_name: r.get(2)?,
                delivery_name: r.get(3)?,
                remote_path: r.get(4)?,
                upload: r.get(5)?,
                size: r.get::<_, i64>(6)? as u64,
                sha256: r.get(7)?,
                bytes_sent: r.get::<_, i64>(8)? as u64,
                status: r.get(9)?,
                verified: r.get(10)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(v)
}

pub fn get_snapshot(conn: &Connection, id: &str) -> AppResult<String> {
    Ok(conn.query_row("SELECT snapshot FROM deliveries WHERE id=?1", params![id], |r| r.get(0))?)
}

pub fn list_deliveries(conn: &Connection, where_sql: &str, p: &[&dyn rusqlite::ToSql]) -> AppResult<Vec<Delivery>> {
    let sql = format!("SELECT {DELIVERY_COLS} FROM deliveries d {where_sql} ORDER BY d.created_at DESC");
    let mut st = conn.prepare(&sql)?;
    let mut v: Vec<Delivery> = st.query_map(p, row_delivery)?.collect::<Result<_, _>>()?;
    for d in v.iter_mut() {
        d.files = delivery_files(conn, &d.id)?;
    }
    Ok(v)
}

pub fn set_delivery_status(conn: &Connection, id: &str, status: &str) -> AppResult<()> {
    conn.execute("UPDATE deliveries SET status=?2 WHERE id=?1", params![id, status])?;
    Ok(())
}

pub fn set_delivery_error(conn: &Connection, id: &str, status: &str, code: &str, summary: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE deliveries SET status=?2, error_code=?3, error_summary=?4, finished_at=?5 WHERE id=?1",
        params![id, status, code, crate::redact::redact(summary), now_iso()],
    )?;
    Ok(())
}

pub fn add_event(conn: &Connection, delivery_id: &str, level: &str, msg: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO delivery_events(delivery_id, ts, level, message) VALUES (?1,?2,?3,?4)",
        params![delivery_id, now_iso(), level, crate::redact::redact(msg)],
    )?;
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub ts: String,
    pub level: String,
    pub message: String,
}

pub fn events(conn: &Connection, delivery_id: &str) -> AppResult<Vec<Event>> {
    let mut st = conn.prepare("SELECT ts, level, message FROM delivery_events WHERE delivery_id=?1 ORDER BY id")?;
    let v = st
        .query_map(params![delivery_id], |r| Ok(Event { ts: r.get(0)?, level: r.get(1)?, message: r.get(2)? }))?
        .collect::<Result<_, _>>()?;
    Ok(v)
}

/// Uygulama yeniden açıldığında yarıda kalmış aktarımları "duraklatıldı" yapar.
/// Kendiliğinden yeniden başlatılmaz; kullanıcı devam ettirir.
pub fn recover_interrupted(conn: &Connection) -> AppResult<usize> {
    let ids: Vec<String> = {
        let mut st = conn.prepare("SELECT id FROM deliveries WHERE status IN ('uploading','queued')")?;
        let v = st.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?;
        v
    };
    for id in &ids {
        conn.execute("UPDATE deliveries SET status='paused' WHERE id=?1", params![id])?;
        add_event(conn, id, "warn", "Uygulama kapanırken aktarım tamamlanmamıştı; duraklatıldı. Devam ettirebilirsiniz.")?;
    }
    Ok(ids.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::validate::tests::sample_release;

    #[test]
    fn migration_and_reopen_preserve_data() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("c.sqlite");
        let id;
        {
            let mut c = open(&p).unwrap();
            assert_eq!(schema_version(&c).unwrap(), SCHEMA_VERSION);
            let mut r = sample_release();
            r.id.clear();
            r.upc = "0012345678905".into();
            save_release(&mut c, &mut r).unwrap();
            id = r.id.clone();
            set_setting(&c, "sftp_port", "2222").unwrap();
        }
        let c = open(&p).unwrap(); // yeniden açılma: migration tekrar çalışmaz
        let r = get_release(&c, &id).unwrap();
        assert_eq!(r.upc, "0012345678905");
        assert_eq!(r.title, "Gece Yarısı / Полночь");
        assert_eq!(r.tracks.len(), 1);
        assert_eq!(get_setting(&c, "sftp_port").unwrap().as_deref(), Some("2222"));
    }

    #[test]
    fn newer_schema_rejected() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("c.sqlite");
        {
            let c = Connection::open(&p).unwrap();
            c.execute_batch("PRAGMA user_version = 99").unwrap();
        }
        assert_eq!(open(&p).unwrap_err().code, "schema_newer");
    }

    #[test]
    fn track_order_saved() {
        let d = tempfile::tempdir().unwrap();
        let mut c = open(&d.path().join("c.sqlite")).unwrap();
        let mut r = sample_release();
        let mut t2 = r.tracks[0].clone();
        t2.id = "t2".into();
        t2.title = "İkinci".into();
        r.tracks.insert(0, t2); // sürükle-bırak sonrası yeni sıra
        save_release(&mut c, &mut r).unwrap();
        let back = get_release(&c, &r.id).unwrap();
        assert_eq!(back.tracks[0].title, "İkinci");
        assert_eq!(back.tracks[0].position, 1);
        assert_eq!(back.tracks[1].position, 2);
        assert_eq!(back.tracks[1].composers, vec!["Besteci Bir".to_string()]);
    }
}
