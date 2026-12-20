import { describe, expect, it } from "vitest";
import {
  cleanNames, errorCount, GENRES, isCountry, isGenre, isValidIsrc, joinNames, normalizeIsrc, normalizeTerritories, normalizeUpc,
  upcCheckDigitOk, validateMetadata, ZVONKO_STORES,
} from "@ocean/metadata";
import { release, track } from "../fixtures";

const codes = (v: { code: string }[]) => v.map((i) => i.code);

describe("identifiers (ported from model.rs)", () => {
  it("keeps UPC leading zeros and validates check digit", () => {
    expect(normalizeUpc(" 0012-3456 7890 5 ")).toBe("0012345678905");
    expect(upcCheckDigitOk("036000291452")).toBe(true);
    expect(upcCheckDigitOk("4650062368356")).toBe(true);
    expect(upcCheckDigitOk("4650062368357")).toBe(false);
    expect(upcCheckDigitOk("0000000000000")).toBe(true);
  });
  it("normalizes and validates ISRC", () => {
    expect(normalizeIsrc("tr-a1b-24-00001")).toBe("TRA1B2400001");
    expect(isValidIsrc("US6R21227326")).toBe(true);
    expect(isValidIsrc("US6R2122732")).toBe(false);
    expect(isValidIsrc("1S6R21227326")).toBe(false);
    expect(isValidIsrc("US6R2122732X")).toBe(false);
  });
  it("joins names with semicolons, keeps Unicode", () => {
    expect(joinNames([" Ayşe  Yılmaz ", "", "Иван Петров", "Ayşe Yılmaz"])).toBe("Ayşe Yılmaz;Иван Петров");
    expect(cleanNames(["宇多田 ヒカル"])).toEqual(["宇多田 ヒカル"]);
  });
  it("normalizes territories", () => {
    expect(normalizeTerritories(["tr; ru,de", "TR"])).toEqual(["TR", "RU", "DE"]);
  });
});

describe("reference lists", () => {
  it("genre list is copied from the partner manual without duplicates", () => {
    expect(isGenre("Electronic")).toBe(true);
    expect(isGenre("Jungle/Drum'n'bass")).toBe(true);
    expect(isGenre("Axé")).toBe(true);
    expect(isGenre("electronic")).toBe(false);
    expect(new Set(GENRES).size).toBe(GENRES.length);
  });
  it("countries", () => {
    expect(isCountry("TR")).toBe(true);
    expect(isCountry("WW")).toBe(false);
    expect(isCountry("XX")).toBe(false);
  });
  it("contains the 55 Zvonko Digital stores", () => {
    expect(ZVONKO_STORES).toHaveLength(55);
    expect(new Set(ZVONKO_STORES).size).toBe(55);
    expect(ZVONKO_STORES).toContain("Yandex Music");
  });
});

describe("generic metadata validation", () => {
  it("valid release has no errors", () => {
    const v = validateMetadata(release());
    expect(errorCount(v), JSON.stringify(v)).toBe(0);
  });
  it("detects invalid UPC and date", () => {
    const v = validateMetadata(release({ upc: "123", originalReleaseDate: "2026-02-30" }));
    expect(codes(v)).toContain("upc_format");
    expect(codes(v)).toContain("date_format");
    expect(codes(validateMetadata(release({ upc: "4650062368357" })))).toContain("upc_checksum");
  });
  it("territory rules — worldwide is never assumed", () => {
    expect(codes(validateMetadata(release({ territories: [] })))).toContain("territories_required");
    expect(codes(validateMetadata(release({ territories: ["WW", "TR"] })))).toContain("territories_ww_mixed");
    expect(codes(validateMetadata(release({ territories: ["TR", "XX"] })))).toContain("territory_invalid");
    expect(errorCount(validateMetadata(release({ territories: ["TR", "RU"] })))).toBe(0);
  });
  it("identifies track and field for duplicate ISRC", () => {
    const v = validateMetadata(release({ tracks: [track("t1", 1), track("t2", 2)] }));
    const dup = v.find((i) => i.code === "isrc_duplicate")!;
    expect(dup.trackId).toBe("t2");
    expect(dup.field).toBe("tracks.isrc");
    expect(dup.level).toBe("track");
  });
  it("producer is never treated as composer", () => {
    const v = validateMetadata(release({ tracks: [track("t1", 1, { composers: [], producers: ["Prodüktör"] })] }));
    expect(codes(v)).toContain("composer_required");
    expect(codes(v)).toContain("producer_not_composer");
  });
  it("missing audio and artwork are errors", () => {
    const v = validateMetadata(release({ artwork: null, tracks: [track("t1", 1, { audio: null })] }));
    expect(codes(v)).toContain("artwork_required");
    expect(codes(v)).toContain("audio_required");
  });
  it("semicolons in names are rejected", () => {
    expect(codes(validateMetadata(release({ tracks: [track("t1", 1, { primaryArtists: ["A;B"] })] })))).toContain("semicolon_in_name");
  });
});
