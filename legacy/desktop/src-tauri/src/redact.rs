//! Hassas değer temizleme. Loglara, hata mesajlarına, tanılama çıktısına ve
//! teslimat geçmişine yazılan her metin buradan geçer.
//!
//! - Kayıtlı gizli değerler (parola, anahtar parolası) `***` ile değiştirilir.
//! - Kimlik bilgisi içeren URL'ler (`scheme://user:pass@host`) maskelenir.
//! - Kullanıcı ev dizini `%USERPROFILE%` ile kısaltılır.
//! - Özel anahtar blokları tamamen çıkarılır.

use once_cell::sync::Lazy;
use regex::Regex;
use std::sync::RwLock;

static SECRETS: Lazy<RwLock<Vec<String>>> = Lazy::new(|| RwLock::new(Vec::new()));

static URL_CREDS: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)\b([a-z][a-z0-9+.-]*://)[^/\s:@]+:[^/\s@]*@").unwrap());
static KEY_BLOCK: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?s)-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?(-----END [A-Z0-9 ]*PRIVATE KEY-----|$)")
        .unwrap()
});

/// Bir gizli değeri temizleme listesine ekler. Çok kısa değerler (<4) yanlış
/// pozitif üretmemek için eklenmez; bunlar zaten hiçbir yere yazılmaz.
pub fn register_secret(s: &str) {
    let s = s.trim();
    if s.len() < 4 {
        return;
    }
    let mut w = SECRETS.write().unwrap();
    if !w.iter().any(|x| x == s) {
        w.push(s.to_string());
        // Uzun değerler önce: biri diğerini içeriyorsa tam maskeleme olsun.
        w.sort_by_key(|x| std::cmp::Reverse(x.len()));
    }
}

pub fn unregister_secret(s: &str) {
    let mut w = SECRETS.write().unwrap();
    w.retain(|x| x != s.trim());
}

fn home_dir() -> Option<String> {
    std::env::var("USERPROFILE")
        .ok()
        .or_else(|| std::env::var("HOME").ok())
        .filter(|h| h.len() > 3)
}

pub fn redact(input: &str) -> String {
    let mut out = KEY_BLOCK.replace_all(input, "[özel anahtar içeriği çıkarıldı]").into_owned();
    out = URL_CREDS.replace_all(&out, "${1}***@").into_owned();
    for s in SECRETS.read().unwrap().iter() {
        if out.contains(s.as_str()) {
            out = out.replace(s.as_str(), "***");
        }
    }
    if let Some(h) = home_dir() {
        for variant in [h.clone(), h.replace('\\', "/")] {
            if out.contains(&variant) {
                out = out.replace(&variant, "%USERPROFILE%");
            }
            let lower = variant.to_lowercase();
            if out.to_lowercase().contains(&lower) && lower != variant {
                // büyük/küçük harf farklı yazılmış yollar
                let re = Regex::new(&format!("(?i){}", regex::escape(&variant))).unwrap();
                out = re.replace_all(&out, "%USERPROFILE%").into_owned();
            }
        }
    }
    out
}

/// Yol yerine yalnızca dosya adını gösterir (loglarda gereksiz kullanıcı yolu olmasın).
pub fn file_name_only(p: &str) -> String {
    std::path::Path::new(p)
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "?".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_registered_secrets() {
        register_secret("TopSecret-Pass-123");
        let r = redact("auth failed with TopSecret-Pass-123 for user x");
        assert!(!r.contains("TopSecret-Pass-123"));
        assert!(r.contains("***"));
        unregister_secret("TopSecret-Pass-123");
    }

    #[test]
    fn masks_url_credentials() {
        let r = redact("connect sftp://lost:hunter22@host.example/upload failed");
        assert!(!r.contains("hunter22"));
        assert!(r.contains("sftp://***@host.example"));
    }

    #[test]
    fn strips_private_key_blocks() {
        let r = redact("x -----BEGIN OPENSSH PRIVATE KEY-----\nAAAAB3Nza\n-----END OPENSSH PRIVATE KEY----- y");
        assert!(!r.contains("AAAAB3Nza"));
        assert!(r.starts_with("x ") && r.ends_with(" y"));
        let r2 = redact("-----BEGIN RSA PRIVATE KEY-----\ntruncated");
        assert!(!r2.contains("truncated"));
    }

    #[test]
    fn shortens_home_dir() {
        if let Some(h) = home_dir() {
            let r = redact(&format!("{}\\Music\\a.wav", h));
            assert!(r.starts_with("%USERPROFILE%"), "{r}");
        }
    }

    #[test]
    fn short_values_not_registered() {
        register_secret("ab");
        assert_eq!(redact("abc ab"), "abc ab");
    }
}
