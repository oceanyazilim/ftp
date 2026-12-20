//! Gizlilik ve güvenlik sınırı testleri (statik): ürün çalışırken beklenmeyen ağ isteği
//! yapabilecek bileşen yok, frontend'e geniş yetki verilmemiş, CSP dışarıya kapalı.

use std::path::{Path, PathBuf};

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("..")
}

fn files(dir: &Path, exts: &[&str], out: &mut Vec<PathBuf>) {
    for e in std::fs::read_dir(dir).unwrap() {
        let p = e.unwrap().path();
        if p.is_dir() {
            let n = p.file_name().unwrap().to_string_lossy().to_string();
            if n != "node_modules" && n != "target" && n != "gen" {
                files(&p, exts, out);
            }
        } else if exts.iter().any(|x| p.extension().map(|e| e == *x).unwrap_or(false)) {
            out.push(p);
        }
    }
}

#[test]
fn no_network_clients_or_telemetry_in_dependencies() {
    let cargo = std::fs::read_to_string(root().join("src-tauri/Cargo.toml")).unwrap();
    for bad in ["reqwest", "ureq", "hyper", "tauri-plugin-updater", "tauri-plugin-http", "sentry", "tauri-plugin-shell", "tauri-plugin-fs", "analytics", "telemetry"] {
        assert!(!cargo.contains(bad), "Cargo.toml '{bad}' içermemeli");
    }
    let pkg = std::fs::read_to_string(root().join("package.json")).unwrap();
    for bad in ["plugin-updater", "plugin-http", "plugin-shell", "plugin-fs", "sentry", "analytics", "posthog", "mixpanel", "axios"] {
        assert!(!pkg.contains(bad), "package.json '{bad}' içermemeli");
    }
}

#[test]
fn frontend_makes_no_direct_network_calls() {
    let mut v = Vec::new();
    files(&root().join("src"), &["ts", "tsx"], &mut v);
    assert!(!v.is_empty());
    for f in v {
        let s = std::fs::read_to_string(&f).unwrap();
        for bad in ["fetch(", "XMLHttpRequest", "WebSocket", "navigator.sendBeacon", "http://", "https://", "dangerouslySetInnerHTML", "eval("] {
            assert!(!s.contains(bad), "{} '{bad}' içermemeli", f.display());
        }
    }
}

#[test]
fn backend_has_no_http_urls_or_outbound_clients() {
    let mut v = Vec::new();
    files(&root().join("src-tauri/src"), &["rs"], &mut v);
    for f in v {
        let s = std::fs::read_to_string(&f).unwrap();
        for bad in ["TcpStream::connect", "reqwest", "https://", "UdpSocket"] {
            assert!(!s.contains(bad), "{} '{bad}' içermemeli", f.display());
        }
    }
}

#[test]
fn capabilities_are_minimal_and_csp_is_strict() {
    let cap = std::fs::read_to_string(root().join("src-tauri/capabilities/default.json")).unwrap();
    for bad in ["fs:", "shell:", "http:", "dialog:", "opener:", "process:", "core:default"] {
        assert!(!cap.contains(bad), "capability '{bad}' vermemeli");
    }
    let conf: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(root().join("src-tauri/tauri.conf.json")).unwrap()).unwrap();
    let csp = &conf["app"]["security"]["csp"];
    assert_eq!(csp["default-src"], "'self'");
    assert_eq!(csp["script-src"], "'self'");
    assert_eq!(csp["connect-src"], "ipc: http://ipc.localhost");
    assert_eq!(csp["object-src"], "'none'");
    assert!(conf["plugins"].get("updater").is_none());
    assert_eq!(conf["app"]["withGlobalTauri"], false);
}

#[test]
fn gitignore_excludes_secrets() {
    let g = std::fs::read_to_string(root().join(".gitignore")).unwrap();
    for must in [".env.*", "*.dat", "partner-rules.toml"] {
        assert!(g.lines().any(|l| l.trim() == must), ".gitignore '{must}' içermeli");
    }
}

#[test]
fn bundle_does_not_include_local_config_or_keys() {
    let conf = std::fs::read_to_string(root().join("src-tauri/tauri.conf.json")).unwrap();
    for bad in [".env", ".dat", "partner-rules", "resources"] {
        assert!(!conf.contains(bad), "tauri.conf.json paketlemeye '{bad}' eklememeli");
    }
}
