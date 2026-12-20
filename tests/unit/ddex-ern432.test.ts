import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { validateXML } from "xmllint-wasm";
import { buildErn432, DDEX_METHOD, parseXml, R, verifyErn432, zvonkoDigitalAdapter as zv } from "@ocean/partner-zvonko-digital";
import { LANGUAGES, COUNTRIES, GENRES, GENRE_TREE, genrePair, type ReleaseSnapshot, type TrackSnapshot } from "@ocean/metadata";
import { jpegDpi } from "@ocean/storage";
import type { PackageIo } from "@ocean/partner-adapters";
import type { DeliveryMode, RuleStatus } from "@ocean/shared";
import { release, rules, track } from "../fixtures";

const DPID = "PADPIDA0000000001";
const target = { host: "sftp.example.test", port: 2222, username: "lost_label", remoteRoot: "/upload" };
const schemaDir = path.resolve(__dirname, "../fixtures/ddex");
const schema = { fileName: "ern432.xsd", contents: readFileSync(path.join(schemaDir, "ern432.xsd"), "utf8") };
const preload = [{ fileName: "avs.xsd", contents: readFileSync(path.join(schemaDir, "avs.xsd"), "utf8") }];

async function xsdErrors(xml: string) {
  const r = await validateXML({ xml: [{ fileName: "metadata.xml", contents: xml }], schema: [schema], preload, initialMemoryPages: 1024, maxMemoryPages: 8192 });
  return r.valid ? [] : r.errors.map((e) => e.message);
}

const ddexRules = (mode: DeliveryMode = "TEST", dpid: string | null = DPID, status: RuleStatus = "PARTNER_CONFIRMED") => rules(mode, "UNCONFIRMED", {
  [R.DELIVERY_METHOD]: { value: DDEX_METHOD, status: "PARTNER_CONFIRMED" },
  [R.DDEX_SENDER_DPID]: { value: dpid, status: dpid ? status : "UNCONFIRMED" },
});
const audio = (over: Partial<NonNullable<TrackSnapshot["audio"]>> = {}) => ({ ...track("x", 1).audio!, durationMs: 185400, ...over });
const song = (id: string, position: number, over: Partial<TrackSnapshot> = {}) =>
  track(id, position, { isrc: `TRA1B24${String(position + 10 * (over.discNumber ?? 1)).padStart(5, "0")}`, containsAi: "NONE", audio: audio({ storageKey: `k/${id}.wav` }), ...over });

const full = (over: Partial<ReleaseSnapshot> = {}) => release({
  upc: "0012345678905", releaseType: "ALBUM", title: "Тестовые & <сигналы>", titleVersion: "Deluxe \"2026\"", titleLanguage: "ru", featuringArtists: ["Гость"],
  originalReleaseDate: "2025-01-15", digitalReleaseDate: "2026-12-30", containsAi: "PARTLY", artworkContainsAi: "ALL",
  tracks: [
    song("t1", 1, { composers: ["Bir Kişi", "İkinci"], lyricists: ["Bir Kişi"], producers: ["Prodüktör"], arrangers: ["A"], performers: ["P"], publishers: ["Pub"], remixers: ["DJ"], lyrics: "Satır 1\r\nСтрока 2 & <x>" }),
    song("t2", 2, { titleVersion: "Remix", explicit: "EXPLICIT", containsAi: "PARTLY", aiRoles: ["LYRICS", "AUDIO", "PROCESSING"], language: "en", featuringArtists: ["Гость"] }),
    song("t3", 1, { discNumber: 2, instrumental: true, lyricists: ["Should not be sent"], containsAi: "ALL", explicit: "CLEAN", lyrics: "must not be sent" }),
    song("t4", 2, { discNumber: 2, containsAi: "UNSPECIFIED", language: "" }),
  ],
  ...over,
});

async function build(r: ReleaseSnapshot, mode: DeliveryMode = "TEST") {
  const files = new Map<string, Buffer>();
  const put = async (name: string, data: Buffer) => { files.set(name, data); return { sizeBytes: data.length, sha256: createHash("sha256").update(data).digest("hex") }; };
  const io: PackageIo = { copyAsset: (key, name) => put(name, Buffer.from(key)), writeGenerated: put };
  const pkg = await zv.buildPackage(r, { rules: ddexRules(mode), mode, target, deliveryRef: "20261212101500" }, io);
  return { pkg, files, xml: files.get("metadata.xml")!.toString("utf8") };
}

describe("DDEX ERN 4.3.2", () => {
  it("the bundled schema setup accepts the partner's structure and rejects broken XML", async () => {
    const { xml } = await build(full());
    expect(await xsdErrors(xml)).toEqual([]);
    expect((await xsdErrors(xml.replace("<ReleaseType>Album</ReleaseType>", "<ReleaseType>Albm</ReleaseType>"))).length).toBeGreaterThan(0);
    expect((await xsdErrors(xml.replace(DPID, "bad"))).length).toBeGreaterThan(0);
  });

  it("is schema-valid for a minimal single, every language and every country", async () => {
    expect(await xsdErrors((await build(full({ releaseType: "SINGLE", titleVersion: "", featuringArtists: [], containsAi: undefined, artworkContainsAi: undefined, tracks: [song("t1", 1, { containsAi: undefined })] }))).xml)).toEqual([]);
    const many = LANGUAGES.map((l, i) => song(`l${i}`, i + 1, { language: l.code, titleLanguage: l.code, lyrics: "x" }));
    expect(await xsdErrors((await build(full({ territories: [...COUNTRIES], tracks: many }))).xml)).toEqual([]);
    for (const l of LANGUAGES) expect((await build(full({ titleLanguage: l.code, releaseLanguage: "" }))).xml.includes('LanguageAndScriptCode="zxx"')).toBe(false);
  });

  it("maps metadata the way the partner importer reads it", async () => {
    const { xml } = await build(full());
    expect(xml).toContain("<MessageControlType>LiveMessage</MessageControlType>");
    expect(xml).toContain("<PartyId>PADPIDA20150720032</PartyId>");
    expect(xml).toContain("<ICPN>0012345678905</ICPN>");
    expect(xml).toContain("<DisplayTitleText>Тестовые &amp; &lt;сигналы&gt; (Deluxe &quot;2026&quot;)</DisplayTitleText>");
    expect(xml).toContain("<SubTitle>Remix</SubTitle>");
    expect(xml).toContain("<ReleaseDate>2026-12-30</ReleaseDate>");
    expect(xml).toContain("<OriginalReleaseDate>2025-01-15</OriginalReleaseDate>");
    expect(xml).toContain("<StartDate>2026-12-30</StartDate>");
    expect(xml).toContain("<TerritoryCode>Worldwide</TerritoryCode>");
    expect(xml).toContain("<PLineText>℗ 2026 Örnek Label</PLineText>");
    expect(xml).toContain("<Value>ComposerLyricist</Value>");
    expect(xml).toContain("<Value>StudioProducer</Value>");
    expect(xml).not.toContain("Should not be sent");
    const root = parseXml(xml);
    const recs = root.children.find((c) => c.name === "ResourceList")!.children.filter((c) => c.name === "SoundRecording");
    const ai = recs.map((x) => x.children.find((c) => c.name === "ContainsAI")?.text);
    expect(ai).toEqual(["None", "Partly", "All", undefined]); // undeclared is never reported as "None"
    expect(xml.match(/<SpecialContributor>GenerativeAI/g)).toHaveLength(1);
  });

  it("UPC and ISRC are optional; vocalists, subgenres and exclusions are written", async () => {
    const r = full({ upc: "", primaryGenre: "Electronic", secondaryGenre: "Dubstep", territories: COUNTRIES.filter((c) => c !== "US" && c !== "TR"), tracks: [song("t1", 1, { isrc: "", vocalists: ["Ses"] })] });
    const { xml, pkg } = await build(r);
    expect(await xsdErrors(xml)).toEqual([]);
    expect(xml).not.toContain("<ICPN>");
    expect(xml).not.toContain("<ISRC>");
    expect(xml).toContain("<Value>Vocalist</Value>");
    expect(xml).toContain("<GenreText>Dubstep</GenreText>");
    expect(xml.match(/<ExcludedTerritoryCode>..</g)).toEqual(["<ExcludedTerritoryCode>TR<", "<ExcludedTerritoryCode>US<"]);
    expect(xml).not.toContain("<TerritoryCode>");
    expect(pkg.plan.folder).toMatch(/^[A-Za-z0-9]+_20261212101500$/);
    const v = await zv.validateRelease(r, { rules: ddexRules(), mode: "TEST", target });
    expect(v.issues.filter((i) => i.severity === "error")).toEqual([]);
    const excel = await zv.validateRelease(r, { rules: rules("TEST"), mode: "TEST", target });
    expect(excel.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["upc_required", "isrc_required"])); // Excel keeps both mandatory
  });

  it("genre tree covers the partner list exactly once", () => {
    expect(Object.entries(GENRE_TREE).flatMap(([g, s]) => [g, ...s]).sort()).toEqual([...GENRES].sort());
    expect(genrePair("Dubstep")).toEqual({ genre: "Electronic", subgenre: "Dubstep" });
  });

  it("lists only real country codes and sends an unmixed territory list", async () => {
    const { xml } = await build(full({ territories: ["KZ", "RU"] }));
    expect(xml.match(/<TerritoryCode>/g)).toHaveLength(2);
    expect(xml).not.toContain("Worldwide");
  });

  it("package layout: resources folder, XML after media, marker last, unique folder", async () => {
    const { pkg, files } = await build(full());
    expect(pkg.plan.remoteDir).toBe("/upload/0012345678905_20261212101500");
    expect(pkg.items.map((i) => i.remotePath.replace(`${pkg.plan.remoteDir}/`, ""))).toEqual([
      "resources/track_001.wav", "resources/track_002.wav", "resources/track_003.wav", "resources/track_004.wav", "resources/cover.jpg", "resources/track_001.txt", "metadata.xml", "delivery.complete",
    ]);
    expect(files.get("delivery.complete")!.length).toBe(0);
    expect(files.get("track_001.txt")!.toString("utf8")).toBe("Satır 1\nСтрока 2 & <x>\n");
    expect(files.get("track_003.wav")!.toString()).toBe("k/t3.wav"); // disc 2 follows disc 1
    expect(pkg.excel.verification.ok).toBe(true);
  });

  it("the verifier detects missing files, wrong order and wrong codes", () => {
    const r = full();
    const xml = buildErn432({ release: r, senderDpid: DPID, senderName: "x", messageId: "m", createdAt: new Date(0), files: { audio: (id) => `resources/${id}.wav`, lyrics: () => null, artwork: "resources/cover.jpg" } });
    const media = ["t1", "t2", "t3", "t4"].map((t) => `resources/${t}.wav`).concat("resources/cover.jpg");
    expect(verifyErn432(xml, r, media).problems).toEqual([]);
    expect(verifyErn432(xml, r, media.slice(1)).ok).toBe(false);
    expect(verifyErn432(xml.replace("TRA1B2400011", "TRA1B2400099"), r, media).problems).toEqual(["Track order and ISRC"]);
    expect(verifyErn432(xml.replace(">A2<", ">A77<"), r, media).ok).toBe(false);
    expect(() => parseXml("<a><b></a>")).toThrow(/well-formed/);
  });

  it("production needs only the sender DPID; a test-only DPID never reaches production", async () => {
    const blocking = (rs: ReturnType<typeof ddexRules>) => zv.deliveryGates(rs, full()).filter((g) => g.blocking).map((g) => g.rule);
    expect(blocking(ddexRules("PRODUCTION"))).toEqual([R.DDEX_SENDER_DPID]);
    expect(blocking(ddexRules("PRODUCTION", "PADPIDA1234567890"))).toEqual([]);
    expect(blocking(ddexRules("PRODUCTION", null))).toEqual([R.DDEX_SENDER_DPID]);
    expect(blocking(ddexRules("PRODUCTION", DPID, "TEST_ONLY"))).toEqual([R.DDEX_SENDER_DPID]);
    expect(blocking(rules("PRODUCTION", "UNCONFIRMED")).length).toBeGreaterThan(1); // Excel path unchanged
  });

  it("partner limits: 4 s audio, stereo, square 1400–6000 px JPEG", async () => {
    const codes = async (r: ReleaseSnapshot) => (await zv.validateRelease(r, { rules: ddexRules(), mode: "TEST", target })).issues.filter((i) => i.severity === "error").map((i) => i.code);
    const art = (width: number, height = width) => ({ artwork: { ...release().artwork!, width, height } });
    expect(await codes(full())).toEqual([]);
    expect(await codes(full({ ...art(3000), catalogNumber: "" }))).toEqual([]);
    expect(await codes(full(art(1399)))).toEqual(["artwork_dimensions"]);
    expect(await codes(full(art(6001)))).toEqual(["artwork_dimensions"]);
    expect(await codes(full(art(3000, 2999)))).toEqual(["artwork_dimensions"]);
    expect(await codes(full({ tracks: [song("t1", 1, { audio: audio({ durationMs: 3999 }) })] }))).toEqual(["audio_too_short"]);
    expect(await codes(full({ tracks: [song("t1", 1, { audio: audio({ channels: 12 }) })] }))).toEqual(["audio_channels"]);
  });

  it("every partner genre is written unchanged (escaped)", async () => {
    const { xml } = await build(full({ tracks: GENRES.slice(0, 60).concat("Rock & Roll", "R&B/Soul").map((g, i) => song(`g${i}`, i + 1, { genre: g })) }));
    expect(xml).toContain("<GenreText>Rock &amp; Roll</GenreText>");
    expect(await xsdErrors(xml)).toEqual([]);
  });

  it("reads the JFIF resolution", () => {
    const jfif = (unit: number, d: number) => { const b = Buffer.alloc(20); b.set([0xff, 0xd8, 0xff, 0xe0, 0, 16]); b.write("JFIF\0", 6, "latin1"); b[13] = unit; b.writeUInt16BE(d, 14); b.writeUInt16BE(d, 16); return b; };
    expect(jpegDpi(jfif(1, 300))).toBe(300);
    expect(jpegDpi(jfif(2, 20))).toBe(51);
    expect(jpegDpi(jfif(0, 1))).toBeNull();
  });
});
