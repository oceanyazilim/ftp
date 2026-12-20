//! Ocean Delivery — yerel Excel + SFTP teslimat uygulaması.
//!
//! Ağ erişimi YALNIZCA kullanıcının başlattığı SFTP işlemlerinde yapılır
//! (bağlantı testi, teslimat). Telemetri, güncelleme kontrolü, analiz yoktur.

pub mod backup;
pub mod commands;
pub mod config;
pub mod creds;
pub mod db;
pub mod error;
pub mod excel;
pub mod media;
pub mod model;
pub mod naming;
pub mod package;
pub mod redact;
pub mod reference;
pub mod rules;
pub mod sftp;
pub mod transfer;
pub mod validate;

use commands::AppState;
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager};

struct TauriEvents(tauri::AppHandle);

impl transfer::Events for TauriEvents {
    fn progress(&self, p: &transfer::Progress) {
        let _ = self.0.emit("transfer-progress", p);
    }
    fn changed(&self, id: &str) {
        let _ = self.0.emit("delivery-changed", id);
    }
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            let config_dir = app.path().app_config_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            std::fs::create_dir_all(&config_dir)?;
            let db_path = data_dir.join("catalog.sqlite");
            let conn = db::open(&db_path).map_err(|e| e.message)?;
            let n = db::recover_interrupted(&conn).map_err(|e| e.message)?;
            if n > 0 {
                eprintln!("{n} yarım kalmış aktarım duraklatıldı");
            }
            let creds = Arc::new(creds::CredStore::new(Box::new(creds::KeyringStore)));

            // Aktarım yöneticisi kendi bağlantılarını açar; credential'ları her denemede okur.
            let handle = app.handle().clone();
            let db_path2 = db_path.clone();
            let creds2 = creds.clone();
            let db_path3 = db_path.clone();
            let db_path4 = db_path.clone();
            let transfers = transfer::TransferManager::new(transfer::Ctx {
                db_path: db_path.clone(),
                events: Arc::new(TauriEvents(handle)),
                conn_params: Arc::new(move || {
                    let c = Mutex::new(db::open(&db_path2)?);
                    commands::build_conn_params(&c, &creds2)
                }),
                rules: Arc::new(move || Ok(rules::RuleSet::from_vec(db::load_rules(&db::open(&db_path3)?)?))),
                max_retries: Arc::new(move || {
                    db::open(&db_path4)
                        .ok()
                        .and_then(|c| db::get_setting(&c, "max_retries").ok().flatten())
                        .and_then(|v| v.parse().ok())
                        .unwrap_or(3u32)
                        .min(10)
                }),
                backoff_base: std::time::Duration::from_secs(5),
            });
            transfers.start();

            let state = AppState {
                db: Mutex::new(conn),
                db_path,
                data_dir,
                config_dir,
                creds,
                transfers,
                env_file: Mutex::new(None),
                env_expected_fp: Mutex::new(None),
                pending_host_key: Mutex::new(None),
                artwork_cache: Mutex::new(Default::default()),
            };
            if let Err(e) = commands::load_env_file(&state, false) {
                eprintln!(".env.local okunamadı: {}", e.message);
            }
            if let Err(e) = commands::import_rules_if_empty(&state) {
                eprintln!("partner-rules.toml okunamadı: {}", e.message);
            }
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::reference_lists,
            commands::list_releases,
            commands::get_release,
            commands::save_release,
            commands::delete_release,
            commands::pick_wav_files,
            commands::pick_artwork,
            commands::probe_wav,
            commands::probe_artwork,
            commands::convert_artwork,
            commands::validate_release,
            commands::delivery_preview,
            commands::prepare_delivery,
            commands::enqueue_delivery,
            commands::pause_delivery,
            commands::cancel_delivery,
            commands::list_deliveries,
            commands::delivery_events,
            commands::set_partner_result,
            commands::save_delivery_excel,
            commands::get_settings,
            commands::save_settings,
            commands::pick_key_file,
            commands::clear_key_file,
            commands::set_secret,
            commands::clear_secret,
            commands::move_env_secrets,
            commands::reload_env_file,
            commands::test_connection,
            commands::trust_host_key,
            commands::forget_host_key,
            commands::get_rules,
            commands::save_rule,
            commands::import_rules_file,
            commands::backup_create,
            commands::backup_restore,
            commands::diagnostics_export,
        ])
        .run(tauri::generate_context!())
        .expect("Ocean Delivery başlatılamadı");
}
