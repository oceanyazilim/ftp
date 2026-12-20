//! Teslimat paketi: değişmez anlık görüntü + güvenli adlı kopyalar.
//!
//! Paket klasörü: <uygulama verisi>/packages/<teslimat_id>/
//!   track_001.wav, image.jpg, <upc>.xlsx  (teslim edilecek dosyalar)
//!   manifest.json                          (YEREL kayıt; sunucuya gönderilmez)
//! Kaynak dosyalar değiştirilmez. Anahtarlar, loglar, SQLite ve ayarlar pakete giremez.

use crate::db::{self, DeliveryFile};
use crate::error::{AppError, AppResult};
use crate::excel::{self, ExcelRow, LinkResolver};
use crate::media;
use crate::model::Release;
use crate::naming::{self, AssetNaming, NameContext};
use crate::rules::{self, RuleSet};
use crate::validate::{self, MediaFacts};
use rusqlite::Connection;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    pub host: String,
    pub port: Option<u16>,
    pub user: String,
    pub root: String,
}

/// Teslimat planı: önizleme ve paket hazırlama aynı hesaplamayı kullanır.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub folder: String,
    pub remote_dir: String,
    pub excel_name: String,
    pub excel_remote_dir: Option<String>,
    pub excel_via_sftp: bool,
    pub marker_name: Option<String>,
    pub files: Vec<PlannedFile>,
    pub rows: Vec<ExcelRow>,
    pub excel_final: bool,
    pub gates: Vec<rules::RuleGate>,
    /// Kurallar teyit edilmediği için varsayılan güvenli adlar kullanıldı mı.
    pub names_are_defaults: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlannedFile {
    pub kind: String,
    pub track_id: Option<String>,
    pub source_path: Option<String>,
    pub delivery_name: String,
    pub remote_path: String,
    pub upload: bool,
    pub size: u64,
}

pub fn probe_facts(r: &Release) -> MediaFacts {
    let mut f = MediaFacts::default();
    for t in &r.tracks {
        if let Some(p) = &t.wav_path {
            f.wav.insert(t.id.clone(), media::probe_wav(Path::new(p)));
        }
    }
    if let Some(p) = &r.artwork_path {
        f.artwork = Some(media::probe_artwork(Path::new(p)));
    }
    if let Some(p) = &r.artwork_converted_path {
        f.converted = Some(media::probe_artwork(Path::new(p)));
    }
    f
}

pub fn plan(r: &Release, rs: &RuleSet, target: &Target) -> AppResult<Plan> {
    let ctx = NameContext { upc: &r.upc, catalog_code: &r.catalog_code };
    let mut names_are_defaults = false;
    let upc_ok = !r.upc.is_empty() && r.upc.chars().all(|c| c.is_ascii_digit());
    let fallback_upc = if upc_ok { r.upc.clone() } else { "UPC_EKSIK".into() };

    let folder = match rs.value("release_folder") {
        Some(t) => naming::render_segment(t, &ctx)?,
        None => {
            names_are_defaults = true;
            fallback_upc.clone()
        }
    };
    let naming_rule = match rs.value("asset_naming") {
        Some(t) => AssetNaming::parse(t)?,
        None => {
            names_are_defaults = true;
            AssetNaming::default_safe()
        }
    };
    let excel_name = match rs.value("excel_filename") {
        Some(t) => {
            let n = naming::render_segment(t, &ctx)?;
            if !n.to_ascii_lowercase().ends_with(".xlsx") {
                return Err(AppError::new("excel_filename", "Excel dosya adı .xlsx ile bitmeli."));
            }
            n
        }
        None => {
            names_are_defaults = true;
            format!("{fallback_upc}.xlsx")
        }
    };
    let root = naming::validate_remote_root(&target.root)?;
    let remote_dir = naming::join_remote(&root, &[&folder])?;
    let excel_via_sftp = rs.excel_via_sftp();
    let excel_remote_dir = if excel_via_sftp {
        match rs.value("excel_remote_path") {
            Some("{release_folder}") => Some(remote_dir.clone()),
            Some("/") | Some("{root}") => Some(root.clone()),
            Some(p) => {
                let segs: Vec<&str> = p.split('/').filter(|s| !s.is_empty()).collect();
                Some(naming::join_remote(&root, &segs)?)
            }
            None => None,
        }
    } else {
        None
    };
    let marker_name = if rs.uses_marker() {
        rs.value("completion_marker")
            .and_then(|v| v.split_whitespace().next())
            .map(|s| s.to_string())
            .filter(|s| naming::is_safe_segment(s))
    } else {
        None
    };

    let mut files = Vec::new();
    for t in &r.tracks {
        let name = naming_rule.track_name(t.position)?;
        let size = t.wav_path.as_ref().and_then(|p| std::fs::metadata(p).ok()).map(|m| m.len()).unwrap_or(0);
        files.push(PlannedFile {
            kind: "audio".into(),
            track_id: Some(t.id.clone()),
            source_path: t.wav_path.clone(),
            remote_path: naming::join_remote(&remote_dir, &[&name])?,
            delivery_name: name,
            upload: true,
            size,
        });
    }
    let art_src = artwork_source(r);
    files.push(PlannedFile {
        kind: "artwork".into(),
        track_id: None,
        size: art_src.as_ref().and_then(|p| std::fs::metadata(p).ok()).map(|m| m.len()).unwrap_or(0),
        source_path: art_src.map(|p| p.to_string_lossy().into_owned()),
        remote_path: naming::join_remote(&remote_dir, &[&naming_rule.artwork_name])?,
        delivery_name: naming_rule.artwork_name.clone(),
        upload: true,
    });
    files.push(PlannedFile {
        kind: "excel".into(),
        track_id: None,
        source_path: None,
        remote_path: match &excel_remote_dir {
            Some(d) => naming::join_remote(d, &[&excel_name])?,
            None => String::new(),
        },
        delivery_name: excel_name.clone(),
        upload: excel_via_sftp && excel_remote_dir.is_some(),
        size: 0,
    });
    if let Some(m) = &marker_name {
        files.push(PlannedFile {
            kind: "marker".into(),
            track_id: None,
            source_path: None,
            remote_path: naming::join_remote(&remote_dir, &[m])?,
            delivery_name: m.clone(),
            upload: true,
            size: 0,
        });
    }
    naming::ensure_unique(&files.iter().filter(|f| f.upload).map(|f| f.remote_path.clone()).collect::<Vec<_>>())?;

    let track_names: Vec<(String, String)> = files
        .iter()
        .filter_map(|f| f.track_id.clone().map(|id| (id, f.delivery_name.clone())))
        .collect();
    let lookup = move |id: &str| track_names.iter().find(|(t, _)| t == id).map(|(_, n)| n.clone());
    let link_template = rs.value("media_reference_format");
    let resolver = LinkResolver {
        template: if names_are_defaults { None } else { link_template },
        host: &target.host,
        root: &root,
        folder: &folder,
        track_file: &lookup,
        artwork_file: &naming_rule.artwork_name,
    };
    let rows = excel::build_rows(r, &resolver);
    let excel_final = excel::rows_complete(&rows);
    Ok(Plan {
        folder,
        remote_dir,
        excel_name,
        excel_remote_dir,
        excel_via_sftp,
        marker_name,
        files,
        rows,
        excel_final,
        gates: rules::delivery_gates(rs),
        names_are_defaults,
    })
}

/// Teslim edilecek kapak: kaynak uygunsa kaynak, değilse dönüştürülmüş kopya.
pub fn artwork_source(r: &Release) -> Option<PathBuf> {
    let src = r.artwork_path.as_ref().map(PathBuf::from)?;
    match media::probe_artwork(&src) {
        Ok(i) if i.deliverable_as_is => Some(src),
        _ => r.artwork_converted_path.as_ref().map(PathBuf::from),
    }
}

/// Akış halinde kopyalar ve SHA-256 hesaplar. Büyük WAV'lar belleğe alınmaz.
pub fn copy_with_hash(src: &Path, dst: &Path) -> AppResult<(u64, String)> {
    let mut input = std::fs::File::open(src)?;
    let tmp = dst.with_extension("partial");
    let mut out = std::io::BufWriter::with_capacity(1 << 20, std::fs::File::create(&tmp)?);
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    let mut total = 0u64;
    loop {
        let n = input.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
        out.write_all(&buf[..n])?;
        total += n as u64;
    }
    out.flush()?;
    out.into_inner().map_err(|e| AppError::from(e.into_error()))?.sync_all()?;
    std::fs::rename(&tmp, dst)?;
    Ok((total, hex::encode(h.finalize())))
}

pub fn hash_file(p: &Path) -> AppResult<(u64, String)> {
    let mut f = std::fs::File::open(p)?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    let mut total = 0u64;
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
        total += n as u64;
    }
    Ok((total, hex::encode(h.finalize())))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PriorDelivery {
    pub id: String,
    pub status: String,
    pub created_at: String,
    pub attempt_no: i64,
}

pub fn prior_deliveries(conn: &Connection, upc: &str) -> AppResult<Vec<PriorDelivery>> {
    let mut st = conn.prepare(
        "SELECT id, status, created_at, attempt_no FROM deliveries WHERE upc=?1 AND status IN
         ('uploaded_awaiting','accepted','rejected','uploading','queued','paused','failed') ORDER BY created_at DESC",
    )?;
    let v = st
        .query_map([upc], |r| Ok(PriorDelivery { id: r.get(0)?, status: r.get(1)?, created_at: r.get(2)?, attempt_no: r.get(3)? }))?
        .collect::<Result<_, _>>()?;
    Ok(v)
}

/// Daha önce sunucuya ulaşmış (veya kısmen ulaşmış) teslimat var mı.
pub fn has_reached_server(prior: &[PriorDelivery]) -> bool {
    prior.iter().any(|p| db::DELIVERED_STATUSES.contains(&p.status.as_str()) || p.status == "uploading" || p.status == "paused")
}

pub struct PrepareInput<'a> {
    pub release_id: &'a str,
    pub target: Target,
    pub redelivery: bool,
    pub packages_dir: &'a Path,
}

/// Paketi hazırlar ve "Hazır" durumunda teslimat kaydı oluşturur. Yükleme başlatmaz.
pub fn prepare(conn: &mut Connection, rs: &RuleSet, input: PrepareInput) -> AppResult<db::Delivery> {
    let r = db::get_release(conn, input.release_id)?;
    let facts = probe_facts(&r);
    let issues = validate::validate(&r, &facts);
    let errs = validate::error_count(&issues);
    if errs > 0 {
        return Err(AppError::new("validation", format!("Doğrulamada {errs} hata var; önce düzeltin.")));
    }
    let blocking: Vec<String> = rules::delivery_gates(rs).into_iter().filter(|g| g.blocking).map(|g| g.message).collect();
    if !blocking.is_empty() {
        return Err(AppError::new("rules_unconfirmed", blocking.join(" ")));
    }
    let prior = prior_deliveries(conn, &r.upc)?;
    if prior.iter().any(|p| p.status == "uploading" || p.status == "queued") {
        return Err(AppError::new("delivery_active", "Bu UPC için aktif bir aktarım var."));
    }
    if has_reached_server(&prior) {
        if !input.redelivery {
            return Err(AppError::new(
                "redelivery_required",
                "Bu UPC daha önce gönderildi veya gönderimi yarım kaldı. Yeniden teslimatı açıkça seçmeniz gerekir.",
            ));
        }
        if !rules::redelivery_allowed(rs) {
            return Err(AppError::new(
                "redelivery_policy",
                "Yeniden teslimat politikası partnerden teyit edilmediği için aynı UPC yeniden gönderilemez.",
            ));
        }
    }
    let p = plan(&r, rs, &input.target)?;
    if !p.excel_final {
        return Err(AppError::new("excel_incomplete", "Medya referans biçimi teyit edilmediği için nihai Excel üretilemez."));
    }

    let id = crate::model::new_id();
    let dir = input.packages_dir.join(&id);
    std::fs::create_dir_all(&dir)?;
    let result = (|| -> AppResult<Vec<DeliveryFile>> {
        let mut out = Vec::new();
        for (i, f) in p.files.iter().enumerate() {
            let dst = dir.join(&f.delivery_name);
            if !naming::is_safe_segment(&f.delivery_name) || dst.parent() != Some(dir.as_path()) {
                return Err(AppError::new("unsafe_path", "Güvensiz paket dosya adı."));
            }
            let (size, sha) = match f.kind.as_str() {
                "audio" => copy_with_hash(Path::new(f.source_path.as_deref().unwrap()), &dst)?,
                "artwork" => {
                    let src = PathBuf::from(f.source_path.as_deref().ok_or_else(|| AppError::new("artwork_required", "Kapak yok."))?);
                    media::copy_jpeg_strip_metadata(&src, &dst)?;
                    let info = media::probe_artwork(&dst)?;
                    if !info.deliverable_as_is {
                        return Err(AppError::new("artwork_spec", "Teslimat kapağı 1400×1400 JPG değil."));
                    }
                    hash_file(&dst)?
                }
                "excel" => {
                    excel::write_xlsx(&p.rows, &dst)?;
                    hash_file(&dst)?
                }
                "marker" => {
                    std::fs::File::create(&dst)?.sync_all()?;
                    hash_file(&dst)?
                }
                _ => unreachable!(),
            };
            out.push(DeliveryFile {
                seq: i as i64 + 1,
                kind: f.kind.clone(),
                source_name: f.source_path.as_deref().map(crate::redact::file_name_only).unwrap_or_else(|| "(üretildi)".into()),
                delivery_name: f.delivery_name.clone(),
                remote_path: f.remote_path.clone(),
                upload: f.upload,
                size,
                sha256: sha,
                bytes_sent: 0,
                status: "pending".into(),
                verified: None,
            });
        }
        Ok(out)
    })();
    let files = match result {
        Ok(f) => f,
        Err(e) => {
            let _ = std::fs::remove_dir_all(&dir);
            return Err(e);
        }
    };
    let snapshot = serde_json::json!({
        "schema": 1,
        "deliveryId": id,
        "createdAt": crate::model::now_iso(),
        "title": r.title,
        "release": r,
        "rules": rs.0,
        "rulesFingerprint": rs.fingerprint(),
        "target": input.target,
        "plan": p,
        "files": files,
        "isRedelivery": input.redelivery,
    });
    let manifest = serde_json::to_string_pretty(&snapshot)?;
    std::fs::write(dir.join("manifest.json"), &manifest)?;
    // Paket dosyalarını salt okunur yap (anlık görüntü sonradan değişmesin).
    for f in &files {
        let fp = dir.join(&f.delivery_name);
        if let Ok(m) = std::fs::metadata(&fp) {
            let mut perm = m.permissions();
            perm.set_readonly(true);
            let _ = std::fs::set_permissions(&fp, perm);
        }
    }
    let target_str = format!(
        "sftp://{}@{}:{}{}",
        input.target.user,
        input.target.host,
        input.target.port.map(|p| p.to_string()).unwrap_or_else(|| "?".into()),
        p.remote_dir
    );
    db::insert_delivery(
        conn,
        &id,
        &r.id,
        &r.upc,
        input.redelivery,
        &rs.fingerprint(),
        &manifest,
        &p.remote_dir,
        &target_str,
        &dir.to_string_lossy(),
        &files,
    )?;
    db::add_event(conn, &id, "info", &format!("Paket hazırlandı: {} dosya, kurallar {}", files.len(), rs.fingerprint()))?;
    db::get_delivery(conn, &id)
}

/// Önceki teslimatla karşılaştırma (yerel manifest üzerinden).
#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Diff {
    pub previous_id: Option<String>,
    pub metadata_changes: Vec<String>,
    pub file_changes: Vec<String>,
}

pub fn diff_with_previous(conn: &Connection, r: &Release) -> AppResult<Diff> {
    let prev: Option<(String, String)> = conn
        .query_row(
            "SELECT id, snapshot FROM deliveries WHERE upc=?1 AND status IN ('uploaded_awaiting','accepted','rejected')
             ORDER BY created_at DESC LIMIT 1",
            [&r.upc],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .ok();
    let Some((pid, snap)) = prev else { return Ok(Diff::default()) };
    let v: serde_json::Value = serde_json::from_str(&snap)?;
    let old: Release = serde_json::from_value(v["release"].clone())?;
    let mut d = Diff { previous_id: Some(pid), ..Default::default() };
    let cmp = |name: &str, a: String, b: String, out: &mut Vec<String>| {
        if a != b {
            out.push(format!("{name}: '{a}' → '{b}'"));
        }
    };
    cmp("Yayın adı", old.title.clone(), r.title.clone(), &mut d.metadata_changes);
    cmp("Yayın sanatçıları", old.artists.join(";"), r.artists.join(";"), &mut d.metadata_changes);
    cmp("Label", old.label.clone(), r.label.clone(), &mut d.metadata_changes);
    cmp("Tarih", old.original_release_date.clone(), r.original_release_date.clone(), &mut d.metadata_changes);
    cmp("Bölgeler", old.territories.join(";"), r.territories.join(";"), &mut d.metadata_changes);
    cmp("Katalog kodu", old.catalog_code.clone(), r.catalog_code.clone(), &mut d.metadata_changes);
    if old.tracks.len() != r.tracks.len() {
        d.metadata_changes.push(format!("Parça sayısı: {} → {}", old.tracks.len(), r.tracks.len()));
    }
    for t in &r.tracks {
        match old.tracks.iter().find(|o| o.id == t.id) {
            None => d.metadata_changes.push(format!("Yeni parça: {}", t.title)),
            Some(o) => {
                let p = format!("Parça {}", t.position);
                cmp(&format!("{p} sıra"), o.position.to_string(), t.position.to_string(), &mut d.metadata_changes);
                cmp(&format!("{p} ISRC"), o.isrc.clone(), t.isrc.clone(), &mut d.metadata_changes);
                cmp(&format!("{p} ad"), o.title.clone(), t.title.clone(), &mut d.metadata_changes);
                cmp(&format!("{p} sanatçılar"), o.artists.join(";"), t.artists.join(";"), &mut d.metadata_changes);
                cmp(&format!("{p} besteciler"), o.composers.join(";"), t.composers.join(";"), &mut d.metadata_changes);
                cmp(&format!("{p} söz yazarları"), o.lyricists.join(";"), t.lyricists.join(";"), &mut d.metadata_changes);
                cmp(&format!("{p} tür"), o.genre.clone(), t.genre.clone(), &mut d.metadata_changes);
                if o.wav_path != t.wav_path {
                    d.file_changes.push(format!("{p}: WAV dosyası değişti"));
                }
            }
        }
    }
    for o in &old.tracks {
        if !r.tracks.iter().any(|t| t.id == o.id) {
            d.metadata_changes.push(format!("Kaldırılan parça: {}", o.title));
        }
    }
    if old.artwork_path != r.artwork_path || old.artwork_converted_path != r.artwork_converted_path {
        d.file_changes.push("Kapak değişti".into());
    }
    Ok(d)
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::media::testutil::*;
    use crate::rules::{Rule, RuleStatus};

    pub fn test_rules(redelivery: Option<&str>) -> RuleSet {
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
            c("staging_policy", "none"),
            c("acknowledgement_method", "manual"),
        ];
        if let Some(p) = redelivery {
            v.push(c("redelivery_policy", p));
        }
        RuleSet::from_vec(v)
    }

    pub fn target() -> Target {
        Target { host: "127.0.0.1".into(), port: Some(2222), user: "tester".into(), root: "/upload".into() }
    }

    /// Geçici klasörde yapay medya ile kaydedilmiş bir yayın oluşturur.
    pub fn seeded(dir: &Path, conn: &mut Connection, n_tracks: usize) -> Release {
        let mut r = crate::validate::tests::sample_release();
        r.id = String::new();
        r.upc = "0012345678905".into();
        let art = dir.join("Kapak Görseli.png");
        write_test_image(&art, 1400, 1400, false);
        let conv = dir.join("converted.jpg");
        media::convert_artwork(&art, &conv, None).unwrap();
        r.artwork_path = Some(art.to_string_lossy().into());
        r.artwork_converted_path = Some(conv.to_string_lossy().into());
        let base = r.tracks[0].clone();
        r.tracks.clear();
        for i in 0..n_tracks {
            let p = dir.join(format!("Şarkı {i}.wav"));
            write_test_wav(&p, 44100, 16, 2, 0.3);
            let mut t = base.clone();
            t.id = String::new();
            t.isrc = format!("TRA1B24{:05}", i + 1);
            t.title = format!("Parça {i}");
            t.wav_path = Some(p.to_string_lossy().into());
            r.tracks.push(t);
        }
        db::save_release(conn, &mut r).unwrap();
        r
    }

    #[test]
    fn prepare_creates_immutable_snapshot_and_preserves_sources() {
        let d = tempfile::tempdir().unwrap();
        let mut conn = db::open(&d.path().join("c.sqlite")).unwrap();
        let r = seeded(d.path(), &mut conn, 2);
        let src0 = std::fs::read(r.tracks[0].wav_path.as_ref().unwrap()).unwrap();
        let pk = d.path().join("packages");
        let del = prepare(&mut conn, &test_rules(None), PrepareInput { release_id: &r.id, target: target(), redelivery: false, packages_dir: &pk }).unwrap();
        assert_eq!(del.status, "ready");
        let names: Vec<_> = del.files.iter().map(|f| f.delivery_name.as_str()).collect();
        assert_eq!(names, vec!["track_001.wav", "track_002.wav", "image.jpg", "0012345678905.xlsx"]);
        assert_eq!(del.files[3].remote_path, "/upload/0012345678905/0012345678905.xlsx");
        // kaynak dosya adları/içerikleri değişmedi
        assert!(Path::new(r.tracks[0].wav_path.as_ref().unwrap()).ends_with("Şarkı 0.wav"));
        assert_eq!(std::fs::read(r.tracks[0].wav_path.as_ref().unwrap()).unwrap(), src0);
        // hash kaydı doğru
        let pdir = Path::new(&del.package_dir);
        let (sz, sha) = hash_file(&pdir.join("track_001.wav")).unwrap();
        assert_eq!((sz, sha.as_str()), (del.files[0].size, del.files[0].sha256.as_str()));
        // manifest yerel, upload listesinde yok
        assert!(pdir.join("manifest.json").exists());
        assert!(del.files.iter().all(|f| f.delivery_name != "manifest.json"));

        // yayını değiştir: anlık görüntü değişmemeli
        let snap_before = db::get_snapshot(&conn, &del.id).unwrap();
        let mut r2 = db::get_release(&conn, &r.id).unwrap();
        r2.title = "Değiştirildi".into();
        db::save_release(&mut conn, &mut r2).unwrap();
        assert_eq!(db::get_snapshot(&conn, &del.id).unwrap(), snap_before);
        assert!(snap_before.contains("Gece Yarısı"));
        let (_, sha_after) = hash_file(&pdir.join("track_001.wav")).unwrap();
        assert_eq!(sha_after, del.files[0].sha256);
    }

    #[test]
    fn package_contains_no_secrets_or_private_files() {
        let d = tempfile::tempdir().unwrap();
        let mut conn = db::open(&d.path().join("c.sqlite")).unwrap();
        let r = seeded(d.path(), &mut conn, 1);
        crate::redact::register_secret("PKG-SECRET-PASSWORD-1");
        let pk = d.path().join("packages");
        let del = prepare(&mut conn, &test_rules(None), PrepareInput { release_id: &r.id, target: target(), redelivery: false, packages_dir: &pk }).unwrap();
        for e in std::fs::read_dir(&del.package_dir).unwrap() {
            let p = e.unwrap().path();
            let name = p.file_name().unwrap().to_string_lossy().to_lowercase();
            assert!(!name.ends_with(".dat") && !name.ends_with(".sqlite") && !name.contains("env") && !name.ends_with(".log"));
            let data = std::fs::read(&p).unwrap();
            for needle in [&b"PRIVATE KEY"[..], b"PKG-SECRET-PASSWORD-1", b"OCEAN_SFTP"] {
                assert!(!data.windows(needle.len()).any(|w| w == needle), "{name}");
            }
        }
    }

    #[test]
    fn redelivery_blocked_without_policy() {
        let d = tempfile::tempdir().unwrap();
        let mut conn = db::open(&d.path().join("c.sqlite")).unwrap();
        let r = seeded(d.path(), &mut conn, 1);
        let pk = d.path().join("packages");
        let del = prepare(&mut conn, &test_rules(None), PrepareInput { release_id: &r.id, target: target(), redelivery: false, packages_dir: &pk }).unwrap();
        db::set_delivery_status(&conn, &del.id, "uploaded_awaiting").unwrap();
        let e = prepare(&mut conn, &test_rules(None), PrepareInput { release_id: &r.id, target: target(), redelivery: false, packages_dir: &pk }).unwrap_err();
        assert_eq!(e.code, "redelivery_required");
        let e = prepare(&mut conn, &test_rules(None), PrepareInput { release_id: &r.id, target: target(), redelivery: true, packages_dir: &pk }).unwrap_err();
        assert_eq!(e.code, "redelivery_policy");
        let del2 = prepare(&mut conn, &test_rules(Some("overwrite")), PrepareInput { release_id: &r.id, target: target(), redelivery: true, packages_dir: &pk }).unwrap();
        assert_ne!(del2.id, del.id);
        assert_eq!(del2.attempt_no, 2);
        assert!(del2.is_redelivery);
    }

    #[test]
    fn unconfirmed_rules_block_prepare_but_allow_preview() {
        let d = tempfile::tempdir().unwrap();
        let mut conn = db::open(&d.path().join("c.sqlite")).unwrap();
        let r = seeded(d.path(), &mut conn, 1);
        let rs = RuleSet::from_vec(vec![]);
        let pl = plan(&db::get_release(&conn, &r.id).unwrap(), &rs, &target()).unwrap();
        assert!(!pl.excel_final && pl.names_are_defaults);
        assert!(pl.rows[0].track_link.is_none());
        let pk = d.path().join("packages");
        let e = prepare(&mut conn, &rs, PrepareInput { release_id: &r.id, target: target(), redelivery: false, packages_dir: &pk }).unwrap_err();
        assert_eq!(e.code, "rules_unconfirmed");
        assert!(!pk.exists() || std::fs::read_dir(&pk).unwrap().next().is_none());
    }

    #[test]
    fn diff_detects_changes() {
        let d = tempfile::tempdir().unwrap();
        let mut conn = db::open(&d.path().join("c.sqlite")).unwrap();
        let r = seeded(d.path(), &mut conn, 1);
        let pk = d.path().join("packages");
        let del = prepare(&mut conn, &test_rules(None), PrepareInput { release_id: &r.id, target: target(), redelivery: false, packages_dir: &pk }).unwrap();
        db::set_delivery_status(&conn, &del.id, "uploaded_awaiting").unwrap();
        let mut r2 = db::get_release(&conn, &r.id).unwrap();
        r2.tracks[0].title = "Yeni Ad".into();
        let diff = diff_with_previous(&conn, &r2).unwrap();
        assert_eq!(diff.previous_id.as_deref(), Some(del.id.as_str()));
        assert!(diff.metadata_changes.iter().any(|c| c.contains("Yeni Ad")));
    }
}
