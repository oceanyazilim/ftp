//! Partnerin Excel şablonuna (excel_example_en) birebir uyan dosya üretimi.
//!
//! Şablondan çıkarılan sözleşme:
//! - Sayfalar: "Sheet1" (veri) ve boş "Лист1".
//! - Satır 1 başlıklar, A..Q sütunları, üst satır sabitlenmiş, A1:Q{n} otomatik filtre.
//! - I sütunu: sayısal 1, "0%" biçimi (=%100). 100 yazılmaz (%10000 olur).
//! - L sütunu: Excel tarih seri değeri, "yyyy\-mm\-dd" biçimi.
//! - UPC ve ISRC: metin hücresi ("@" biçimi) — baştaki sıfırlar korunur.
//! - Bütün kullanıcı metinleri `write_string` ile yazılır; formül olarak yorumlanmaz.

use crate::error::{AppError, AppResult};
use crate::model::{join_names, Release};
use rust_xlsxwriter::{ExcelDateTime, Format, FormatAlign, FormatBorder, Workbook};
use serde::Serialize;
use std::path::Path;

pub const HEADERS: [&str; 17] = [
    "UPC",
    "ISRC",
    "Release's artists",
    "Release's name",
    "Track's artists",
    "Track's name",
    "Track\u{2019}s composers",
    "Track\u{2019}s text author",
    "Share of Copyrights in Track (in %)",
    "Available countries",
    "Serial track\u{2019}s number in the Release",
    "Original Release date",
    "Link to the Track\u{2019}s file",
    "Link to the Artwork\u{2019}s file",
    "Genre",
    "Label Name",
    "Internal catalogue code",
];

/// Şablondaki sütun genişlikleri.
const WIDTHS: [f64; 17] = [
    17.33, 16.16, 18.0, 21.16, 19.83, 25.66, 23.16, 28.5, 28.5, 29.33, 19.16, 19.16, 28.0, 20.16, 14.0, 17.16, 12.83,
];

/// Bu partner profilinde hak payı her zaman %100 (Excel değeri 1.0).
pub const COPYRIGHT_SHARE: f64 = 1.0;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ExcelRow {
    pub upc: String,
    pub isrc: String,
    pub release_artists: String,
    pub release_name: String,
    pub track_artists: String,
    pub track_name: String,
    pub composers: String,
    pub lyricists: String,
    pub share: f64,
    pub countries: String,
    pub position: u32,
    pub date: String,
    pub track_link: Option<String>,
    pub artwork_link: Option<String>,
    pub genre: String,
    pub label: String,
    pub catalog: String,
}

/// Medya referansları; `None` ise ilgili kural teyit edilmemiştir.
pub struct LinkResolver<'a> {
    pub template: Option<&'a str>,
    pub host: &'a str,
    pub root: &'a str,
    pub folder: &'a str,
    /// track_id -> teslimat dosya adı
    pub track_file: &'a dyn Fn(&str) -> Option<String>,
    pub artwork_file: &'a str,
}

impl LinkResolver<'_> {
    fn render(&self, file: &str) -> Option<String> {
        let t = self.template?;
        let root = self.root.trim_end_matches('/');
        let path = if self.folder.is_empty() { format!("{root}/{file}") } else { format!("{root}/{}/{file}", self.folder) };
        let out = t
            .replace("{host}", self.host)
            .replace("{root}", root)
            .replace("{folder}", self.folder)
            .replace("{file}", file)
            .replace("{path}", &path);
        if out.contains('{') || out.contains('}') {
            return None;
        }
        Some(out)
    }
}

pub fn validate_link_template(t: &str) -> AppResult<()> {
    let known = ["{host}", "{root}", "{folder}", "{file}", "{path}"];
    let mut rest = t.to_string();
    for k in known {
        rest = rest.replace(k, "");
    }
    if rest.contains('{') || rest.contains('}') {
        return Err(AppError::new("link_template", "Bağlantı şablonunda bilinmeyen değişken var. Kullanılabilir: {host} {root} {folder} {file} {path}"));
    }
    if !t.contains("{file}") && !t.contains("{path}") {
        return Err(AppError::new("link_template", "Bağlantı şablonu {file} veya {path} içermeli."));
    }
    Ok(())
}

pub fn build_rows(r: &Release, links: &LinkResolver) -> Vec<ExcelRow> {
    let countries = r.territories.join(";");
    r.tracks
        .iter()
        .map(|t| ExcelRow {
            upc: r.upc.clone(),
            isrc: t.isrc.clone(),
            release_artists: join_names(&r.artists),
            release_name: r.title.clone(),
            track_artists: join_names(&t.artists),
            track_name: t.title.clone(),
            composers: join_names(&t.composers),
            // Enstrümantal parçada söz yazarı yok.
            lyricists: if t.instrumental { String::new() } else { join_names(&t.lyricists) },
            share: COPYRIGHT_SHARE,
            countries: countries.clone(),
            position: t.position,
            date: r.original_release_date.clone(),
            track_link: (links.track_file)(&t.id).and_then(|f| links.render(&f)),
            artwork_link: links.render(links.artwork_file),
            genre: t.genre.clone(),
            label: r.label.clone(),
            catalog: r.catalog_code.clone(),
        })
        .collect()
}

pub fn rows_complete(rows: &[ExcelRow]) -> bool {
    rows.iter().all(|r| r.track_link.is_some() && r.artwork_link.is_some())
}

/// Nihai Excel'i yazar. Eksik referanslı satır varsa reddeder (yer tutucu içeren
/// dosya teslimat paketi olarak asla üretilmez).
pub fn write_xlsx(rows: &[ExcelRow], path: &Path) -> AppResult<()> {
    if rows.is_empty() {
        return Err(AppError::new("excel_empty", "Excel için en az bir parça gerekli."));
    }
    if !rows_complete(rows) {
        return Err(AppError::new(
            "excel_incomplete",
            "Medya referansları teyit edilmediği için nihai Excel üretilemez.",
        ));
    }
    let mut wb = Workbook::new();
    let border = FormatBorder::Thin;
    let header_a = Format::new()
        .set_bold()
        .set_font_size(14)
        .set_num_format_index(1)
        .set_align(FormatAlign::Left)
        .set_align(FormatAlign::Top)
        .set_text_wrap()
        .set_border(FormatBorder::Medium)
        .set_border_color(0xD5D5D5)
        .set_border_bottom(FormatBorder::None);
    let header = Format::new()
        .set_bold()
        .set_font_size(14)
        .set_align(FormatAlign::Left)
        .set_align(FormatAlign::Top)
        .set_text_wrap()
        .set_border_right(FormatBorder::Medium)
        .set_border_top(FormatBorder::Medium)
        .set_border_color(0xD5D5D5);
    let base = Format::new().set_font_size(14).set_align(FormatAlign::Left).set_align(FormatAlign::Top).set_text_wrap().set_border(border);
    let text = base.clone().set_num_format("@");
    let pct = base.clone().set_num_format_index(9); // şablondaki yerleşik "0%"
    let int = base.clone().set_num_format("0");
    let date = base.clone().set_num_format("yyyy\\-mm\\-dd");

    let ws = wb.add_worksheet();
    ws.set_name("Sheet1")?;
    for (c, w) in WIDTHS.iter().enumerate() {
        ws.set_column_width(c as u16, *w)?;
    }
    ws.set_row_height(0, 60)?;
    for (c, h) in HEADERS.iter().enumerate() {
        ws.write_string_with_format(0, c as u16, *h, if c == 0 { &header_a } else { &header })?;
    }
    for (i, r) in rows.iter().enumerate() {
        let row = (i + 1) as u32;
        let d = ExcelDateTime::parse_from_str(&r.date)
            .map_err(|_| AppError::new("date_format", format!("Tarih okunamadı: {}", r.date)))?;
        let s = |v: &str| v.to_string();
        let cells: [(u16, String); 15] = [
            (0, s(&r.upc)),
            (1, s(&r.isrc)),
            (2, s(&r.release_artists)),
            (3, s(&r.release_name)),
            (4, s(&r.track_artists)),
            (5, s(&r.track_name)),
            (6, s(&r.composers)),
            (7, s(&r.lyricists)),
            (9, s(&r.countries)),
            (12, r.track_link.clone().unwrap_or_default()),
            (13, r.artwork_link.clone().unwrap_or_default()),
            (14, s(&r.genre)),
            (15, s(&r.label)),
            (16, s(&r.catalog)),
            (99, String::new()),
        ];
        for (c, v) in cells.iter().filter(|x| x.0 != 99) {
            if v.is_empty() {
                // boş metin hücresi (ör. enstrümantal söz yazarı) – biçim korunur
                ws.write_blank(row, *c, &text)?;
            } else {
                ws.write_string_with_format(row, *c, v, &text)?;
            }
        }
        ws.write_number_with_format(row, 8, r.share, &pct)?;
        ws.write_number_with_format(row, 10, r.position as f64, &int)?;
        ws.write_datetime_with_format(row, 11, &d, &date)?;
    }
    ws.set_freeze_panes(1, 0)?;
    ws.autofilter(0, 0, rows.len() as u32, 16)?;

    let ws2 = wb.add_worksheet();
    ws2.set_name("Лист1")?;

    let tmp = path.with_extension("xlsx.tmp");
    wb.save(&tmp)?;
    std::fs::rename(&tmp, path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::validate::tests::sample_release;
    use calamine::{open_workbook, Data, Reader, Xlsx};

    fn resolver<'a>(f: &'a dyn Fn(&str) -> Option<String>, t: Option<&'a str>) -> LinkResolver<'a> {
        LinkResolver {
            template: t,
            host: "sftp.example.test",
            root: "/upload",
            folder: "0012345678905",
            track_file: f,
            artwork_file: "image.jpg",
        }
    }

    fn multi_release() -> Release {
        let mut r = sample_release();
        r.upc = "0012345678905".into();
        r.artists = vec!["Various Artists".into()];
        r.territories = vec!["TR".into(), "RU".into(), "AZ".into()];
        r.catalog_code = "ÇĞ-0001".into();
        let mut t2 = r.tracks[0].clone();
        t2.id = "t2".into();
        t2.position = 2;
        t2.isrc = "RUA1B2400002".into();
        t2.title = "=HYPERLINK(\"http://evil\",\"x\")".into();
        t2.artists = vec!["Иван Петров".into(), "Ayşe Yılmaz".into()];
        t2.composers = vec!["@SUM(1+1)".into(), "+cmd".into()];
        t2.instrumental = true;
        t2.lyricists = vec!["Yok Sayılmalı".into()];
        t2.producers = vec!["Gizli Prodüktör".into()];
        r.tracks.push(t2);
        r
    }

    #[test]
    fn excel_roundtrip_matches_template_contract() {
        let r = multi_release();
        let f = |id: &str| Some(if id == "t1" { "track_001.wav".to_string() } else { "track_002.wav".to_string() });
        let rows = build_rows(&r, &resolver(&f, Some("ftp://{host}{root}/{folder}/{file}")));
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("out.xlsx");
        write_xlsx(&rows, &p).unwrap();

        let mut wb: Xlsx<_> = open_workbook(&p).unwrap();
        assert_eq!(wb.sheet_names(), vec!["Sheet1".to_string(), "Лист1".to_string()]);
        let range = wb.worksheet_range("Sheet1").unwrap();
        assert_eq!(range.get_size(), (3, 17), "başlık + 2 parça, 17 sütun");
        for (c, h) in HEADERS.iter().enumerate() {
            assert_eq!(range.get((0, c)), Some(&Data::String(h.to_string())));
        }
        // UPC metin, baştaki sıfırlar korunur
        assert_eq!(range.get((1, 0)), Some(&Data::String("0012345678905".into())));
        assert_eq!(range.get((1, 1)), Some(&Data::String("TRA1B2400001".into())));
        // %100 = sayısal 1
        assert_eq!(range.get((1, 8)), Some(&Data::Float(1.0)));
        assert_eq!(range.get((2, 8)), Some(&Data::Float(1.0)));
        // sıra numarası
        assert_eq!(range.get((1, 10)), Some(&Data::Float(1.0)));
        assert_eq!(range.get((2, 10)), Some(&Data::Float(2.0)));
        // ülkeler noktalı virgül
        assert_eq!(range.get((1, 9)), Some(&Data::String("TR;RU;AZ".into())));
        // Unicode + çoklu sanatçı
        assert_eq!(range.get((2, 4)), Some(&Data::String("Иван Петров;Ayşe Yılmaz".into())));
        assert_eq!(range.get((1, 3)), Some(&Data::String("Gece Yarısı / Полночь".into())));
        // formül enjeksiyonu: metin olarak kalır
        assert_eq!(range.get((2, 5)), Some(&Data::String("=HYPERLINK(\"http://evil\",\"x\")".into())));
        assert_eq!(range.get((2, 6)), Some(&Data::String("@SUM(1+1);+cmd".into())));
        // enstrümantal: söz yazarı boş, prodüktör hiçbir yerde yok
        assert!(matches!(range.get((2, 7)), None | Some(Data::Empty)));
        for row in range.rows() {
            for c in row {
                if let Data::String(s) = c {
                    assert!(!s.contains("Gizli Prodüktör"));
                    assert!(!s.contains("Yok Sayılmalı"));
                }
            }
        }
        // bağlantılar
        assert_eq!(range.get((2, 12)), Some(&Data::String("ftp://sftp.example.test/upload/0012345678905/track_002.wav".into())));
        assert_eq!(range.get((1, 13)), Some(&Data::String("ftp://sftp.example.test/upload/0012345678905/image.jpg".into())));
        // katalog kodu Unicode
        assert_eq!(range.get((1, 16)), Some(&Data::String("ÇĞ-0001".into())));
        // tarih: seri değer, yyyy-mm-dd biçimi
        match range.get((1, 11)) {
            Some(Data::DateTime(dt)) => {
                assert_eq!(dt.as_f64(), 46031.0); // 2026-01-09
            }
            other => panic!("tarih hücresi beklenmiyor: {other:?}"),
        }
        drop(wb);

        // ham XML: formül hücresi yok, biçim kodları şablondaki gibi
        let file = std::fs::File::open(&p).unwrap();
        let mut z = zip::ZipArchive::new(file).unwrap();
        let mut sheet = String::new();
        std::io::Read::read_to_string(&mut z.by_name("xl/worksheets/sheet1.xml").unwrap(), &mut sheet).unwrap();
        assert!(!sheet.contains("<f>"), "formül hücresi olmamalı");
        assert!(sheet.contains("<pane ySplit=\"1\""));
        let mut styles = String::new();
        std::io::Read::read_to_string(&mut z.by_name("xl/styles.xml").unwrap(), &mut styles).unwrap();
        assert!(styles.contains("yyyy\\-mm\\-dd"), "tarih biçimi");
        assert!(styles.contains("numFmtId=\"9\""), "yüzde biçimi (0%)");
    }

    #[test]
    fn single_track_release() {
        let r = sample_release();
        let f = |_: &str| Some("track_001.wav".to_string());
        let rows = build_rows(&r, &resolver(&f, Some("{path}")));
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].track_link.as_deref(), Some("/upload/0012345678905/track_001.wav"));
        let d = tempfile::tempdir().unwrap();
        write_xlsx(&rows, &d.path().join("a.xlsx")).unwrap();
    }

    #[test]
    fn unconfirmed_links_block_final_excel() {
        let r = sample_release();
        let f = |_: &str| Some("track_001.wav".to_string());
        let rows = build_rows(&r, &resolver(&f, None));
        assert!(!rows_complete(&rows));
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.xlsx");
        assert_eq!(write_xlsx(&rows, &p).unwrap_err().code, "excel_incomplete");
        assert!(!p.exists());
    }

    #[test]
    fn link_template_validation() {
        assert!(validate_link_template("ftp://{host}{root}/{folder}/{file}").is_ok());
        assert!(validate_link_template("{path}").is_ok());
        assert!(validate_link_template("{title}/{file}").is_err());
        assert!(validate_link_template("ftp://x/").is_err());
    }
}
