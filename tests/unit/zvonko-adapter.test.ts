import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { zvonkoDigitalAdapter as zv, R, renderSegment, AssetNaming, validateLinkTemplate } from "@ocean/partner-zvonko-digital";
import { isSafeSegment, joinRemote, sanitizeSegment, validateRemoteRoot } from "@ocean/shared";
import type { PackageIo } from "@ocean/partner-adapters";
import { release, rules, track } from "../fixtures";

const target = { host: "sftp.example.test", port: 2222, username: "lost_label", remoteRoot: "/upload" };
const codes = (v: { code: string }[]) => v.map((i) => i.code);

describe("safe naming (ported from naming.rs)", () => {
  it("rejects traversal and reserved names", () => {
    for (const bad of ["..", "../etc", "a/b", "a\\b", "CON", "con.wav", "LPT1.txt", ".hidden", "x.", "", "a..b", "ç.wav", "a b"]) {
      expect(isSafeSegment(bad), bad).toBe(false);
    }
    for (const ok of ["track_001.wav", "image.jpg", "0012345678905", "ABC-1.xlsx", "CONSOLE.txt"]) expect(isSafeSegment(ok), ok).toBe(true);
  });
  it("sanitizes only for file names", () => {
    expect(sanitizeSegment("LL/001 çğ")).toBe("LL_001_cg");
    expect(sanitizeSegment("../../x")).toBe("x");
    expect(sanitizeSegment("nul")).toBe("_nul");
  });
  it("remote root", () => {
    expect(validateRemoteRoot("/upload/")).toBe("/upload");
    expect(() => validateRemoteRoot("upload")).toThrow();
    expect(() => validateRemoteRoot("/upload/../etc")).toThrow();
    expect(joinRemote("/upload", ["0012345678905", "track_001.wav"])).toBe("/upload/0012345678905/track_001.wav");
    expect(() => joinRemote("/upload", ["../x"])).toThrow();
  });
  it("templates and asset naming", () => {
    const ctx = { upc: "0012345678905", catalogNumber: "LL 01/ş" };
    expect(renderSegment("{upc}", ctx)).toBe("0012345678905");
    expect(renderSegment("{upc}.xlsx", ctx)).toBe("0012345678905.xlsx");
    expect(renderSegment("{catalog}", ctx)).toBe("LL_01_s");
    expect(() => renderSegment("{upc}/x", ctx)).toThrow();
    expect(() => renderSegment("{title}", ctx)).toThrow();
    expect(() => renderSegment("{upc}", { upc: "../1", catalogNumber: "" })).toThrow();
    const a = AssetNaming.parse("track_{nnn}.wav;image.jpg");
    expect(a.trackName(12)).toBe("track_012.wav");
    expect(AssetNaming.parse("track_{n}.wav;image.jpg").trackName(3)).toBe("track_3.wav");
    expect(() => AssetNaming.parse("../{n}.wav;image.jpg")).toThrow();
    expect(() => AssetNaming.parse("t.wav;image.jpg")).toThrow();
    expect(() => validateLinkTemplate("{title}/{file}")).toThrow();
    expect(() => validateLinkTemplate("ftp://x/")).toThrow();
  });
});

describe("rule modes", () => {
  it("TEST_ONLY rules are never used for production", () => {
    const prod = rules("PRODUCTION", "TEST_ONLY");
    expect(prod.value(R.RELEASE_FOLDER)).toBeNull();
    const gates = zv.deliveryGates(prod);
    expect(gates.some((g) => g.blocking && g.rule === R.MEDIA_REFERENCE)).toBe(true);
    expect(gates.some((g) => g.blocking && g.rule === R.RELEASE_FOLDER)).toBe(true);
    const test = rules("TEST", "TEST_ONLY");
    expect(test.value(R.RELEASE_FOLDER)).toBe("{upc}");
    expect(zv.deliveryGates(test).filter((g) => g.blocking)).toEqual([]);
  });
  it("partner confirmed rules unblock production", () => {
    expect(zv.deliveryGates(rules("PRODUCTION", "PARTNER_CONFIRMED")).filter((g) => g.blocking)).toEqual([]);
  });
  it("unconfirmed values are never used", () => {
    expect(rules("TEST", "UNCONFIRMED").value(R.RELEASE_FOLDER)).toBeNull();
  });
  it("redelivery blocked until confirmed", () => {
    expect(zv.redeliveryAllowed(rules("PRODUCTION", "PARTNER_CONFIRMED")).allowed).toBe(false);
    const rs = rules("PRODUCTION", "PARTNER_CONFIRMED", { [R.REDELIVERY]: { value: "overwrite allowed", status: "PARTNER_CONFIRMED" } });
    expect(zv.redeliveryAllowed(rs)).toMatchObject({ allowed: true, overwrite: true });
  });
  it("fingerprint changes with rules and mode", () => {
    const a = rules("PRODUCTION", "PARTNER_CONFIRMED").fingerprint();
    const b = rules("PRODUCTION", "PARTNER_CONFIRMED", { [R.RELEASE_FOLDER]: { value: "{catalog}", status: "PARTNER_CONFIRMED" } }).fingerprint();
    const c = rules("TEST", "PARTNER_CONFIRMED").fingerprint();
    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
  });
  it("store restrictions block delivery until the method is confirmed", () => {
    const r = release({ restrictions: [{ kind: "STORE_EXCLUDE", value: "TikTok", note: "" }] });
    expect(zv.deliveryGates(rules("PRODUCTION", "PARTNER_CONFIRMED"), r).some((g) => g.blocking && g.rule === R.STORE_RESTRICTIONS)).toBe(true);
  });
});

describe("partner validation (ported from validate.rs)", () => {
  const ctx = { rules: rules("PRODUCTION", "PARTNER_CONFIRMED"), mode: "PRODUCTION" as const, target };
  it("valid release passes", async () => {
    const v = await zv.validateRelease(release(), ctx);
    expect(v.errorCount, JSON.stringify(v.issues)).toBe(0);
  });
  it("instrumental track needs no lyricist", async () => {
    const noLyr = release({ tracks: [track("t1", 1, { lyricists: [] })] });
    expect(codes((await zv.validateRelease(noLyr, ctx)).issues)).toContain("lyricist_required");
    const instr = release({ tracks: [track("t1", 1, { lyricists: [], instrumental: true })] });
    expect((await zv.validateRelease(instr, ctx)).errorCount).toBe(0);
  });
  it("catalog number length counts characters, not bytes", async () => {
    expect((await zv.validateRelease(release({ catalogNumber: "ÇĞŞİÖÜçğşı" }), ctx)).errorCount).toBe(0);
    expect(codes((await zv.validateRelease(release({ catalogNumber: "ABCDEFGHIJK" }), ctx)).issues)).toContain("catalog_too_long");
  });
  it("artwork must be 1400×1400 JPG", async () => {
    const r = release({ artwork: { ...release().artwork!, width: 1000, height: 1000, format: "png" } });
    const c = codes((await zv.validateRelease(r, ctx)).issues);
    expect(c).toContain("artwork_dimensions");
    expect(c).toContain("artwork_format");
  });
  it("genre must be in the partner list", async () => {
    const r = release({ tracks: [track("t1", 1, { genre: "Hyperpop2077" })] });
    expect(codes((await zv.validateRelease(r, ctx)).issues)).toContain("genre_invalid");
  });
  it("audio must be WAV", async () => {
    const r = release({ tracks: [track("t1", 1, { audio: { ...track("t1", 1).audio!, container: "mp3" } })] });
    expect(codes((await zv.validateRelease(r, ctx)).issues)).toContain("audio_not_wav");
  });
});

describe("delivery plan + package (ported from package.rs)", () => {
  it("plans folder, names, links and upload order (Excel last)", () => {
    const r = release({ upc: "0012345678905", tracks: [track("t1", 1), track("t2", 2, { isrc: "RUA1B2400002", instrumental: true, lyricists: ["Yok"], producers: ["Gizli Prodüktör"] })] });
    const plan = zv.planDelivery(r, { rules: rules("PRODUCTION", "PARTNER_CONFIRMED"), mode: "PRODUCTION", target });
    expect(plan.remoteDir).toBe("/upload/0012345678905");
    expect(plan.items.map((i) => i.deliveryName)).toEqual(["track_001.wav", "track_002.wav", "image.jpg", "0012345678905.xlsx"]);
    expect(plan.items.map((i) => i.kind)).toEqual(["AUDIO", "AUDIO", "ARTWORK", "EXCEL"]);
    expect(plan.excelFinal).toBe(true);
    const rows = plan.rows as { trackLink: string; lyricists: string; composers: string }[];
    expect(rows[1]!.trackLink).toBe("ftp://sftp.example.test/upload/0012345678905/track_002.wav");
    expect(rows[1]!.lyricists).toBe("");
    expect(JSON.stringify(rows)).not.toContain("Gizli Prodüktör");
    const preview = zv.previewDelivery(plan);
    expect(preview.uploadOrder.at(-1)!.kind).toBe("EXCEL");
  });
  it("uses safe defaults but refuses a final Excel when naming rules are not usable", () => {
    const plan = zv.planDelivery(release(), { rules: rules("PRODUCTION", "TEST_ONLY"), mode: "PRODUCTION", target });
    expect(plan.namesAreDefaults).toBe(true);
    expect(plan.excelFinal).toBe(false);
  });
  it("records which rules are only satisfied by TEST_ONLY values", () => {
    const plan = zv.planDelivery(release(), { rules: rules("TEST", "TEST_ONLY"), mode: "TEST", target });
    expect(plan.testOnlyRules).toContain(R.RELEASE_FOLDER);
    expect(plan.excelFinal).toBe(true);
  });
  it("builds a package: copies assets, generates and verifies Excel", async () => {
    const written: Record<string, Buffer> = {};
    const io: PackageIo = {
      copyAsset: async (_k, name) => {
        written[name] = Buffer.from(`asset:${name}`);
        return { sizeBytes: written[name].length, sha256: createHash("sha256").update(written[name]).digest("hex") };
      },
      writeGenerated: async (name, data) => {
        written[name] = data;
        return { sizeBytes: data.length, sha256: createHash("sha256").update(data).digest("hex") };
      },
    };
    const pkg = await zv.buildPackage(release({ upc: "0012345678905" }), { rules: rules("PRODUCTION", "PARTNER_CONFIRMED"), mode: "PRODUCTION", target }, io);
    expect(pkg.excel.verification.ok).toBe(true);
    expect(Object.keys(written).sort()).toEqual(["0012345678905.xlsx", "image.jpg", "track_001.wav"]);
    expect(pkg.items.every((i) => i.sha256.length === 64)).toBe(true);
  });
  it("buildPackage refuses unconfirmed production rules (no network, no files)", async () => {
    const io: PackageIo = { copyAsset: async () => { throw new Error("should not copy"); }, writeGenerated: async () => { throw new Error("no"); } };
    await expect(zv.buildPackage(release(), { rules: rules("PRODUCTION", "TEST_ONLY"), mode: "PRODUCTION", target }, io))
      .rejects.toMatchObject({ code: "rules_unconfirmed" });
  });
});

describe("Russian Excel intake", () => {
  const config = {
    [R.EXCEL_TEMPLATE]: "zvonko-excel-ru-v2",
    [R.MEDIA_REFERENCE]: "resources/{file}",
    [R.RELEASE_FOLDER]: "{upc}_{delivery}",
    [R.ASSET_NAMING]: "track_{n}.wav;cover.jpg",
    [R.REDELIVERY]: "rejected_only",
  };
  const profile = (values = config) => rules("TEST", "TEST_ONLY", Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, { value, status: "TEST_ONLY" as const }]),
  ));

  it.each(["0012345678905", "4650062368356"])("round-trips the Russian worksheet and relative media paths for %s", async upc => {
    const { RU_HEADERS, RU_TEMPLATE_VERSION, verifyZvonkoXlsx } = await import("@ocean/excel");
    const r = { ...release(), upc, territories: ["AM", "AZ"] };
    const plan = zv.planDelivery(r, { rules: profile(), mode: "TEST", target, deliveryRef: "20261220000100" });
    expect(plan.gates.filter(g => g.blocking)).toEqual([]);
    expect(plan.folder).toBe(upc + "_20261220000100");
    expect(plan.items.at(-1)?.kind).toBe("EXCEL");
    expect(plan.items.at(-1)?.remotePath).toBe(plan.remoteDir + "/" + upc + ".xlsx");
    const rows = plan.rows as import("@ocean/excel").ExcelRow[];
    expect(rows[0]).toMatchObject({ trackLink: "resources/track_1.wav", artworkLink: "resources/cover.jpg", countries: "AM;AZ;" });
    for (const row of rows) for (const link of [row.trackLink, row.artworkLink]) {
      expect(plan.items.some(i => i.upload && i.remotePath === plan.remoteDir + "/" + link)).toBe(true);
    }
    const { data } = await zv.generateMetadata(plan);
    const verified = await verifyZvonkoXlsx(data, rows, { templateVersion: RU_TEMPLATE_VERSION });
    expect(verified.problems).toEqual([]);
    expect(verified.preview.headers).toEqual(RU_HEADERS);
    expect(verified.preview.headers[0]).toBe("UPC Альбома");
    expect(verified.preview.headers[16]).toBe("Внутренний код");
    expect((await verifyZvonkoXlsx(data, rows)).ok).toBe(false);
    expect(zv.redeliveryAllowed(profile())).toMatchObject({ onlyAfterRejection: true, overwrite: false });
  });

  it("blocks mismatched references", () => {
    expect(() => zv.planDelivery(release(), { rules: profile({ ...config, [R.MEDIA_REFERENCE]: "{file}" }), mode: "TEST", target })).toThrow();
  });
});

it("limits panel review to the exact store set and delivery mode", () => {
  const key = R.STORE_RESTRICTIONS;
  const values = ["VK Music", "Yandex Music", "Zvuk / Wink Music"];
  const restrictions = values.map(value => ({ kind: "STORE_INCLUDE_ONLY" as const, value, note: "" }));
  const profile = (mode: "TEST" | "PRODUCTION") => rules(mode, "PARTNER_CONFIRMED", {
    [key]: { value: "account_panel:" + values.join(";"), status: "TEST_ONLY" },
  });
  const off = { kind: "OTHER" as const, value: "ADDITIONAL_SETTINGS_OFF", note: "" };
  const r = release({ restrictions: [off, ...[...restrictions].reverse()] });
  const gate = (stores: typeof r.restrictions, mode: "TEST" | "PRODUCTION" = "TEST") =>
    zv.deliveryGates(profile(mode), release({ restrictions: stores })).find(g => g.rule === key);
  expect(gate(r.restrictions)?.blocking).toBe(false);
  expect(gate(r.restrictions, "PRODUCTION")?.blocking).toBe(true);
  expect(gate(restrictions)?.blocking).toBe(true);
  expect(gate([...restrictions.slice(1), off])?.blocking).toBe(true);
  expect(gate([...restrictions, off, { kind: "STORE_INCLUDE_ONLY", value: "Spotify", note: "" }])?.blocking).toBe(true);
  expect(gate(restrictions.map(x => ({ ...x, kind: "STORE_EXCLUDE" })))?.blocking).toBe(true);
  const plan = zv.planDelivery(r, { target, rules: profile("TEST"), mode: "TEST" });
  expect(plan.testOnlyRules).toContain(key);
  expect(JSON.stringify(plan.rows)).not.toContain("VK Music");
});
