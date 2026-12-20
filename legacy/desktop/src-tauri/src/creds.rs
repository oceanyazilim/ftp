//! Gizli bilgi erişimi. Arayüze hiçbir zaman parola/anahtar içeriği dönmez;
//! yalnızca durum ("session", "stored", "env_file", "missing") döner.
//!
//! Öncelik: oturum belleği > Windows Credential Manager > .env.local (bellekte).
//! Credential Manager kullanılamıyorsa sessizce düz metne DÜŞÜLMEZ; hata döner.

use crate::error::{AppError, AppResult};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::Mutex;

const SERVICE: &str = "OceanDelivery";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SecretKind {
    AccountPassword,
    KeyPassphrase,
}

impl SecretKind {
    fn tag(&self) -> &'static str {
        match self {
            SecretKind::AccountPassword => "account_password",
            SecretKind::KeyPassphrase => "key_passphrase",
        }
    }
}

/// Güvenli depolama arka ucu (testte bellek, üretimde Windows Credential Manager).
pub trait SecureStore: Send + Sync {
    fn get(&self, user: &str) -> Result<Option<String>, String>;
    fn set(&self, user: &str, secret: &str) -> Result<(), String>;
    fn delete(&self, user: &str) -> Result<(), String>;
}

pub struct KeyringStore;

impl SecureStore for KeyringStore {
    fn get(&self, user: &str) -> Result<Option<String>, String> {
        let e = keyring::Entry::new(SERVICE, user).map_err(|e| e.to_string())?;
        match e.get_password() {
            Ok(p) => Ok(Some(p)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }
    fn set(&self, user: &str, secret: &str) -> Result<(), String> {
        let e = keyring::Entry::new(SERVICE, user).map_err(|e| e.to_string())?;
        e.set_password(secret).map_err(|e| e.to_string())?;
        // yazılanı geri okuyarak doğrula
        match e.get_password() {
            Ok(p) if p == secret => Ok(()),
            _ => Err("Credential Manager kaydı doğrulanamadı".into()),
        }
    }
    fn delete(&self, user: &str) -> Result<(), String> {
        let e = keyring::Entry::new(SERVICE, user).map_err(|e| e.to_string())?;
        match e.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }
}

#[derive(Default)]
pub struct MemoryStore(Mutex<HashMap<String, String>>);
impl SecureStore for MemoryStore {
    fn get(&self, user: &str) -> Result<Option<String>, String> {
        Ok(self.0.lock().unwrap().get(user).cloned())
    }
    fn set(&self, user: &str, secret: &str) -> Result<(), String> {
        self.0.lock().unwrap().insert(user.into(), secret.into());
        Ok(())
    }
    fn delete(&self, user: &str) -> Result<(), String> {
        self.0.lock().unwrap().remove(user);
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum SecretStatus {
    Session,
    Stored,
    EnvFile,
    Missing,
    StoreUnavailable,
}

pub struct CredStore {
    store: Box<dyn SecureStore>,
    session: Mutex<HashMap<(SecretKind, String), String>>,
    env: Mutex<HashMap<SecretKind, String>>,
}

pub fn account_id(user: &str, host: &str, port: u16) -> String {
    format!("{}@{}:{}", user, host.to_ascii_lowercase(), port)
}

impl CredStore {
    pub fn new(store: Box<dyn SecureStore>) -> Self {
        CredStore { store, session: Mutex::new(HashMap::new()), env: Mutex::new(HashMap::new()) }
    }

    fn entry(kind: SecretKind, account: &str) -> String {
        format!("{}:{}", kind.tag(), account)
    }

    /// .env.local'dan okunan değerler (yalnız bellek).
    pub fn set_env(&self, kind: SecretKind, value: Option<String>) {
        let mut e = self.env.lock().unwrap();
        match value {
            Some(v) => {
                crate::redact::register_secret(&v);
                e.insert(kind, v);
            }
            None => {
                e.remove(&kind);
            }
        }
    }

    pub fn get(&self, kind: SecretKind, account: &str) -> AppResult<Option<String>> {
        if let Some(v) = self.session.lock().unwrap().get(&(kind, account.to_string())) {
            return Ok(Some(v.clone()));
        }
        match self.store.get(&Self::entry(kind, account)) {
            Ok(Some(v)) => {
                crate::redact::register_secret(&v);
                return Ok(Some(v));
            }
            Ok(None) => {}
            Err(e) => {
                // depo erişilemiyorsa env/oturum değerine düşmek güvenli; düz metin depolamaya düşülmez
                if self.env.lock().unwrap().get(&kind).is_none() {
                    return Err(AppError::new("cred_store", format!("Windows Credential Manager okunamadı: {e}")));
                }
            }
        }
        Ok(self.env.lock().unwrap().get(&kind).cloned())
    }

    /// `persist=true`: Credential Manager'a yazar (başarısızsa hata, düz metne düşmez).
    /// `persist=false`: yalnızca bu oturum için bellekte tutar.
    pub fn set(&self, kind: SecretKind, account: &str, value: &str, persist: bool) -> AppResult<()> {
        if value.is_empty() {
            return Err(AppError::new("cred_empty", "Boş değer kaydedilemez."));
        }
        crate::redact::register_secret(value);
        if persist {
            self.store
                .set(&Self::entry(kind, account), value)
                .map_err(|e| AppError::new("cred_store", format!("Credential Manager'a kaydedilemedi: {e}. Değer kaydedilmedi.")))?;
            self.session.lock().unwrap().remove(&(kind, account.to_string()));
        } else {
            self.session.lock().unwrap().insert((kind, account.to_string()), value.to_string());
        }
        Ok(())
    }

    pub fn clear(&self, kind: SecretKind, account: &str) -> AppResult<()> {
        self.session.lock().unwrap().remove(&(kind, account.to_string()));
        self.store
            .delete(&Self::entry(kind, account))
            .map_err(|e| AppError::new("cred_store", format!("Credential Manager kaydı silinemedi: {e}")))?;
        Ok(())
    }

    pub fn status(&self, kind: SecretKind, account: &str) -> SecretStatus {
        if self.session.lock().unwrap().contains_key(&(kind, account.to_string())) {
            return SecretStatus::Session;
        }
        match self.store.get(&Self::entry(kind, account)) {
            Ok(Some(_)) => return SecretStatus::Stored,
            Ok(None) => {}
            Err(_) => {
                if !self.env.lock().unwrap().contains_key(&kind) {
                    return SecretStatus::StoreUnavailable;
                }
            }
        }
        if self.env.lock().unwrap().contains_key(&kind) {
            SecretStatus::EnvFile
        } else {
            SecretStatus::Missing
        }
    }

    /// .env.local'daki değeri Credential Manager'a taşır.
    pub fn move_env_to_store(&self, kind: SecretKind, account: &str) -> AppResult<bool> {
        let v = self.env.lock().unwrap().get(&kind).cloned();
        match v {
            Some(v) => {
                self.set(kind, account, &v, true)?;
                Ok(true)
            }
            None => Ok(false),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Broken;
    impl SecureStore for Broken {
        fn get(&self, _: &str) -> Result<Option<String>, String> {
            Err("unavailable".into())
        }
        fn set(&self, _: &str, _: &str) -> Result<(), String> {
            Err("unavailable".into())
        }
        fn delete(&self, _: &str) -> Result<(), String> {
            Err("unavailable".into())
        }
    }

    #[test]
    fn precedence_and_status() {
        let c = CredStore::new(Box::new(MemoryStore::default()));
        let acc = account_id("u", "H", 22);
        assert_eq!(c.status(SecretKind::AccountPassword, &acc), SecretStatus::Missing);
        c.set_env(SecretKind::AccountPassword, Some("env-pass-1".into()));
        assert_eq!(c.status(SecretKind::AccountPassword, &acc), SecretStatus::EnvFile);
        c.set(SecretKind::AccountPassword, &acc, "stored-pass", true).unwrap();
        assert_eq!(c.status(SecretKind::AccountPassword, &acc), SecretStatus::Stored);
        assert_eq!(c.get(SecretKind::AccountPassword, &acc).unwrap().as_deref(), Some("stored-pass"));
        c.set(SecretKind::AccountPassword, &acc, "session-pass", false).unwrap();
        assert_eq!(c.get(SecretKind::AccountPassword, &acc).unwrap().as_deref(), Some("session-pass"));
        // ayrı alanlar: anahtar parolası hesap parolasından bağımsız
        assert_eq!(c.get(SecretKind::KeyPassphrase, &acc).unwrap(), None);
    }

    #[test]
    fn no_silent_plaintext_fallback() {
        let c = CredStore::new(Box::new(Broken));
        let acc = account_id("u", "h", 22);
        let e = c.set(SecretKind::AccountPassword, &acc, "secret-x", true).unwrap_err();
        assert_eq!(e.code, "cred_store");
        assert!(!e.message.contains("secret-x"));
        assert_eq!(c.status(SecretKind::AccountPassword, &acc), SecretStatus::StoreUnavailable);
        // oturum için kullanım hâlâ mümkün
        c.set(SecretKind::AccountPassword, &acc, "secret-x", false).unwrap();
        assert_eq!(c.status(SecretKind::AccountPassword, &acc), SecretStatus::Session);
    }

    #[test]
    fn move_env_value() {
        let c = CredStore::new(Box::new(MemoryStore::default()));
        let acc = account_id("u", "h", 22);
        c.set_env(SecretKind::KeyPassphrase, Some("pp-12345".into()));
        assert!(c.move_env_to_store(SecretKind::KeyPassphrase, &acc).unwrap());
        assert_eq!(c.status(SecretKind::KeyPassphrase, &acc), SecretStatus::Stored);
    }
}
