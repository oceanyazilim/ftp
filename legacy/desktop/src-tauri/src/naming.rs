//! Güvenli teslimat dosya adları ve uzak yol oluşturma.
//!
//! Kullanıcı metinleri (yayın adı, sanatçı) uzak yollara HİÇBİR ZAMAN doğrudan
//! girmez. Yol bileşenleri yalnızca şablon + temizlenmiş kimlik alanlarından
//! (UPC, katalog kodu) üretilir ve her bileşen `is_safe_segment` kontrolünden geçer.

use crate::error::{AppError, AppResult};

const RESERVED: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
    "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// Tek yol bileşeni güvenli mi: yalnızca [A-Za-z0-9._-], nokta ile başlamaz/bitmez,
/// ".." içermez, Windows ayrılmış adı değildir, 1..=120 karakter.
pub fn is_safe_segment(s: &str) -> bool {
    if s.is_empty() || s.len() > 120 || s.starts_with('.') || s.ends_with('.') || s.contains("..") {
        return false;
    }
    if !s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.') {
        return false;
    }
    let stem = s.split('.').next().unwrap_or("").to_ascii_uppercase();
    !RESERVED.contains(&stem.as_str())
}

/// Serbest metni ASCII güvenli bileşene indirger (ör. katalog kodu "LL/001 ç" -> "LL_001_c").
pub fn sanitize_segment(input: &str) -> String {
    let mut out = String::new();
    for c in input.chars() {
        let mapped = match c {
            'ç' | 'Ç' => Some(if c == 'ç' { 'c' } else { 'C' }),
            'ğ' => Some('g'),
            'Ğ' => Some('G'),
            'ı' => Some('i'),
            'İ' => Some('I'),
            'ö' => Some('o'),
            'Ö' => Some('O'),
            'ş' => Some('s'),
            'Ş' => Some('S'),
            'ü' => Some('u'),
            'Ü' => Some('U'),
            c if c.is_ascii_alphanumeric() || c == '-' || c == '.' => Some(c),
            _ => None,
        };
        match mapped {
            Some(m) => out.push(m),
            None => {
                if !out.ends_with('_') {
                    out.push('_')
                }
            }
        }
    }
    let mut s = out.trim_matches(|c| c == '_' || c == '.').to_string();
    while s.contains("..") {
        s = s.replace("..", ".");
    }
    if s.len() > 100 {
        s.truncate(100);
    }
    let stem = s.split('.').next().unwrap_or("").to_ascii_uppercase();
    if RESERVED.contains(&stem.as_str()) {
        s = format!("_{s}");
    }
    s
}

/// Uzak kök dizini doğrular: mutlak, "/" ile ayrılmış güvenli bileşenler.
pub fn validate_remote_root(root: &str) -> AppResult<String> {
    let r = root.trim();
    if !r.starts_with('/') {
        return Err(AppError::new("remote_root", "Uzak dizin '/' ile başlamalı (ör. /upload)."));
    }
    let parts: Vec<&str> = r.split('/').filter(|p| !p.is_empty()).collect();
    for p in &parts {
        if !is_safe_segment(p) {
            return Err(AppError::new("remote_root", format!("Uzak dizinde güvensiz bileşen: '{p}'")));
        }
    }
    Ok(if parts.is_empty() { "/".into() } else { format!("/{}", parts.join("/")) })
}

pub fn join_remote(root: &str, segments: &[&str]) -> AppResult<String> {
    let mut p = validate_remote_root(root)?;
    for s in segments {
        if !is_safe_segment(s) {
            return Err(AppError::new("unsafe_path", format!("Güvensiz uzak yol bileşeni: '{s}'")));
        }
        if !p.ends_with('/') {
            p.push('/');
        }
        p.push_str(s);
    }
    Ok(p)
}

pub struct NameContext<'a> {
    pub upc: &'a str,
    pub catalog_code: &'a str,
}

/// Şablonu tek bir güvenli bileşene çevirir. Desteklenen: {upc}, {catalog}.
pub fn render_segment(template: &str, ctx: &NameContext) -> AppResult<String> {
    let t = template.trim();
    if t.contains('/') || t.contains('\\') {
        return Err(AppError::new("template", "Şablon tek bir klasör/dosya adı olmalı; '/' içeremez."));
    }
    let upc_ok = ctx.upc.chars().all(|c| c.is_ascii_digit()) && !ctx.upc.is_empty();
    if t.contains("{upc}") && !upc_ok {
        return Err(AppError::new("template", "Klasör/dosya adı için geçerli bir UPC gerekli."));
    }
    let out = t.replace("{upc}", ctx.upc).replace("{catalog}", &sanitize_segment(ctx.catalog_code));
    if out.contains('{') || out.contains('}') {
        return Err(AppError::new("template", format!("Bilinmeyen şablon değişkeni: '{t}'")));
    }
    if !is_safe_segment(&out) {
        return Err(AppError::new("template", format!("Şablon güvenli bir ad üretmedi: '{out}'")));
    }
    Ok(out)
}

/// "track_{nnn}.wav;image.jpg" biçimindeki ad kuralı.
#[derive(Debug, Clone)]
pub struct AssetNaming {
    track_pattern: String,
    pub artwork_name: String,
}

impl AssetNaming {
    pub fn parse(rule: &str) -> AppResult<Self> {
        let (t, a) = rule
            .split_once(';')
            .ok_or_else(|| AppError::new("asset_naming", "Ad kuralı 'parça_deseni;kapak_adı' biçiminde olmalı."))?;
        let t = t.trim().to_string();
        let a = a.trim().to_string();
        if !(t.contains("{nnn}") || t.contains("{n}")) || !t.to_ascii_lowercase().ends_with(".wav") {
            return Err(AppError::new("asset_naming", "Parça deseni {nnn} veya {n} içermeli ve .wav ile bitmeli."));
        }
        if !is_safe_segment(&a) || !a.to_ascii_lowercase().ends_with(".jpg") {
            return Err(AppError::new("asset_naming", "Kapak adı güvenli olmalı ve .jpg ile bitmeli."));
        }
        let me = AssetNaming { track_pattern: t, artwork_name: a };
        // desen geçerli ad üretiyor mu
        me.track_name(1)?;
        Ok(me)
    }
    pub fn default_safe() -> Self {
        AssetNaming { track_pattern: "track_{nnn}.wav".into(), artwork_name: "image.jpg".into() }
    }
    pub fn track_name(&self, position: u32) -> AppResult<String> {
        if position == 0 {
            return Err(AppError::new("asset_naming", "Sıra numarası 1'den başlar."));
        }
        let n = self.track_pattern.replace("{nnn}", &format!("{position:03}")).replace("{n}", &position.to_string());
        if !is_safe_segment(&n) {
            return Err(AppError::new("asset_naming", format!("Güvensiz parça adı: '{n}'")));
        }
        Ok(n)
    }
}

/// Bir paketteki teslimat adlarının çakışmadığını doğrular (büyük/küçük harf duyarsız).
pub fn ensure_unique(names: &[String]) -> AppResult<()> {
    let mut seen = std::collections::HashSet::new();
    for n in names {
        if !seen.insert(n.to_ascii_lowercase()) {
            return Err(AppError::new("name_conflict", format!("Pakette çakışan dosya adı: '{n}'")));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_traversal_and_reserved() {
        for bad in ["..", "../etc", "a/b", "a\\b", "CON", "con.wav", "LPT1.txt", ".hidden", "x.", "", "a..b", "ç.wav", "a b"] {
            assert!(!is_safe_segment(bad), "{bad}");
        }
        for ok in ["track_001.wav", "image.jpg", "0012345678905", "ABC-1.xlsx", "CONSOLE.txt"] {
            assert!(is_safe_segment(ok), "{ok}");
        }
    }

    #[test]
    fn sanitize() {
        assert_eq!(sanitize_segment("LL/001 çğ"), "LL_001_cg");
        assert_eq!(sanitize_segment("../../x"), "x");
        assert_eq!(sanitize_segment("nul"), "_nul");
        assert!(is_safe_segment(&sanitize_segment("Şarkı: Ölüm?*<>|")));
    }

    #[test]
    fn remote_root() {
        assert_eq!(validate_remote_root("/upload/").unwrap(), "/upload");
        assert!(validate_remote_root("upload").is_err());
        assert!(validate_remote_root("/upload/../etc").is_err());
        assert_eq!(join_remote("/upload", &["0012345678905", "track_001.wav"]).unwrap(), "/upload/0012345678905/track_001.wav");
        assert!(join_remote("/upload", &["../x"]).is_err());
    }

    #[test]
    fn templates() {
        let ctx = NameContext { upc: "0012345678905", catalog_code: "LL 01/ş" };
        assert_eq!(render_segment("{upc}", &ctx).unwrap(), "0012345678905");
        assert_eq!(render_segment("{upc}.xlsx", &ctx).unwrap(), "0012345678905.xlsx");
        assert_eq!(render_segment("{catalog}", &ctx).unwrap(), "LL_01_s");
        assert!(render_segment("{upc}/x", &ctx).is_err());
        assert!(render_segment("{title}", &ctx).is_err());
        let bad = NameContext { upc: "../1", catalog_code: "" };
        assert!(render_segment("{upc}", &bad).is_err());
    }

    #[test]
    fn asset_naming_and_conflicts() {
        let a = AssetNaming::parse("track_{nnn}.wav;image.jpg").unwrap();
        assert_eq!(a.track_name(1).unwrap(), "track_001.wav");
        assert_eq!(a.track_name(12).unwrap(), "track_012.wav");
        assert!(a.track_name(0).is_err());
        let b = AssetNaming::parse("track_{n}.wav;image.jpg").unwrap();
        assert_eq!(b.track_name(3).unwrap(), "track_3.wav");
        assert!(AssetNaming::parse("../{n}.wav;image.jpg").is_err());
        assert!(AssetNaming::parse("t.wav;image.jpg").is_err());
        assert!(ensure_unique(&["track_001.wav".into(), "TRACK_001.WAV".into()]).is_err());
        assert!(ensure_unique(&["track_001.wav".into(), "image.jpg".into()]).is_ok());
    }
}
