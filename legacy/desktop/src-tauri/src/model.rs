//! Yayın / parça domain modeli ve normalizasyon yardımcıları.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Release {
    pub id: String,
    pub upc: String,
    pub title: String,
    pub artists: Vec<String>,
    pub label: String,
    /// YYYY-MM-DD
    pub original_release_date: String,
    /// ISO 3166-1 alpha-2 kodları veya tek başına "WW".
    pub territories: Vec<String>,
    pub catalog_code: String,
    /// Kullanıcının seçtiği kaynak kapak dosyası (değiştirilmez).
    pub artwork_path: Option<String>,
    /// Uygulamanın ürettiği 1400x1400 JPG teslimat kopyası (varsa).
    pub artwork_converted_path: Option<String>,
    pub notes: String,
    pub created_at: String,
    pub updated_at: String,
    pub tracks: Vec<Track>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: String,
    /// 1'den başlar; kayıtta dizi sırasından yeniden hesaplanır.
    pub position: u32,
    pub isrc: String,
    pub title: String,
    pub artists: Vec<String>,
    pub composers: Vec<String>,
    pub lyricists: Vec<String>,
    /// Yalnızca yerel bilgi; Excel'e yazılmaz, besteciye kopyalanmaz.
    pub producers: Vec<String>,
    pub instrumental: bool,
    pub genre: String,
    pub wav_path: Option<String>,
}

pub fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// UPC: yalnızca boşluk/tire temizlenir. Baştaki sıfırlar korunur; asla sayıya çevrilmez.
pub fn normalize_upc(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace() && *c != '-').collect()
}

/// ISRC: büyük harf, tire/boşluk/nokta çıkarılır. "tr-a1b-24-00001" -> "TRA1B2400001"
pub fn normalize_isrc(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_whitespace() && *c != '-' && *c != '.')
        .flat_map(|c| c.to_uppercase())
        .collect()
}

pub fn is_valid_isrc(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 12
        && b[0..2].iter().all(|c| c.is_ascii_uppercase())
        && b[2..5].iter().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
        && b[5..12].iter().all(|c| c.is_ascii_digit())
}

/// GTIN-12 (UPC-A) ve GTIN-13 (EAN) kontrol basamağı.
pub fn upc_check_digit_ok(s: &str) -> bool {
    if !(s.len() == 12 || s.len() == 13) || !s.chars().all(|c| c.is_ascii_digit()) {
        return false;
    }
    let d: Vec<u32> = s.chars().map(|c| c.to_digit(10).unwrap()).collect();
    let (body, check) = d.split_at(d.len() - 1);
    let sum: u32 = body
        .iter()
        .rev()
        .enumerate()
        .map(|(i, v)| if i % 2 == 0 { v * 3 } else { *v })
        .sum();
    (10 - sum % 10) % 10 == check[0]
}

/// Tekrarlanabilir alanları temizler: boşluk kırpma, boşları atma, yinelenenleri atma.
pub fn clean_names(v: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for s in v {
        let t = s.split_whitespace().collect::<Vec<_>>().join(" ");
        if !t.is_empty() && !out.contains(&t) {
            out.push(t);
        }
    }
    out
}

/// Kılavuz: birden fazla kişi noktalı virgülle ayrılır.
pub fn join_names(v: &[String]) -> String {
    clean_names(v).join(";")
}

pub fn normalize_territories(v: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for s in v {
        for part in s.split([';', ',', ' ']) {
            let t = part.trim().to_uppercase();
            if !t.is_empty() && !out.contains(&t) {
                out.push(t);
            }
        }
    }
    out
}

impl Release {
    /// Kayıt öncesi normalizasyon. Kullanıcının metnini (Unicode dahil) değiştirmez;
    /// yalnızca kimlik alanlarını ve boşlukları düzenler.
    pub fn normalize(&mut self) {
        self.upc = normalize_upc(&self.upc);
        self.title = self.title.trim().to_string();
        self.artists = clean_names(&self.artists);
        self.label = self.label.trim().to_string();
        self.original_release_date = self.original_release_date.trim().to_string();
        self.territories = normalize_territories(&self.territories);
        self.catalog_code = self.catalog_code.trim().to_string();
        for (i, t) in self.tracks.iter_mut().enumerate() {
            t.position = (i + 1) as u32;
            t.isrc = normalize_isrc(&t.isrc);
            t.title = t.title.trim().to_string();
            t.artists = clean_names(&t.artists);
            t.composers = clean_names(&t.composers);
            t.lyricists = clean_names(&t.lyricists);
            t.producers = clean_names(&t.producers);
            t.genre = t.genre.trim().to_string();
            if t.id.is_empty() {
                t.id = new_id();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upc_keeps_leading_zeros() {
        assert_eq!(normalize_upc(" 0012-3456 7890 5 "), "0012345678905");
        assert!(upc_check_digit_ok("036000291452")); // UPC-A
        assert!(upc_check_digit_ok("4650062368356")); // şablondaki örnek EAN-13
        assert!(!upc_check_digit_ok("4650062368357"));
        assert!(upc_check_digit_ok("0000000000000"));
    }

    #[test]
    fn isrc_normalization() {
        assert_eq!(normalize_isrc("tr-a1b-24-00001"), "TRA1B2400001");
        assert!(is_valid_isrc("US6R21227326"));
        assert!(is_valid_isrc("TRA1B2400001"));
        assert!(!is_valid_isrc("US6R2122732"));
        assert!(!is_valid_isrc("1S6R21227326"));
        assert!(!is_valid_isrc("US6R2122732X"));
    }

    #[test]
    fn multi_names_joined_with_semicolon() {
        let v = vec![" Ayşe  Yılmaz ".into(), "".into(), "Иван Петров".into(), "Ayşe Yılmaz".into()];
        assert_eq!(join_names(&v), "Ayşe Yılmaz;Иван Петров");
    }

    #[test]
    fn territories() {
        assert_eq!(normalize_territories(&["tr; ru,de".into(), "TR".into()]), vec!["TR", "RU", "DE"]);
    }

    #[test]
    fn positions_recomputed() {
        let mut r = Release { tracks: vec![Track::default(), Track::default()], ..Default::default() };
        r.tracks[0].position = 7;
        r.normalize();
        assert_eq!(r.tracks[0].position, 1);
        assert_eq!(r.tracks[1].position, 2);
        assert!(!r.tracks[0].id.is_empty());
    }
}
