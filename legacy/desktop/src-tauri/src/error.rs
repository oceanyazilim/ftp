use serde::Serialize;

/// Frontend'e dönen hata. `code` makine tarafından okunur (i18n anahtarı),
/// `message` her zaman `redact` edilmiştir.
#[derive(Debug, Clone, Serialize, thiserror::Error)]
#[error("{code}: {message}")]
pub struct AppError {
    pub code: String,
    pub message: String,
}

impl AppError {
    pub fn new(code: &str, message: impl AsRef<str>) -> Self {
        AppError {
            code: code.to_string(),
            message: crate::redact::redact(message.as_ref()),
        }
    }
}

pub type AppResult<T> = Result<T, AppError>;

impl From<rusqlite::Error> for AppError {
    fn from(e: rusqlite::Error) -> Self {
        AppError::new("db", format!("Veritabanı hatası: {e}"))
    }
}
impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        let code = match e.kind() {
            std::io::ErrorKind::NotFound => "io_not_found",
            std::io::ErrorKind::PermissionDenied => "io_permission",
            _ if is_disk_full(&e) => "disk_full",
            _ => "io",
        };
        AppError::new(code, format!("Dosya hatası: {e}"))
    }
}
impl From<serde_json::Error> for AppError {
    fn from(e: serde_json::Error) -> Self {
        AppError::new("json", format!("Veri biçimi hatası: {e}"))
    }
}
impl From<rust_xlsxwriter::XlsxError> for AppError {
    fn from(e: rust_xlsxwriter::XlsxError) -> Self {
        AppError::new("excel", format!("Excel üretim hatası: {e}"))
    }
}
impl From<image::ImageError> for AppError {
    fn from(e: image::ImageError) -> Self {
        AppError::new("image", format!("Görsel işlenemedi: {e}"))
    }
}
impl From<zip::result::ZipError> for AppError {
    fn from(e: zip::result::ZipError) -> Self {
        AppError::new("zip", format!("Arşiv hatası: {e}"))
    }
}
impl From<tauri::Error> for AppError {
    fn from(e: tauri::Error) -> Self {
        AppError::new("tauri", e.to_string())
    }
}

pub fn is_disk_full(e: &std::io::Error) -> bool {
    // Windows: ERROR_DISK_FULL (112), ERROR_HANDLE_DISK_FULL (39); Unix: ENOSPC (28)
    matches!(e.raw_os_error(), Some(112) | Some(39)) || (cfg!(unix) && e.raw_os_error() == Some(28))
        || e.kind() == std::io::ErrorKind::StorageFull
}
