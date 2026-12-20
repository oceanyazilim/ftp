//! Partner teslimat kuralları: tipli model, toml içe aktarma ve
//! "bu kural olmadan hangi işlem yapılamaz" kararları.
//!
//! Gizli bağlantı bilgileri burada TUTULMAZ (bkz. creds.rs).

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RuleStatus {
    Unconfirmed,
    Confirmed,
    NotApplicable,
}

impl RuleStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            RuleStatus::Unconfirmed => "unconfirmed",
            RuleStatus::Confirmed => "confirmed",
            RuleStatus::NotApplicable => "not_applicable",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "unconfirmed" => Some(Self::Unconfirmed),
            "confirmed" => Some(Self::Confirmed),
            "not_applicable" => Some(Self::NotApplicable),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Rule {
    pub key: String,
    pub value: Option<String>,
    pub status: RuleStatus,
    /// manual | partner_message | user_confirmation
    pub source: String,
    pub confirmed_at: Option<String>,
    pub note: String,
}

impl Rule {
    /// Kural kullanılabilir mi: teyitli ve değeri dolu.
    pub fn confirmed_value(&self) -> Option<&str> {
        if self.status == RuleStatus::Confirmed {
            self.value.as_deref().map(str::trim).filter(|v| !v.is_empty())
        } else {
            None
        }
    }
}

pub const RULE_KEYS: &[&str] = &[
    "release_folder",
    "asset_naming",
    "excel_filename",
    "excel_submission_method",
    "excel_remote_path",
    "media_reference_format",
    "import_trigger",
    "completion_marker",
    "staging_policy",
    "redelivery_policy",
    "acknowledgement_method",
    "producer_mapping",
];

pub fn default_rules() -> Vec<Rule> {
    RULE_KEYS
        .iter()
        .map(|k| Rule {
            key: k.to_string(),
            value: None,
            status: RuleStatus::Unconfirmed,
            source: "manual".into(),
            confirmed_at: None,
            note: String::new(),
        })
        .collect()
}

#[derive(Debug, Clone, Serialize)]
pub struct RuleSet(pub BTreeMap<String, Rule>);

impl RuleSet {
    pub fn from_vec(v: Vec<Rule>) -> Self {
        let mut m: BTreeMap<String, Rule> = default_rules().into_iter().map(|r| (r.key.clone(), r)).collect();
        for r in v {
            if RULE_KEYS.contains(&r.key.as_str()) {
                m.insert(r.key.clone(), r);
            }
        }
        RuleSet(m)
    }
    pub fn get(&self, k: &str) -> &Rule {
        self.0.get(k).expect("bilinen kural anahtarı")
    }
    pub fn value(&self, k: &str) -> Option<&str> {
        self.get(k).confirmed_value()
    }
    pub fn is_na(&self, k: &str) -> bool {
        self.get(k).status == RuleStatus::NotApplicable
    }
    /// Kuralların içerik özeti; hazırlanmış paket ile güncel ayarların farkını yakalamak için.
    pub fn fingerprint(&self) -> String {
        use sha2::{Digest, Sha256};
        let mut h = Sha256::new();
        for (k, r) in &self.0 {
            h.update(k.as_bytes());
            h.update([0]);
            h.update(r.status.as_str().as_bytes());
            h.update([0]);
            h.update(r.value.clone().unwrap_or_default().as_bytes());
            h.update([1]);
        }
        hex::encode(&h.finalize()[..8])
    }

    pub fn excel_via_sftp(&self) -> bool {
        self.value("excel_submission_method").map(|v| v.eq_ignore_ascii_case("sftp")).unwrap_or(false)
    }
    pub fn uses_marker(&self) -> bool {
        self.value("import_trigger").map(|v| v.eq_ignore_ascii_case("marker_file")).unwrap_or(false)
    }
    /// none | temp_suffix:<.ext>
    pub fn staging(&self) -> Staging {
        match self.value("staging_policy") {
            Some(v) if v.starts_with("temp_suffix") => {
                let ext = v.split_once(':').map(|x| x.1.trim()).unwrap_or(".part");
                let ext = if crate::naming::is_safe_segment(&format!("x{ext}")) { ext } else { ".part" };
                Staging::TempSuffix(ext.to_string())
            }
            _ => Staging::None,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Staging {
    None,
    TempSuffix(String),
}

/// Bir işlemi engelleyen ya da uyarı gerektiren kural durumu.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleGate {
    pub rule: String,
    pub blocking: bool,
    pub message: String,
}

/// Canlı teslimat için gereken kuralları kontrol eder.
pub fn delivery_gates(rs: &RuleSet) -> Vec<RuleGate> {
    let mut g = Vec::new();
    let mut need = |key: &str, msg: &str| {
        if rs.value(key).is_none() && !rs.is_na(key) {
            g.push(RuleGate { rule: key.into(), blocking: true, message: msg.into() });
        }
    };
    need("release_folder", "Yayın klasörü kuralı teyit edilmedi; canlı medya yüklemesi başlatılamaz.");
    need("asset_naming", "Dosya adı kuralı teyit edilmedi; canlı medya yüklemesi başlatılamaz.");
    need("media_reference_format", "Excel medya referans biçimi teyit edilmedi; nihai Excel üretilemez.");
    need("excel_filename", "Excel dosya adı kuralı teyit edilmedi.");
    need("excel_submission_method", "Excel teslim yöntemi teyit edilmedi; Excel otomatik yüklenemez.");
    if rs.excel_via_sftp() && rs.value("excel_remote_path").is_none() && !rs.is_na("excel_remote_path") {
        g.push(RuleGate {
            rule: "excel_remote_path".into(),
            blocking: true,
            message: "Excel SFTP ile gönderilecek ama hedef klasörü teyit edilmedi.".into(),
        });
    }
    if rs.uses_marker() && rs.value("completion_marker").is_none() {
        g.push(RuleGate {
            rule: "completion_marker".into(),
            blocking: true,
            message: "İşaret dosyası yöntemi seçildi ama dosya tanımı teyit edilmedi.".into(),
        });
    }
    if rs.value("import_trigger").is_none() {
        g.push(RuleGate {
            rule: "import_trigger".into(),
            blocking: false,
            message: "İşlem başlatma yöntemi teyit edilmedi; yükleme sonrası teslimat tamamlanmış gösterilmez.".into(),
        });
    }
    if rs.value("staging_policy").is_none() {
        g.push(RuleGate {
            rule: "staging_policy".into(),
            blocking: false,
            message: "Geçici ad politikası teyit edilmedi; dosyalar son adlarıyla yüklenir, Excel en son gönderilir.".into(),
        });
    }
    if rs.value("acknowledgement_method").is_none() {
        g.push(RuleGate {
            rule: "acknowledgement_method".into(),
            blocking: false,
            message: "Partner kabul bildirimi yöntemi belirsiz; durum 'Yüklendi — partner onayı bekleniyor' olarak kalır.".into(),
        });
    }
    g
}

/// Aynı UPC'nin yeniden gönderimi için kural kontrolü.
pub fn redelivery_allowed(rs: &RuleSet) -> bool {
    rs.value("redelivery_policy").is_some()
}

// ---------- toml içe aktarma ----------

#[derive(Deserialize)]
struct TomlFile {
    rules: Option<BTreeMap<String, TomlRule>>,
}
#[derive(Deserialize)]
struct TomlRule {
    value: Option<String>,
    status: Option<String>,
    source: Option<String>,
    confirmed_at: Option<String>,
    note: Option<String>,
}

pub fn parse_rules_toml(text: &str) -> Result<Vec<Rule>, String> {
    let f: TomlFile = toml::from_str(text).map_err(|e| format!("partner-rules.toml okunamadı: {e}"))?;
    let mut out = Vec::new();
    for (k, r) in f.rules.unwrap_or_default() {
        if !RULE_KEYS.contains(&k.as_str()) {
            return Err(format!("Bilinmeyen kural anahtarı: {k}"));
        }
        let status = match r.status.as_deref() {
            None => RuleStatus::Unconfirmed,
            Some(s) => RuleStatus::parse(s).ok_or_else(|| format!("{k}: geçersiz status '{s}'"))?,
        };
        let source = r.source.unwrap_or_else(|| "manual".into());
        if !["manual", "partner_message", "user_confirmation"].contains(&source.as_str()) {
            return Err(format!("{k}: geçersiz source '{source}'"));
        }
        let value = r.value.map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
        if status == RuleStatus::Confirmed && value.is_none() {
            return Err(format!("{k}: 'confirmed' durumundaki kuralın değeri boş olamaz"));
        }
        out.push(Rule {
            key: k,
            value,
            status,
            source,
            confirmed_at: r.confirmed_at.filter(|s| !s.trim().is_empty()),
            note: r.note.unwrap_or_default(),
        });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn confirmed(k: &str, v: &str) -> Rule {
        Rule {
            key: k.into(),
            value: Some(v.into()),
            status: RuleStatus::Confirmed,
            source: "user_confirmation".into(),
            confirmed_at: None,
            note: String::new(),
        }
    }

    #[test]
    fn unconfirmed_defaults_block_delivery() {
        let rs = RuleSet::from_vec(vec![]);
        let g = delivery_gates(&rs);
        assert!(g.iter().any(|x| x.blocking && x.rule == "media_reference_format"));
        assert!(g.iter().any(|x| x.blocking && x.rule == "release_folder"));
        assert!(!redelivery_allowed(&rs));
    }

    #[test]
    fn value_present_but_unconfirmed_is_not_used() {
        let mut r = confirmed("release_folder", "{upc}");
        r.status = RuleStatus::Unconfirmed;
        let rs = RuleSet::from_vec(vec![r]);
        assert_eq!(rs.value("release_folder"), None);
    }

    #[test]
    fn marker_not_applicable_does_not_block() {
        let mut v: Vec<Rule> = vec![
            confirmed("release_folder", "{upc}"),
            confirmed("asset_naming", "track_{nnn}.wav;image.jpg"),
            confirmed("media_reference_format", "{file}"),
            confirmed("excel_filename", "{upc}.xlsx"),
            confirmed("excel_submission_method", "sftp"),
            confirmed("excel_remote_path", "{release_folder}"),
            confirmed("import_trigger", "automatic"),
        ];
        let mut na = confirmed("completion_marker", "");
        na.status = RuleStatus::NotApplicable;
        na.value = None;
        v.push(na);
        let rs = RuleSet::from_vec(v);
        assert!(delivery_gates(&rs).iter().all(|g| !g.blocking), "{:?}", delivery_gates(&rs));
    }

    #[test]
    fn parse_toml() {
        let t = r#"
[profile]
x = 1
[rules.release_folder]
value = "{upc}"
status = "confirmed"
source = "user_confirmation"
confirmed_at = "2026-12-01"
note = ""
[rules.completion_marker]
value = ""
status = "not_applicable"
"#;
        let v = parse_rules_toml(t).unwrap();
        assert_eq!(v.len(), 2);
        assert!(parse_rules_toml("[rules.nope]\nvalue='x'").is_err());
        assert!(parse_rules_toml("[rules.release_folder]\nstatus='confirmed'").is_err());
    }

    #[test]
    fn fingerprint_changes_with_rules() {
        let a = RuleSet::from_vec(vec![]).fingerprint();
        let b = RuleSet::from_vec(vec![confirmed("release_folder", "{upc}")]).fingerprint();
        assert_ne!(a, b);
    }
}
