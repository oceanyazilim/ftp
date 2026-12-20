//! Medya inceleme: WAV başlığı (akış halinde, dosya belleğe alınmaz) ve kapak görseli.
//! Kaynak dosyalar hiçbir zaman değiştirilmez; dönüştürmeler ayrı kopyaya yazılır.

use crate::error::{AppError, AppResult};
use serde::Serialize;
use std::fs::File;
use std::io::{BufReader, Read, Seek, SeekFrom, Write};
use std::path::Path;

pub const ARTWORK_PX: u32 = 1400;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WavInfo {
    pub size_bytes: u64,
    pub sample_rate: u32,
    pub bits_per_sample: u16,
    pub channels: u16,
    /// 1 = PCM, 3 = IEEE float, 0xFFFE = extensible (alt biçim aşağıda)
    pub format_tag: u16,
    pub format_name: String,
    pub duration_secs: f64,
    pub data_bytes: u64,
}

fn rd_u16(b: &[u8]) -> u16 {
    u16::from_le_bytes([b[0], b[1]])
}
fn rd_u32(b: &[u8]) -> u32 {
    u32::from_le_bytes([b[0], b[1], b[2], b[3]])
}

/// WAV/RF64 dosyasını uzantıya bakmadan başlığından inceler.
pub fn probe_wav(path: &Path) -> AppResult<WavInfo> {
    let f = File::open(path)?;
    let size = f.metadata()?.len();
    let mut r = BufReader::new(f);
    let mut hdr = [0u8; 12];
    r.read_exact(&mut hdr).map_err(|_| AppError::new("wav_invalid", "Dosya WAV olamayacak kadar kısa."))?;
    let is_rf64 = &hdr[0..4] == b"RF64";
    if !(&hdr[0..4] == b"RIFF" || is_rf64) || &hdr[8..12] != b"WAVE" {
        return Err(AppError::new("wav_invalid", "Dosya başlığı RIFF/WAVE değil; geçerli bir WAV dosyası değil."));
    }
    let mut fmt: Option<(u16, u16, u32, u16, u16)> = None; // tag, ch, rate, block_align, bits
    let mut ds64_data: Option<u64> = None;
    let mut data: Option<(u64, u64)> = None; // offset, size
    let mut pos: u64 = 12;
    while pos + 8 <= size {
        let mut ch = [0u8; 8];
        r.seek(SeekFrom::Start(pos))?;
        if r.read_exact(&mut ch).is_err() {
            break;
        }
        let id = &ch[0..4];
        let mut len = rd_u32(&ch[4..8]) as u64;
        let body = pos + 8;
        match id {
            b"ds64" if is_rf64 => {
                let mut b = [0u8; 28];
                r.read_exact(&mut b).map_err(|_| AppError::new("wav_invalid", "RF64 ds64 bölümü okunamadı."))?;
                ds64_data = Some(u64::from_le_bytes(b[8..16].try_into().unwrap()));
            }
            b"fmt " => {
                if len < 16 {
                    return Err(AppError::new("wav_invalid", "WAV 'fmt' bölümü bozuk."));
                }
                let mut b = vec![0u8; len.min(40) as usize];
                r.read_exact(&mut b).map_err(|_| AppError::new("wav_invalid", "WAV 'fmt' bölümü okunamadı."))?;
                let mut tag = rd_u16(&b[0..2]);
                if tag == 0xFFFE && b.len() >= 26 {
                    // WAVE_FORMAT_EXTENSIBLE: gerçek biçim alt biçim GUID'inin ilk 2 baytında
                    tag = rd_u16(&b[24..26]);
                }
                fmt = Some((tag, rd_u16(&b[2..4]), rd_u32(&b[4..8]), rd_u16(&b[12..14]), rd_u16(&b[14..16])));
            }
            b"data" => {
                if is_rf64 && len == 0xFFFF_FFFF {
                    len = ds64_data.ok_or_else(|| AppError::new("wav_invalid", "RF64 veri boyutu bulunamadı."))?;
                }
                data = Some((body, len));
                if fmt.is_some() {
                    break;
                }
            }
            _ => {}
        }
        pos = body + len + (len & 1);
    }
    let (tag, channels, sample_rate, block_align, bits) =
        fmt.ok_or_else(|| AppError::new("wav_invalid", "WAV 'fmt' bölümü bulunamadı."))?;
    let (doff, dlen) = data.ok_or_else(|| AppError::new("wav_invalid", "WAV 'data' bölümü bulunamadı."))?;
    if channels == 0 || sample_rate == 0 || bits == 0 || block_align == 0 {
        return Err(AppError::new("wav_invalid", "WAV biçim bilgileri geçersiz (kanal/örnekleme/bit derinliği sıfır)."));
    }
    if doff + dlen > size {
        return Err(AppError::new(
            "wav_truncated",
            format!("WAV dosyası eksik: başlık {} bayt ses verisi bildiriyor, dosyada {} bayt var.", dlen, size.saturating_sub(doff)),
        ));
    }
    if dlen == 0 {
        return Err(AppError::new("wav_invalid", "WAV dosyasında ses verisi yok."));
    }
    let format_name = match tag {
        1 => "PCM",
        3 => "IEEE float",
        _ => "Diğer/sıkıştırılmış",
    }
    .to_string();
    Ok(WavInfo {
        size_bytes: size,
        sample_rate,
        bits_per_sample: bits,
        channels,
        format_tag: tag,
        format_name,
        duration_secs: dlen as f64 / (block_align as f64 * sample_rate as f64),
        data_bytes: dlen,
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtworkInfo {
    pub width: u32,
    pub height: u32,
    pub format: String,
    pub size_bytes: u64,
    pub has_alpha: bool,
    pub exif_orientation: u16,
    pub is_square: bool,
    /// Kaynak dosya doğrudan (yalnız metadata temizlenerek) teslim edilebilir mi.
    pub deliverable_as_is: bool,
    pub problems: Vec<String>,
    pub thumbnail: String,
}

pub fn probe_artwork(path: &Path) -> AppResult<ArtworkInfo> {
    let size = std::fs::metadata(path)?.len();
    let reader = image::ImageReader::open(path)?.with_guessed_format()?;
    let fmt = reader.format().ok_or_else(|| AppError::new("image_format", "Görsel biçimi tanınamadı."))?;
    let img = reader.decode()?;
    let (w, h) = (img.width(), img.height());
    let has_alpha = img.color().has_alpha();
    let is_jpeg = fmt == image::ImageFormat::Jpeg;
    let orientation = if is_jpeg { jpeg_exif_orientation(path).unwrap_or(1) } else { 1 };
    let mut problems = Vec::new();
    if !is_jpeg {
        problems.push(format!("Biçim {:?}; teslimat için JPG gerekli.", fmt));
    }
    if w != h {
        problems.push(format!("Görsel kare değil ({w}×{h}). Otomatik kırpma/esnetme yapılmaz; kare bir görsel seçin."));
    } else if w != ARTWORK_PX {
        problems.push(format!("Boyut {w}×{h}; teslimat için {ARTWORK_PX}×{ARTWORK_PX} gerekli."));
    }
    if w < ARTWORK_PX && w == h {
        problems.push("Küçük görselin büyütülmesi kaliteyi artırmaz; mümkünse daha büyük kaynak kullanın.".into());
    }
    if has_alpha {
        problems.push("Görselde şeffaflık var; dönüştürmede arka plan rengi seçmeniz gerekir.".into());
    }
    if orientation != 1 {
        problems.push("EXIF yön bilgisi var; doğru görünüm için dönüştürülmüş kopya gerekir.".into());
    }
    let deliverable = is_jpeg && w == ARTWORK_PX && h == ARTWORK_PX && orientation == 1;
    Ok(ArtworkInfo {
        width: w,
        height: h,
        format: format!("{:?}", fmt).to_uppercase(),
        size_bytes: size,
        has_alpha,
        exif_orientation: orientation,
        is_square: w == h,
        deliverable_as_is: deliverable,
        problems,
        thumbnail: thumbnail_data_url(&img, 320)?,
    })
}

pub fn thumbnail_data_url(img: &image::DynamicImage, max: u32) -> AppResult<String> {
    use base64::Engine;
    let t = img.thumbnail(max, max).to_rgb8();
    let mut buf = Vec::new();
    let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, 80);
    enc.encode_image(&t)?;
    Ok(format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(buf)))
}

pub fn thumbnail_for_path(path: &Path, max: u32) -> AppResult<String> {
    let img = image::ImageReader::open(path)?.with_guessed_format()?.decode()?;
    thumbnail_data_url(&img, max)
}

/// Kare görseli 1400×1400 JPG kopyasına dönüştürür. Kaynak dokunulmaz.
/// Kare olmayan görsel reddedilir. Şeffaf görselde arka plan zorunludur.
pub fn convert_artwork(src: &Path, dst: &Path, background: Option<[u8; 3]>) -> AppResult<()> {
    let reader = image::ImageReader::open(src)?.with_guessed_format()?;
    let fmt = reader.format();
    let mut img = reader.decode()?;
    if fmt == Some(image::ImageFormat::Jpeg) {
        match jpeg_exif_orientation(src).unwrap_or(1) {
            2 => img = img.fliph(),
            3 => img = img.rotate180(),
            4 => img = img.flipv(),
            5 => img = img.rotate90().fliph(),
            6 => img = img.rotate90(),
            7 => img = img.rotate270().fliph(),
            8 => img = img.rotate270(),
            _ => {}
        }
    }
    if img.width() != img.height() {
        return Err(AppError::new("artwork_not_square", "Görsel kare değil; otomatik kırpma veya esnetme yapılmaz."));
    }
    let rgb = if img.color().has_alpha() {
        let bg = background.ok_or_else(|| AppError::new("artwork_bg_required", "Şeffaf görsel için arka plan rengi seçin."))?;
        let rgba = img.to_rgba8();
        let mut out = image::RgbImage::new(rgba.width(), rgba.height());
        for (x, y, p) in rgba.enumerate_pixels() {
            let a = p[3] as u32;
            let mix = |c: u8, b: u8| ((c as u32 * a + b as u32 * (255 - a)) / 255) as u8;
            out.put_pixel(x, y, image::Rgb([mix(p[0], bg[0]), mix(p[1], bg[1]), mix(p[2], bg[2])]));
        }
        image::DynamicImage::ImageRgb8(out)
    } else {
        image::DynamicImage::ImageRgb8(img.to_rgb8())
    };
    let resized = if rgb.width() == ARTWORK_PX {
        rgb
    } else {
        rgb.resize_exact(ARTWORK_PX, ARTWORK_PX, image::imageops::FilterType::Lanczos3)
    };
    if let Some(dir) = dst.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = dst.with_extension("jpg.tmp");
    {
        let mut f = std::io::BufWriter::new(File::create(&tmp)?);
        let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut f, 92);
        enc.encode_image(&resized.to_rgb8())?;
        f.flush()?;
    }
    std::fs::rename(&tmp, dst)?;
    Ok(())
}

/// JPEG'i yeniden kodlamadan EXIF/XMP (APP1), IPTC (APP13) ve yorumları (COM) çıkararak kopyalar.
/// JFIF (APP0), ICC profili (APP2) ve Adobe (APP14) korunur.
pub fn copy_jpeg_strip_metadata(src: &Path, dst: &Path) -> AppResult<()> {
    let data = std::fs::read(src)?; // kapak dosyaları küçüktür (birkaç MB)
    let out = strip_jpeg_metadata(&data)?;
    let mut f = File::create(dst)?;
    f.write_all(&out)?;
    f.sync_all()?;
    Ok(())
}

pub fn strip_jpeg_metadata(data: &[u8]) -> AppResult<Vec<u8>> {
    let bad = || AppError::new("jpeg_invalid", "JPEG yapısı okunamadı.");
    if data.len() < 4 || data[0] != 0xFF || data[1] != 0xD8 {
        return Err(bad());
    }
    let mut out = Vec::with_capacity(data.len());
    out.extend_from_slice(&data[0..2]);
    let mut i = 2;
    loop {
        if i + 4 > data.len() || data[i] != 0xFF {
            return Err(bad());
        }
        let marker = data[i + 1];
        if marker == 0xFF {
            i += 1;
            continue;
        }
        if marker == 0xDA {
            // SOS: kalan tüm veri sıkıştırılmış görüntü
            out.extend_from_slice(&data[i..]);
            return Ok(out);
        }
        let len = u16::from_be_bytes([data[i + 2], data[i + 3]]) as usize;
        if len < 2 || i + 2 + len > data.len() {
            return Err(bad());
        }
        let drop = matches!(marker, 0xE1 | 0xED | 0xFE) || (0xE3..=0xEF).contains(&marker) && marker != 0xEE;
        if !drop {
            out.extend_from_slice(&data[i..i + 2 + len]);
        }
        i += 2 + len;
    }
}

/// JPEG içindeki EXIF Orientation (0x0112) değerini okur.
pub fn jpeg_exif_orientation(path: &Path) -> Option<u16> {
    let mut f = File::open(path).ok()?;
    let mut buf = vec![0u8; 256 * 1024];
    let n = f.read(&mut buf).ok()?;
    let d = &buf[..n];
    let mut i = 2;
    while i + 4 <= d.len() && d[i] == 0xFF {
        let m = d[i + 1];
        let len = u16::from_be_bytes([d[i + 2], d[i + 3]]) as usize;
        if m == 0xDA {
            break;
        }
        if m == 0xE1 && i + 4 + len <= d.len() + 2 && d.get(i + 4..i + 10) == Some(b"Exif\0\0") {
            let t = &d[i + 10..(i + 2 + len).min(d.len())];
            if t.len() < 8 {
                return None;
            }
            let le = &t[0..2] == b"II";
            let u16_ = |b: &[u8]| if le { u16::from_le_bytes([b[0], b[1]]) } else { u16::from_be_bytes([b[0], b[1]]) };
            let u32_ = |b: &[u8]| {
                if le { u32::from_le_bytes([b[0], b[1], b[2], b[3]]) } else { u32::from_be_bytes([b[0], b[1], b[2], b[3]]) }
            };
            let ifd = u32_(&t[4..8]) as usize;
            let cnt = u16_(t.get(ifd..ifd + 2)?) as usize;
            for k in 0..cnt {
                let e = ifd + 2 + k * 12;
                let ent = t.get(e..e + 12)?;
                if u16_(&ent[0..2]) == 0x0112 {
                    return Some(u16_(&ent[8..10]));
                }
            }
            return Some(1);
        }
        i += 2 + len;
    }
    Some(1)
}

#[cfg(test)]
pub mod testutil {
    use std::io::Write;
    use std::path::Path;

    /// Testler için kısa sentetik PCM WAV üretir (sinüs). Gerçek müzik kullanılmaz.
    pub fn write_test_wav(path: &Path, rate: u32, bits: u16, channels: u16, secs: f32) {
        let frames = (rate as f32 * secs) as u32;
        let ba = channels * bits / 8;
        let data_len = frames * ba as u32;
        let mut f = std::fs::File::create(path).unwrap();
        f.write_all(b"RIFF").unwrap();
        f.write_all(&(36 + data_len).to_le_bytes()).unwrap();
        f.write_all(b"WAVEfmt ").unwrap();
        f.write_all(&16u32.to_le_bytes()).unwrap();
        f.write_all(&1u16.to_le_bytes()).unwrap();
        f.write_all(&channels.to_le_bytes()).unwrap();
        f.write_all(&rate.to_le_bytes()).unwrap();
        f.write_all(&(rate * ba as u32).to_le_bytes()).unwrap();
        f.write_all(&ba.to_le_bytes()).unwrap();
        f.write_all(&bits.to_le_bytes()).unwrap();
        f.write_all(b"data").unwrap();
        f.write_all(&data_len.to_le_bytes()).unwrap();
        let mut buf = Vec::with_capacity(data_len as usize);
        for i in 0..frames {
            let v = ((i as f32 * 440.0 * std::f32::consts::TAU / rate as f32).sin() * 8000.0) as i16;
            for _ in 0..channels {
                if bits == 16 {
                    buf.extend_from_slice(&v.to_le_bytes());
                } else {
                    let b = (v as i32) << 8;
                    buf.extend_from_slice(&b.to_le_bytes()[0..(bits / 8) as usize]);
                }
            }
        }
        f.write_all(&buf).unwrap();
    }

    pub fn write_test_image(path: &Path, w: u32, h: u32, alpha: bool) {
        if alpha {
            let img = image::RgbaImage::from_fn(w, h, |x, _| image::Rgba([(x % 255) as u8, 40, 90, 128]));
            img.save(path).unwrap();
        } else {
            let img = image::RgbImage::from_fn(w, h, |x, y| image::Rgb([(x % 255) as u8, (y % 255) as u8, 90]));
            img.save(path).unwrap();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::testutil::*;
    use super::*;

    #[test]
    fn wav_probe_reads_header() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.dat"); // uzantı önemsiz
        write_test_wav(&p, 44100, 16, 2, 0.5);
        let i = probe_wav(&p).unwrap();
        assert_eq!((i.sample_rate, i.bits_per_sample, i.channels), (44100, 16, 2));
        assert!((i.duration_secs - 0.5).abs() < 0.01);
        let p24 = d.path().join("b.wav");
        write_test_wav(&p24, 48000, 24, 1, 0.25);
        let i = probe_wav(&p24).unwrap();
        assert_eq!(i.bits_per_sample, 24);
    }

    #[test]
    fn wav_rejects_fake_and_truncated() {
        let d = tempfile::tempdir().unwrap();
        let fake = d.path().join("fake.wav");
        std::fs::write(&fake, b"ID3\x03 this is an mp3 renamed to wav").unwrap();
        assert_eq!(probe_wav(&fake).unwrap_err().code, "wav_invalid");
        let p = d.path().join("t.wav");
        write_test_wav(&p, 44100, 16, 2, 0.5);
        let data = std::fs::read(&p).unwrap();
        std::fs::write(&p, &data[..data.len() / 2]).unwrap();
        assert_eq!(probe_wav(&p).unwrap_err().code, "wav_truncated");
    }

    #[test]
    fn artwork_conversion_preserves_source() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("cover.png");
        write_test_image(&src, 800, 800, true);
        let before = std::fs::read(&src).unwrap();
        let info = probe_artwork(&src).unwrap();
        assert!(!info.deliverable_as_is && info.has_alpha && info.is_square);
        let dst = d.path().join("out.jpg");
        assert_eq!(convert_artwork(&src, &dst, None).unwrap_err().code, "artwork_bg_required");
        convert_artwork(&src, &dst, Some([0, 0, 0])).unwrap();
        assert_eq!(std::fs::read(&src).unwrap(), before, "kaynak değişmemeli");
        let out = probe_artwork(&dst).unwrap();
        assert!(out.deliverable_as_is, "{:?}", out.problems);
        assert_eq!((out.width, out.height), (1400, 1400));
    }

    #[test]
    fn non_square_is_rejected_not_cropped() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("wide.jpg");
        write_test_image(&src, 1600, 1400, false);
        let info = probe_artwork(&src).unwrap();
        assert!(!info.is_square && !info.deliverable_as_is);
        assert_eq!(convert_artwork(&src, &d.path().join("o.jpg"), None).unwrap_err().code, "artwork_not_square");
    }

    #[test]
    fn jpeg_metadata_stripped() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("c.jpg");
        write_test_image(&src, 1400, 1400, false);
        let mut data = std::fs::read(&src).unwrap();
        // SOI'den sonra sahte EXIF (GPS benzeri) APP1 ve COM ekle
        let mut app1 = vec![0xFF, 0xE1];
        let payload = b"Exif\0\0GPS-SECRET-LOCATION".to_vec();
        app1.extend_from_slice(&((payload.len() + 2) as u16).to_be_bytes());
        app1.extend_from_slice(&payload);
        let mut com = vec![0xFF, 0xFE, 0x00, 0x08];
        com.extend_from_slice(b"owner");
        com.push(0);
        data.splice(2..2, app1.into_iter().chain(com));
        std::fs::write(&src, &data).unwrap();
        let dst = d.path().join("clean.jpg");
        copy_jpeg_strip_metadata(&src, &dst).unwrap();
        let out = std::fs::read(&dst).unwrap();
        assert!(!out.windows(10).any(|w| w == b"GPS-SECRET"));
        assert!(!out.windows(5).any(|w| w == b"owner"));
        let info = probe_artwork(&dst).unwrap();
        assert!(info.deliverable_as_is);
        assert_eq!(std::fs::read(&src).unwrap(), data, "kaynak değişmemeli");
    }
}
