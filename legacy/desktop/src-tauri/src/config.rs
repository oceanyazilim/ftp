//! Yerel yapılandırma dosyaları: `.env.local` (bağlantı) ve `partner-rules.toml` (kurallar).
//!
//! Arama sırası:
//!   1. Uygulama yapılandırma klasörü (%APPDATA%\com.oceandelivery.desktop\)
//!   2. Uygulama .exe dosyasının bulunduğu klasör
//!   3. (yalnız geliştirme derlemesi) proje kökü
//!
//! `.env.local` içindeki parolalar diske yazılmaz, yalnızca bellekte tutulur ve
//! kullanıcı isterse Windows Credential Manager'a taşınır.

use crate::error::{AppError, AppResult};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

pub const ENV_FILE: &str = ".env.local";
pub const RULES_FILE: &str = "partner-rules.toml";

pub const K_HOST: &str = "OCEAN_SFTP_HOST";
pub const K_USER: &str = "OCEAN_SFTP_USERNAME";
pub const K_ROOT: &str = "OCEAN_SFTP_REMOTE_ROOT";
pub const K_PORT: &str = "OCEAN_SFTP_PORT";
pub const K_AUTH: &str = "OCEAN_SFTP_AUTH_METHOD";
pub const K_KEY_PATH: &str = "OCEAN_SFTP_PRIVATE_KEY_PATH";
pub const K_PASSPHRASE: &str = "OCEAN_SFTP_KEY_PASSPHRASE";
pub const K_PASSWORD: &str = "OCEAN_SFTP_ACCOUNT_PASSWORD";
pub const K_FP: &str = "OCEAN_SFTP_HOST_KEY_FINGERPRINT";
pub const K_FP_ALG: &str = "OCEAN_SFTP_HOST_KEY_ALGORITHM";
pub const K_TIMEOUT: &str = "OCEAN_SFTP_CONNECT_TIMEOUT_SECS";
pub const K_RETRIES: &str = "OCEAN_SFTP_MAX_RETRIES";

pub fn candidate_dirs(app_config_dir: &Path) -> Vec<PathBuf> {
    let mut v = vec![app_config_dir.to_path_buf()];
    if let Some(d) = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)) {
        v.push(d);
    }
    #[cfg(debug_assertions)]
    {
        v.push(Path::new(env!("CARGO_MANIFEST_DIR")).join(".."));
    }
    v
}

pub fn find_file(app_config_dir: &Path, name: &str) -> Option<PathBuf> {
    candidate_dirs(app_config_dir).into_iter().map(|d| d.join(name)).find(|p| p.is_file())
}

/// Basit dotenv ayrıştırıcı: `KEY=value`, `#` yorum, isteğe bağlı tırnak.
pub fn parse_env(text: &str) -> HashMap<String, String> {
    let mut m = HashMap::new();
    for line in text.lines() {
        let l = line.trim();
        if l.is_empty() || l.starts_with('#') {
            continue;
        }
        let l = l.strip_prefix("export ").unwrap_or(l);
        if let Some((k, v)) = l.split_once('=') {
            let mut v = v.trim().to_string();
            if v.len() >= 2 && ((v.starts_with('"') && v.ends_with('"')) || (v.starts_with('\'') && v.ends_with('\''))) {
                v = v[1..v.len() - 1].to_string();
            }
            m.insert(k.trim().to_string(), v);
        }
    }
    m
}

#[derive(Debug, Clone, Default)]
pub struct EnvConfig {
    pub host: Option<String>,
    pub user: Option<String>,
    pub root: Option<String>,
    pub port: Option<u16>,
    pub auth_method: Option<String>,
    pub key_path: Option<String>,
    pub key_passphrase: Option<String>,
    pub account_password: Option<String>,
    pub fingerprint: Option<String>,
    pub fingerprint_alg: Option<String>,
    pub timeout_secs: Option<u64>,
    pub max_retries: Option<u32>,
}

fn nz(m: &HashMap<String, String>, k: &str) -> Option<String> {
    m.get(k).map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

pub fn parse_env_config(text: &str) -> AppResult<EnvConfig> {
    let m = parse_env(text);
    let port = match nz(&m, K_PORT) {
        None => None,
        Some(p) => Some(p.parse::<u16>().ok().filter(|p| *p > 0).ok_or_else(|| {
            AppError::new("env_invalid", format!("{K_PORT} geçerli bir port numarası değil."))
        })?),
    };
    let auth = nz(&m, K_AUTH);
    if let Some(a) = &auth {
        if !["key", "password", "key+password"].contains(&a.as_str()) {
            return Err(AppError::new("env_invalid", format!("{K_AUTH} 'key', 'password' veya 'key+password' olmalı.")));
        }
    }
    Ok(EnvConfig {
        host: nz(&m, K_HOST),
        user: nz(&m, K_USER),
        root: nz(&m, K_ROOT),
        port,
        auth_method: auth,
        key_path: nz(&m, K_KEY_PATH),
        // parolalarda boşluk anlamlı olabilir: kırpma yalnızca tamamen boşsa uygulanır
        key_passphrase: m.get(K_PASSPHRASE).filter(|s| !s.trim().is_empty()).cloned(),
        account_password: m.get(K_PASSWORD).filter(|s| !s.trim().is_empty()).cloned(),
        fingerprint: nz(&m, K_FP),
        fingerprint_alg: nz(&m, K_FP_ALG),
        timeout_secs: nz(&m, K_TIMEOUT).and_then(|s| s.parse().ok()),
        max_retries: nz(&m, K_RETRIES).and_then(|s| s.parse().ok()),
    })
}

/// Dosyadaki parola satırlarının değerini boşaltır (diğer satırlar aynen kalır).
pub fn blank_secrets_in_env_file(path: &Path) -> AppResult<()> {
    let text = std::fs::read_to_string(path)?;
    let mut out = String::with_capacity(text.len());
    for line in text.split_inclusive('\n') {
        let t = line.trim_start();
        let key = t.split_once('=').map(|x| x.0.trim().trim_start_matches("export ").trim());
        if !t.starts_with('#') && (key == Some(K_PASSWORD) || key == Some(K_PASSPHRASE)) {
            let nl = if line.ends_with("\r\n") { "\r\n" } else if line.ends_with('\n') { "\n" } else { "" };
            out.push_str(&format!("{}={}", key.unwrap(), nl));
        } else {
            out.push_str(line);
        }
    }
    let tmp = path.with_extension("local.tmp");
    std::fs::write(&tmp, out)?;
    std::fs::rename(&tmp, path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_example_file() {
        let ex = include_str!("../../.env.local.example");
        let c = parse_env_config(ex).unwrap();
        assert_eq!(c.host.as_deref(), Some("sftp.zvonkodigital.ru"));
        assert_eq!(c.user.as_deref(), Some("lost_label"));
        assert_eq!(c.root.as_deref(), Some("/upload"));
        assert_eq!(c.port, None, "örnek dosyada port boş: 22 varsayılmaz");
        assert!(c.account_password.is_none() && c.key_passphrase.is_none());
    }

    #[test]
    fn invalid_values_rejected() {
        assert!(parse_env_config("OCEAN_SFTP_PORT=abc").is_err());
        assert!(parse_env_config("OCEAN_SFTP_PORT=0").is_err());
        assert!(parse_env_config("OCEAN_SFTP_AUTH_METHOD=ftp").is_err());
        let c = parse_env_config("OCEAN_SFTP_PORT=\"2222\"\nOCEAN_SFTP_ACCOUNT_PASSWORD='p w'").unwrap();
        assert_eq!(c.port, Some(2222));
        assert_eq!(c.account_password.as_deref(), Some("p w"));
    }

    #[test]
    fn blanking_secrets_keeps_other_lines() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join(".env.local");
        std::fs::write(&p, "# yorum\r\nOCEAN_SFTP_PORT=2222\r\nOCEAN_SFTP_ACCOUNT_PASSWORD=sekret-1\r\nOCEAN_SFTP_KEY_PASSPHRASE=sekret-2\r\n").unwrap();
        blank_secrets_in_env_file(&p).unwrap();
        let t = std::fs::read_to_string(&p).unwrap();
        assert!(!t.contains("sekret"));
        assert!(t.contains("OCEAN_SFTP_PORT=2222\r\n"));
        assert!(t.contains("OCEAN_SFTP_ACCOUNT_PASSWORD=\r\n"));
        assert!(t.starts_with("# yorum"));
    }
}
