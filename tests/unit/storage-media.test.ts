import { describe, expect, it, beforeAll } from "vitest";
import { mkdtempSync, symlinkSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { convertArtwork, LocalStorageProvider, probeArtwork, probeWav, sniffType, stripJpegMetadata, keys } from "@ocean/storage";
import { makeWav } from "../fixtures";

const reader = (b: Buffer) => async (o: number, l: number) => b.subarray(o, o + l);

describe("WAV inspection (ported from media.rs)", () => {
  it("reads header fields regardless of extension", async () => {
    const w = makeWav(44100, 16, 2, 0.5);
    const i = await probeWav(reader(w), w.length);
    expect([i.sampleRate, i.bitDepth, i.channels]).toEqual([44100, 16, 2]);
    expect(Math.abs(i.durationMs - 500)).toBeLessThan(10);
    const w24 = makeWav(48000, 24, 1, 0.25);
    expect((await probeWav(reader(w24), w24.length)).bitDepth).toBe(24);
  });
  it("rejects fake and truncated WAV", async () => {
    const fake = Buffer.from("ID3\x03 this is an mp3 renamed to wav");
    await expect(probeWav(reader(fake), fake.length)).rejects.toMatchObject({ code: "wav_invalid" });
    const w = makeWav();
    const half = w.subarray(0, Math.floor(w.length / 2));
    await expect(probeWav(reader(half), half.length)).rejects.toMatchObject({ code: "wav_truncated" });
  });
  it("sniffs real file signatures", () => {
    expect(sniffType(makeWav())).toBe("wav");
    expect(sniffType(Buffer.from("%PDF-1.7"))).toBe("pdf");
    expect(sniffType(Buffer.from("hello"))).toBe("unknown");
  });
});

describe("artwork inspection", () => {
  let jpg1400: Buffer, pngAlpha: Buffer, wide: Buffer;
  beforeAll(async () => {
    jpg1400 = await sharp({ create: { width: 1400, height: 1400, channels: 3, background: "#336699" } }).jpeg().toBuffer();
    pngAlpha = await sharp({ create: { width: 800, height: 800, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 0.5 } } }).png().toBuffer();
    wide = await sharp({ create: { width: 1600, height: 1400, channels: 3, background: "#000" } }).jpeg().toBuffer();
  });
  it("detects real format and dimensions", async () => {
    const i = await probeArtwork(jpg1400);
    expect(i).toMatchObject({ format: "jpeg", width: 1400, height: 1400, isSquare: true });
  });
  it("rejects corrupt images", async () => {
    await expect(probeArtwork(Buffer.concat([jpg1400.subarray(0, 200)]))).rejects.toMatchObject({ code: "image_invalid" });
    await expect(probeArtwork(Buffer.from("not an image"))).rejects.toMatchObject({ code: "image_invalid" });
  });
  it("converts a square source into a separate 1400 JPG; original untouched", async () => {
    const before = Buffer.from(pngAlpha);
    await expect(convertArtwork(pngAlpha, 1400)).rejects.toMatchObject({ code: "artwork_bg_required" });
    const out = await convertArtwork(pngAlpha, 1400, "#000000");
    expect(pngAlpha.equals(before)).toBe(true);
    expect(await probeArtwork(out)).toMatchObject({ format: "jpeg", width: 1400, height: 1400 });
  });
  it("never crops non-square artwork", async () => {
    await expect(convertArtwork(wide, 1400)).rejects.toMatchObject({ code: "artwork_not_square" });
  });
  it("strips EXIF/comments without re-encoding", () => {
    const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), Buffer.from([0, 27]), Buffer.from("Exif\0\0GPS-SECRET-LOCATION")]);
    const com = Buffer.concat([Buffer.from([0xff, 0xfe, 0, 8]), Buffer.from("owner\0")]);
    const data = Buffer.concat([jpg1400.subarray(0, 2), app1, com, jpg1400.subarray(2)]);
    const out = stripJpegMetadata(data);
    expect(out.includes(Buffer.from("GPS-SECRET"))).toBe(false);
    expect(out.includes(Buffer.from("owner"))).toBe(false);
  });
});

describe("local storage safety", () => {
  it("rejects traversal and symlinks; never uses user file names", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "ocean-st-"));
    const s = new LocalStorageProvider(root);
    await s.put("organizations/o1/a.bin", Buffer.from("hello"));
    expect((await s.read("organizations/o1/a.bin", 1, 3)).toString()).toBe("ell");
    await expect(s.put("../escape.bin", Buffer.from("x"))).rejects.toMatchObject({ code: "unsafe_path" });
    await expect(s.put("organizations/../../x", Buffer.from("x"))).rejects.toMatchObject({ code: "unsafe_path" });
    await expect(s.put("/abs/path", Buffer.from("x"))).rejects.toMatchObject({ code: "unsafe_path" });
    expect(() => keys.releaseAudio("o1", "r1", "../x")).toThrow();
    // symlink abuse
    const outside = mkdtempSync(path.join(tmpdir(), "ocean-out-"));
    writeFileSync(path.join(outside, "secret.txt"), "top secret");
    mkdirSync(path.join(root, "organizations", "o2"), { recursive: true });
    try {
      symlinkSync(outside, path.join(root, "organizations", "o2", "link"), "junction");
      await expect(s.read("organizations/o2/link/secret.txt", 0, 10)).rejects.toMatchObject({ code: "unsafe_path" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EPERM") throw e; // symlink creation not permitted on this host
    }
  });
  it("resumable append enforces offsets", async () => {
    const s = new LocalStorageProvider(mkdtempSync(path.join(tmpdir(), "ocean-ap-")));
    expect(await s.append("uploads/x.part", Buffer.from("abc"), 0)).toBe(3);
    await expect(s.append("uploads/x.part", Buffer.from("d"), 0)).rejects.toMatchObject({ code: "upload_offset_mismatch" });
    expect(await s.append("uploads/x.part", Buffer.from("d"), 3)).toBe(4);
  });
});
