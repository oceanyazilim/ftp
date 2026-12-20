//! Yerel yedekleme / geri yükleme ve kullanıcı isteğiyle tanılama çıktısı.
//!
//! Yedek: katalog + ayarlar + kurallar (+ isteğe bağlı kaynak medya) içeren .zip.
//! Anahtarlar, parolalar ve Credential Manager kayıtları HER ZAMAN hariçtir
//! (zaten SQLite'ta tutulmazlar). Anahtar dosyası yolu da yedekten çıkarılır.

use crate::db;
use crate::error::{AppError, AppResult};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

const EXCLUDED_SETTINGS: &[&str] = &["key_path"];

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub format: u32,
    pub app_version: String,
    pub schema_version: i64,
    pub created_at: String,
    pub include_media: bool,
    pub media: Vec<MediaEntry>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MediaEntry {
    pub zip_path: String,
    pub original_path: String,
}

pub fn create_backup(conn: &Connection, dest_dir: &Path, include_media: bool, app_version: &str) -> AppResult<PathBuf> {
    let ts = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let out = dest_dir.join(format!("OceanDelivery-yedek-{ts}.zip"));
    let tmpdir = tempfile_dir()?;
    let snap = tmpdir.join("catalog.sqlite");
    // tutarlı kopya
    conn.execute("VACUUM INTO ?1", params![snap.to_string_lossy()])?;
    {
        let c = Connection::open(&snap)?;
        for k in EXCLUDED_SETTINGS {
            c.execute("DELETE FROM settings WHERE key=?1", params![k])?;
        }
        c.execute_batch("VACUUM")?;
    }
    let mut media = Vec::new();
    if include_media {
        let mut st = conn.prepare(
            "SELECT r.id, r.artwork_path FROM releases r WHERE r.artwork_path IS NOT NULL
             UNION ALL SELECT t.release_id, t.wav_path FROM tracks t WHERE t.wav_path IS NOT NULL",
        )?;
        let rows: Vec<(String, String)> = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
        for (i, (rid, p)) in rows.into_iter().enumerate() {
            if Path::new(&p).is_file() {
                let name = crate::naming::sanitize_segment(&crate::redact::file_name_only(&p));
                media.push(MediaEntry { zip_path: format!("media/{rid}/{i:04}_{name}"), original_path: p });
            }
        }
    }
    let info = BackupInfo {
        format: 1,
        app_version: app_version.into(),
        schema_version: db::schema_version(conn)?,
        created_at: crate::model::now_iso(),
        include_media,
        media: media.clone(),
    };
    let tmp_out = out.with_extension("zip.partial");
    {
        let f = std::fs::File::create(&tmp_out)?;
        let mut z = zip::ZipWriter::new(f);
        let opt = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated)
            .large_file(true);
        z.start_file("backup.json", opt)?;
        z.write_all(serde_json::to_string_pretty(&info)?.as_bytes())?;
        z.start_file("catalog.sqlite", opt)?;
        std::io::copy(&mut std::fs::File::open(&snap)?, &mut z)?;
        let stored = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored).large_file(true);
        for m in &media {
            z.start_file(&m.zip_path, stored)?;
            std::io::copy(&mut std::fs::File::open(&m.original_path)?, &mut z)?;
        }
        z.finish()?;
    }
    std::fs::rename(&tmp_out, &out)?;
    let _ = std::fs::remove_dir_all(&tmpdir);
    Ok(out)
}

fn tempfile_dir() -> AppResult<PathBuf> {
    let d = std::env::temp_dir().join(format!("ocean-delivery-{}", crate::model::new_id()));
    std::fs::create_dir_all(&d)?;
    Ok(d)
}

pub struct RestoreResult {
    pub pre_restore_copy: PathBuf,
    pub media_restored: usize,
}

/// Yedeği geri yükler. `db_path` kapalı olmalı (çağıran bağlantıyı bırakır).
/// Önce mevcut veritabanının kopyası `backups/` altına alınır.
pub fn restore_backup(zip_path: &Path, db_path: &Path, data_dir: &Path) -> AppResult<RestoreResult> {
    let f = std::fs::File::open(zip_path)?;
    let mut z = zip::ZipArchive::new(f)?;
    let info: BackupInfo = {
        let mut s = String::new();
        z.by_name("backup.json")
            .map_err(|_| AppError::new("backup_invalid", "Bu dosya bir Ocean Delivery yedeği değil."))?
            .read_to_string(&mut s)?;
        serde_json::from_str(&s)?
    };
    if info.schema_version > db::SCHEMA_VERSION {
        return Err(AppError::new("schema_newer", "Yedek daha yeni bir uygulama sürümüyle alınmış."));
    }
    let tmpdir = tempfile_dir()?;
    let new_db = tmpdir.join("catalog.sqlite");
    {
        let mut entry = z.by_name("catalog.sqlite").map_err(|_| AppError::new("backup_invalid", "Yedekte katalog yok."))?;
        let mut out = std::fs::File::create(&new_db)?;
        std::io::copy(&mut entry, &mut out)?;
    }
    // açılabiliyor ve migration uygulanabiliyor mu
    let c = db::open(&new_db)?;
    let mut restored = 0;
    if info.include_media {
        let media_dir = data_dir.join("restored-media");
        for m in &info.media {
            let Ok(mut entry) = z.by_name(&m.zip_path) else { continue };
            let Some(rel) = entry.enclosed_name() else { continue }; // zip path traversal koruması
            if Path::new(&m.original_path).is_file() {
                continue; // özgün dosya hâlâ yerinde
            }
            let dst = media_dir.join(rel.strip_prefix("media").unwrap_or(&rel));
            if !dst.starts_with(&media_dir) {
                continue;
            }
            std::fs::create_dir_all(dst.parent().unwrap())?;
            let mut out = std::fs::File::create(&dst)?;
            std::io::copy(&mut entry, &mut out)?;
            let np = dst.to_string_lossy().to_string();
            c.execute("UPDATE tracks SET wav_path=?2 WHERE wav_path=?1", params![m.original_path, np])?;
            c.execute("UPDATE releases SET artwork_path=?2 WHERE artwork_path=?1", params![m.original_path, np])?;
            restored += 1;
        }
    }
    c.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")?;
    drop(c);

    let backups = data_dir.join("backups");
    std::fs::create_dir_all(&backups)?;
    let pre = backups.join(format!("geri-yukleme-oncesi-{}.sqlite", chrono::Local::now().format("%Y%m%d-%H%M%S")));
    if db_path.exists() {
        std::fs::copy(db_path, &pre)?;
    }
    for ext in ["sqlite-wal", "sqlite-shm"] {
        let _ = std::fs::remove_file(db_path.with_extension(ext));
    }
    std::fs::copy(&new_db, db_path)?;
    let _ = std::fs::remove_dir_all(&tmpdir);
    Ok(RestoreResult { pre_restore_copy: pre, media_restored: restored })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::validate::tests::sample_release;

    #[test]
    fn backup_roundtrip_excludes_key_path_and_preserves_existing_db() {
        let d = tempfile::tempdir().unwrap();
        let data = d.path().join("data");
        std::fs::create_dir_all(&data).unwrap();
        let dbp = data.join("catalog.sqlite");
        let mut c = db::open(&dbp).unwrap();
        let wav = d.path().join("w.wav");
        crate::media::testutil::write_test_wav(&wav, 44100, 16, 2, 0.1);
        let mut r = sample_release();
        r.tracks[0].wav_path = Some(wav.to_string_lossy().into());
        db::save_release(&mut c, &mut r).unwrap();
        db::set_setting(&c, "key_path", "C:/gizli/lost_label.dat").unwrap();
        db::set_setting(&c, "sftp_port", "2222").unwrap();
        let out = create_backup(&c, d.path(), true, "test").unwrap();
        // yedekte anahtar yolu yok
        let bytes = std::fs::read(&out).unwrap();
        assert!(!bytes.windows(15).any(|w| w == b"lost_label.dat\0" || w == b"C:/gizli/lost_l"));

        // veriyi değiştir, sonra geri yükle
        r.title = "Sonradan".into();
        db::save_release(&mut c, &mut r).unwrap();
        drop(c);
        std::fs::remove_file(&wav).unwrap(); // medya kayboldu
        let res = restore_backup(&out, &dbp, &data).unwrap();
        assert!(res.pre_restore_copy.exists(), "geri yükleme öncesi kopya");
        assert_eq!(res.media_restored, 1);
        let c = db::open(&dbp).unwrap();
        let back = db::get_release(&c, &r.id).unwrap();
        assert_eq!(back.title, "Gece Yarısı / Полночь");
        assert!(Path::new(back.tracks[0].wav_path.as_ref().unwrap()).is_file());
        assert_eq!(db::get_setting(&c, "key_path").unwrap(), None);
        assert_eq!(db::get_setting(&c, "sftp_port").unwrap().as_deref(), Some("2222"));
        // eski veri kopyada duruyor
        let old = Connection::open(&res.pre_restore_copy).unwrap();
        let t: String = old.query_row("SELECT title FROM releases", [], |r| r.get(0)).unwrap();
        assert_eq!(t, "Sonradan");
    }
}
