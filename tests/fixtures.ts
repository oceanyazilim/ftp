import { writeFileSync } from "node:fs";
import type { ReleaseSnapshot, TrackSnapshot } from "@ocean/metadata";
import { RuleSet, type RuleValue } from "@ocean/partner-adapters";
import { defaultRules, TEST_EXAMPLES, R } from "@ocean/partner-zvonko-digital";
import type { DeliveryMode, RuleStatus } from "@ocean/shared";

export function track(id: string, position: number, over: Partial<TrackSnapshot> = {}): TrackSnapshot {
  return {
    id, discNumber: 1, position, title: "İlk Şarkı", titleVersion: "", titleLanguage: "tr", isrc: "TRA1B2400001", genre: "Electronic",
    language: "tr", instrumental: false, explicit: "NOT_EXPLICIT", primaryArtists: ["Test Sanatçı"], featuringArtists: [], remixers: [],
    composers: ["Besteci Bir"], lyricists: ["Söz Yazarı"], producers: [], arrangers: [], performers: [], publishers: [], copyrightLine: "",
    audio: {
      assetId: `a-${id}`, storageKey: `organizations/o1/releases/r1/audio/a-${id}.wav`, sha256: null, sizeBytes: 1000, container: "wav",
      codec: "PCM 16-bit", formatTag: 1, sampleRate: 44100, bitDepth: 16, channels: 2, durationMs: 1000, inspected: true, problems: [],
    },
    ...over,
  };
}

export function release(over: Partial<ReleaseSnapshot> = {}): ReleaseSnapshot {
  return {
    schema: 1, id: "r1", organizationId: "o1", version: 1, releaseType: "SINGLE", title: "Gece Yarısı / Полночь", titleVersion: "",
    titleLanguage: "tr", upc: "0000000000000", catalogNumber: "OD0001", label: { id: "l1", name: "Örnek Label" },
    primaryArtists: ["Test Sanatçı"], featuringArtists: [], copyrightYear: 2026, copyrightLine: "2026 Örnek Label", phonographicYear: 2026,
    phonographicLine: "2026 Örnek Label", productionYear: 2026, primaryGenre: "Electronic", secondaryGenre: "", releaseLanguage: "tr",
    explicit: "NOT_EXPLICIT", originalReleaseDate: "2026-01-09", digitalReleaseDate: "2026-01-09", releaseTime: "", releaseTimezone: "",
    preOrderDate: null, previouslyReleased: false, territories: ["WW"], restrictions: [],
    artwork: {
      assetId: "art1", storageKey: "organizations/o1/releases/r1/artwork/art1.jpg", sha256: null, sizeBytes: 500, format: "jpeg",
      width: 1400, height: 1400, isDerived: false, inspected: true, problems: [],
    },
    tracks: [track("t1", 1)],
    ...over,
  };
}

export function rules(mode: DeliveryMode, pendingStatus: RuleStatus = "TEST_ONLY", overrides: Record<string, { value: string | null; status: RuleStatus }> = {}): RuleSet {
  const list: RuleValue[] = defaultRules().map((r) => {
    const ex = TEST_EXAMPLES[r.key];
    const base: RuleValue = { ...r, version: 1, confirmedAt: null, confirmedBy: null };
    if (ex !== undefined) Object.assign(base, { value: ex, status: pendingStatus });
    if (r.key === R.STAGING) Object.assign(base, { value: "none", status: pendingStatus });
    if (r.key === R.IMPORT_TRIGGER) Object.assign(base, { value: "automatic", status: pendingStatus });
    if (overrides[r.key]) Object.assign(base, overrides[r.key]);
    return base;
  });
  return new RuleSet(list, mode);
}

/** Short synthetic PCM WAV (sine). Never real music. */
export function makeWav(rate = 44100, bits = 16, channels = 2, secs = 0.5): Buffer {
  const frames = Math.floor(rate * secs);
  const ba = (channels * bits) / 8;
  const dataLen = frames * ba;
  const b = Buffer.alloc(44 + dataLen);
  b.write("RIFF", 0, "latin1");
  b.writeUInt32LE(36 + dataLen, 4);
  b.write("WAVEfmt ", 8, "latin1");
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(channels, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * ba, 28);
  b.writeUInt16LE(ba, 32);
  b.writeUInt16LE(bits, 34);
  b.write("data", 36, "latin1");
  b.writeUInt32LE(dataLen, 40);
  let o = 44;
  for (let i = 0; i < frames; i++) {
    const v = Math.round(Math.sin((i * 440 * 2 * Math.PI) / rate) * 8000);
    for (let c = 0; c < channels; c++) {
      if (bits === 16) { b.writeInt16LE(v, o); o += 2; } else { b.writeIntLE(v << 8, o, 3); o += 3; }
    }
  }
  return b;
}

export function writeTmp(path: string, data: Buffer): string {
  writeFileSync(path, data);
  return path;
}
