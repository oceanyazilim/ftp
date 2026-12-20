//! Metadata ve medya doğrulama. Her sorun ilgili alanı (`field`) ve varsa parçayı
//! (`track_id`) gösterir; arayüz bu bilgiyle kullanıcıyı doğrudan alana götürür.

use crate::error::AppError;
use crate::media::{ArtworkInfo, WavInfo};
use crate::model::{is_valid_isrc, upc_check_digit_ok, Release};
use crate::reference::{is_country, is_genre, WORLDWIDE};
use serde::Serialize;
use std::collections::HashMap;

pub const CATALOG_MAX: usize = 10;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    /// "error" | "warning"
    pub severity: String,
    pub code: String,
    /// ör. "upc", "tracks.isrc", "artwork"
    pub field: String,
    pub track_id: Option<String>,
    pub track_position: Option<u32>,
    pub message: String,
}

#[derive(Default)]
pub struct MediaFacts {
    pub wav: HashMap<String, Result<WavInfo, AppError>>,
    pub artwork: Option<Result<ArtworkInfo, AppError>>,
    pub converted: Option<Result<ArtworkInfo, AppError>>,
}

struct Acc(Vec<Issue>);
impl Acc {
    fn err(&mut self, code: &str, field: &str, t: Option<(&str, u32)>, msg: impl Into<String>) {
        self.push("error", code, field, t, msg)
    }
    fn warn(&mut self, code: &str, field: &str, t: Option<(&str, u32)>, msg: impl Into<String>) {
        self.push("warning", code, field, t, msg)
    }
    fn push(&mut self, sev: &str, code: &str, field: &str, t: Option<(&str, u32)>, msg: impl Into<String>) {
        let msg = msg.into();
        let message = match t {
            Some((_, p)) => format!("Parça {p}: {msg}"),
            None => msg,
        };
        self.0.push(Issue {
            severity: sev.into(),
            code: code.into(),
            field: field.into(),
            track_id: t.map(|x| x.0.to_string()),
            track_position: t.map(|x| x.1),
            message,
        });
    }
}

fn has_semicolon(v: &[String]) -> bool {
    v.iter().any(|s| s.contains(';'))
}

pub fn validate(r: &Release, facts: &MediaFacts) -> Vec<Issue> {
    let mut a = Acc(Vec::new());

    // --- Yayın ---
    if r.upc.is_empty() {
        a.err("upc_required", "upc", None, "UPC zorunlu.");
    } else if !r.upc.chars().all(|c| c.is_ascii_digit()) || !(r.upc.len() == 12 || r.upc.len() == 13) {
        a.err("upc_format", "upc", None, "UPC 12 veya 13 haneli rakamlardan oluşmalı.");
    } else if !upc_check_digit_ok(&r.upc) {
        a.err("upc_checksum", "upc", None, "UPC kontrol basamağı hatalı.");
    }
    if r.title.is_empty() {
        a.err("release_title_required", "title", None, "Yayın adı zorunlu.");
    }
    if r.artists.is_empty() {
        a.err("release_artist_required", "artists", None, "En az bir yayın sanatçısı gerekli.");
    }
    if has_semicolon(&r.artists) {
        a.err("semicolon_in_name", "artists", None, "Sanatçı adında ';' olamaz (Excel'de ayraç olarak kullanılır). Her kişiyi ayrı satıra girin.");
    }
    if r.label.is_empty() {
        a.err("label_required", "label", None, "Label adı zorunlu.");
    }
    match chrono::NaiveDate::parse_from_str(&r.original_release_date, "%Y-%m-%d") {
        Ok(d) if d.format("%Y-%m-%d").to_string() == r.original_release_date => {}
        _ => a.err("date_format", "originalReleaseDate", None, "Orijinal yayın tarihi YYYY-MM-DD biçiminde geçerli bir tarih olmalı."),
    }
    if r.territories.is_empty() {
        a.err("territories_required", "territories", None, "Bölge seçilmedi. Dünya geneli hakkınız varsa WW seçin; varsayılan olarak dünya geneli kabul edilmez.");
    } else if r.territories.iter().any(|t| t == WORLDWIDE) {
        if r.territories.len() > 1 {
            a.err("territories_ww_mixed", "territories", None, "WW (dünya geneli) diğer ülke kodlarıyla birlikte kullanılamaz.");
        }
    } else {
        for t in &r.territories {
            if !is_country(t) {
                a.err("territory_invalid", "territories", None, format!("Geçersiz ülke kodu: {t}"));
            }
        }
    }
    let cat_len = r.catalog_code.chars().count();
    if cat_len == 0 {
        a.err("catalog_required", "catalogCode", None, "İç katalog kodu zorunlu (kılavuz: tüm alanlar zorunlu).");
    } else if cat_len > CATALOG_MAX {
        a.err("catalog_too_long", "catalogCode", None, format!("İç katalog kodu en fazla {CATALOG_MAX} karakter olabilir ({cat_len} karakter girildi)."));
    }

    // --- Kapak ---
    match (&r.artwork_path, &facts.artwork) {
        (None, _) => a.err("artwork_required", "artwork", None, "Kapak görseli seçilmedi."),
        (Some(_), Some(Err(e))) => a.err("artwork_unreadable", "artwork", None, format!("Kapak okunamadı: {}", e.message)),
        (Some(_), Some(Ok(info))) if !info.deliverable_as_is => match &facts.converted {
            Some(Ok(c)) if c.deliverable_as_is => {
                if info.width < 1400 {
                    a.warn("artwork_upscaled", "artwork", None, "Teslimat kopyası küçük bir görselin büyütülmesiyle üretildi; kalite artmaz.");
                }
            }
            _ => {
                let p = info.problems.join(" ");
                a.err("artwork_spec", "artwork", None, format!("Kapak 1400×1400 JPG şartını karşılamıyor. {p}"));
            }
        },
        _ => {}
    }

    // --- Parçalar ---
    if r.tracks.is_empty() {
        a.err("tracks_required", "tracks", None, "Yayında en az bir parça olmalı.");
    }
    let mut isrcs: HashMap<&str, u32> = HashMap::new();
    for t in &r.tracks {
        let tp = Some((t.id.as_str(), t.position));
        if t.isrc.is_empty() {
            a.err("isrc_required", "tracks.isrc", tp, "ISRC zorunlu.");
        } else if !is_valid_isrc(&t.isrc) {
            a.err("isrc_format", "tracks.isrc", tp, "ISRC biçimi geçersiz (ör. TRA1B2400001: 2 harf ülke, 3 karakter kayıt, 7 rakam).");
        } else if let Some(p) = isrcs.insert(&t.isrc, t.position) {
            a.err("isrc_duplicate", "tracks.isrc", tp, format!("ISRC parça {p} ile aynı."));
        }
        if t.title.is_empty() {
            a.err("track_title_required", "tracks.title", tp, "Parça adı zorunlu.");
        }
        if t.artists.is_empty() {
            a.err("track_artist_required", "tracks.artists", tp, "En az bir parça sanatçısı gerekli.");
        }
        if t.composers.is_empty() {
            a.err("composer_required", "tracks.composers", tp, "En az bir besteci gerekli.");
        }
        if !t.instrumental && t.lyricists.is_empty() {
            a.err("lyricist_required", "tracks.lyricists", tp, "Söz yazarı gerekli. Parça enstrümantalse 'Enstrümantal' işaretleyin.");
        }
        if t.instrumental && !t.lyricists.is_empty() {
            a.warn("instrumental_with_lyricist", "tracks.lyricists", tp, "Enstrümantal işaretli parçada söz yazarı girilmiş; Excel'e söz yazarı yazılmayacak.");
        }
        for (field, v) in [
            ("tracks.artists", &t.artists),
            ("tracks.composers", &t.composers),
            ("tracks.lyricists", &t.lyricists),
        ] {
            if has_semicolon(v) {
                a.err("semicolon_in_name", field, tp, "Kişi adında ';' olamaz. Her kişiyi ayrı satıra girin.");
            }
        }
        if !t.producers.is_empty() && t.composers.is_empty() {
            a.warn("producer_not_composer", "tracks.composers", tp, "Prodüktör bilgisi besteci alanına otomatik kopyalanmaz; besteciyi ayrıca doğrulayın.");
        }
        if t.genre.is_empty() {
            a.err("genre_required", "tracks.genre", tp, "Tür zorunlu.");
        } else if !is_genre(&t.genre) {
            a.err("genre_invalid", "tracks.genre", tp, format!("'{}' kılavuzdaki tür listesinde yok.", t.genre));
        }
        match (&t.wav_path, facts.wav.get(&t.id)) {
            (None, _) => a.err("wav_required", "tracks.wav", tp, "WAV dosyası seçilmedi."),
            (Some(_), Some(Err(e))) => a.err(&e.code.clone(), "tracks.wav", tp, e.message.clone()),
            (Some(_), Some(Ok(w))) => {
                if w.format_tag != 1 && w.format_tag != 3 {
                    a.warn("wav_codec", "tracks.wav", tp, format!("WAV biçimi {} ; partnerin kabul ettiği biçimi teyit edin.", w.format_name));
                }
            }
            (Some(_), None) => a.err("wav_unchecked", "tracks.wav", tp, "WAV dosyası incelenemedi."),
        }
    }
    a.0
}

pub fn error_count(v: &[Issue]) -> usize {
    v.iter().filter(|i| i.severity == "error").count()
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::model::Track;

    pub fn sample_release() -> Release {
        Release {
            id: "r1".into(),
            upc: "0000000000000".into(),
            title: "Gece Yarısı / Полночь".into(),
            artists: vec!["Test Sanatçı".into()],
            label: "Örnek Label".into(),
            original_release_date: "2026-01-09".into(),
            territories: vec!["WW".into()],
            catalog_code: "OD0001".into(),
            artwork_path: Some("cover.jpg".into()),
            tracks: vec![Track {
                id: "t1".into(),
                position: 1,
                isrc: "TRA1B2400001".into(),
                title: "İlk Şarkı".into(),
                artists: vec!["Test Sanatçı".into()],
                composers: vec!["Besteci Bir".into()],
                lyricists: vec!["Söz Yazarı".into()],
                genre: "Electronic".into(),
                wav_path: Some("a.wav".into()),
                ..Default::default()
            }],
            ..Default::default()
        }
    }

    pub fn ok_facts(r: &Release) -> MediaFacts {
        let mut f = MediaFacts::default();
        for t in &r.tracks {
            f.wav.insert(
                t.id.clone(),
                Ok(WavInfo {
                    size_bytes: 100,
                    sample_rate: 44100,
                    bits_per_sample: 16,
                    channels: 2,
                    format_tag: 1,
                    format_name: "PCM".into(),
                    duration_secs: 1.0,
                    data_bytes: 56,
                }),
            );
        }
        f.artwork = Some(Ok(ArtworkInfo {
            width: 1400,
            height: 1400,
            format: "JPEG".into(),
            size_bytes: 1,
            has_alpha: false,
            exif_orientation: 1,
            is_square: true,
            deliverable_as_is: true,
            problems: vec![],
            thumbnail: String::new(),
        }));
        f
    }

    fn codes(v: &[Issue]) -> Vec<&str> {
        v.iter().map(|i| i.code.as_str()).collect()
    }

    #[test]
    fn valid_release_has_no_errors() {
        let r = sample_release();
        let v = validate(&r, &ok_facts(&r));
        assert_eq!(error_count(&v), 0, "{v:?}");
    }

    #[test]
    fn instrumental_needs_no_lyricist() {
        let mut r = sample_release();
        r.tracks[0].lyricists.clear();
        let v = validate(&r, &ok_facts(&r));
        assert!(codes(&v).contains(&"lyricist_required"));
        r.tracks[0].instrumental = true;
        let v = validate(&r, &ok_facts(&r));
        assert_eq!(error_count(&v), 0, "{v:?}");
        // diğer zorunlu alanlar korunur
        r.tracks[0].composers.clear();
        let v = validate(&r, &ok_facts(&r));
        assert!(codes(&v).contains(&"composer_required"));
    }

    #[test]
    fn producer_is_not_composer() {
        let mut r = sample_release();
        r.tracks[0].composers.clear();
        r.tracks[0].producers = vec!["Prodüktör".into()];
        let v = validate(&r, &ok_facts(&r));
        assert!(codes(&v).contains(&"composer_required"));
        assert!(codes(&v).contains(&"producer_not_composer"));
    }

    #[test]
    fn catalog_code_length_counts_chars() {
        let mut r = sample_release();
        r.catalog_code = "ÇĞŞİÖÜçğşı".into(); // 10 karakter, 20 bayt
        assert_eq!(error_count(&validate(&r, &ok_facts(&r))), 0);
        r.catalog_code = "ABCDEFGHIJK".into();
        assert!(codes(&validate(&r, &ok_facts(&r))).contains(&"catalog_too_long"));
    }

    #[test]
    fn territories_rules() {
        let mut r = sample_release();
        r.territories = vec![];
        assert!(codes(&validate(&r, &ok_facts(&r))).contains(&"territories_required"));
        r.territories = vec!["WW".into(), "TR".into()];
        assert!(codes(&validate(&r, &ok_facts(&r))).contains(&"territories_ww_mixed"));
        r.territories = vec!["TR".into(), "XX".into()];
        assert!(codes(&validate(&r, &ok_facts(&r))).contains(&"territory_invalid"));
        r.territories = vec!["TR".into(), "RU".into()];
        assert_eq!(error_count(&validate(&r, &ok_facts(&r))), 0);
    }

    #[test]
    fn identifies_track_and_field() {
        let mut r = sample_release();
        let mut t2 = r.tracks[0].clone();
        t2.id = "t2".into();
        t2.position = 2;
        r.tracks.push(t2);
        let v = validate(&r, &ok_facts(&r));
        let dup = v.iter().find(|i| i.code == "isrc_duplicate").unwrap();
        assert_eq!(dup.track_id.as_deref(), Some("t2"));
        assert_eq!(dup.field, "tracks.isrc");
        assert!(dup.message.starts_with("Parça 2"));
    }

    #[test]
    fn upc_and_date_checks() {
        let mut r = sample_release();
        r.upc = "123".into();
        r.original_release_date = "2026-02-30".into();
        let v = validate(&r, &ok_facts(&r));
        assert!(codes(&v).contains(&"upc_format"));
        assert!(codes(&v).contains(&"date_format"));
    }

    #[test]
    fn semicolon_in_names_rejected() {
        let mut r = sample_release();
        r.tracks[0].artists = vec!["A;B".into()];
        assert!(codes(&validate(&r, &ok_facts(&r))).contains(&"semicolon_in_name"));
    }
}
