/**
 * DDEX ERN 4.3.2 NewReleaseMessage writer and independent verifier, following
 * the partner's import manual "Инструкция по загрузке треков в НЦА: DDEX ERN 4".
 *
 * The element order follows release-notification.xsd (ern/432); the unit tests
 * validate generated messages against the official schema files.
 */
import { SaxesParser } from "saxes";
import { AppError } from "@ocean/shared";
import { cleanNames, COUNTRIES, genrePair, joinNames, WORLDWIDE, type AiUsage, type ReleaseSnapshot, type TrackSnapshot } from "@ocean/metadata";

export const DDEX_TEMPLATE_VERSION = "ddex-ern-432";
export const ERN_NS = "http://ddex.net/xml/ern/432";
/** Message recipient stated in the partner manual. */
export const NCA_DPID = "PADPIDA20150720032";
export const NCA_NAME = "National Digital Aggregator LLC";
export const DPID_RE = /^PADPIDA[A-Za-z0-9]+$/;

export interface ErnFiles {
  /** Paths relative to the XML file, e.g. "resources/track_001.wav". */
  audio: (trackId: string) => string;
  lyrics: (trackId: string) => string | null;
  artwork: string;
}

export interface ErnInput {
  release: ReleaseSnapshot;
  files: ErnFiles;
  senderDpid: string;
  senderName: string;
  messageId: string;
  createdAt: Date;
}

// ───────────────────────────── XML helpers ─────────────────────────────

/** Characters that are not allowed in XML 1.0 are removed; markup is escaped. */
export function xmlText(s: string): string {
  return s
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

type Child = string | number | null | false | undefined | Child[];
const flat = (c: Child[]): string[] => c.flatMap((x) => (Array.isArray(x) ? flat(x) : x ? [String(x)] : []));
const indent = (s: string) => s.split("\n").map((l) => `  ${l}`).join("\n");
/** Leaf element. Line breaks inside values are collapsed to spaces. */
const v = (name: string, value: string | number, attrs = "") => `<${name}${attrs}>${xmlText(String(value).replace(/\s*[\r\n]+\s*/g, " "))}</${name}>`;
/** Container element. */
const el = (name: string, attrs: string, ...children: Child[]) => `<${name}${attrs}>\n${flat(children).map(indent).join("\n")}\n</${name}>`;

// ───────────────────────────── Mapping helpers ─────────────────────────────

const AI: Record<AiUsage, string | null> = { UNSPECIFIED: null, NONE: "None", PARTLY: "Partly", ALL: "All" };
const containsAi = (u: AiUsage | undefined) => { const x = AI[u ?? "UNSPECIFIED"]; return x && v("ContainsAI", x); };
const AI_ROLE = { LYRICS: "Lyricist", AUDIO: "Composer", PROCESSING: "MixingEngineer" } as const;

const PARENTAL = { NOT_EXPLICIT: "NotExplicit", EXPLICIT: "Explicit", CLEAN: "ExplicitContentEdited" } as const;
const RELEASE_TYPE = { SINGLE: "Single", EP: "EP", ALBUM: "Album" } as const;

/** Rounded to whole seconds, never zero. The importer reads the real duration from the audio file. */
export const isoDuration = (ms: number) => `PT${Math.max(1, Math.round(ms / 1000))}S`;

const displayArtistName = (main: string[], feat: string[]) =>
  [cleanNames(main).join(", "), feat.length ? `feat. ${cleanNames(feat).join(", ")}` : ""].filter(Boolean).join(" ");

const line = (symbol: "℗" | "©", text: string, year: number | null) => {
  const t = text.trim();
  if (t.startsWith(symbol)) return t;
  return `${symbol} ${year && !/^\d{4}\b/.test(t) ? `${year} ` : ""}${t}`;
};

/**
 * Territories as the partner reads them: worldwide, selected countries, or "all except".
 * A selection that covers more than half of the world is written as its exclusions, so that
 * the message never depends on whether the partner knows every minor territory code.
 */
export function dealTerritories(codes: readonly string[]): { tag: "TerritoryCode" | "ExcludedTerritoryCode"; codes: string[] } {
  if (codes.includes(WORLDWIDE)) return { tag: "TerritoryCode", codes: ["Worldwide"] };
  const excluded = COUNTRIES.filter((c) => !codes.includes(c));
  if (excluded.length === 0) return { tag: "TerritoryCode", codes: ["Worldwide"] };
  return codes.length > COUNTRIES.length / 2 ? { tag: "ExcludedTerritoryCode", codes: excluded } : { tag: "TerritoryCode", codes: [...codes] };
}

/** The subgenre is sent when one is chosen; the partner matches genre and subgenre names alike. */
const releaseGenre = (r: ReleaseSnapshot) => (r.secondaryGenre && genrePair(r.secondaryGenre).genre === r.primaryGenre ? r.secondaryGenre : r.primaryGenre);

export const orderedTracks = (r: ReleaseSnapshot): TrackSnapshot[] =>
  [...r.tracks].sort((a, b) => a.discNumber - b.discNumber || a.position - b.position);

/** Credits grouped per person. Producers are credited as producers, never as composers. */
function credits(t: TrackSnapshot): { name: string; roles: string[] }[] {
  const out = new Map<string, string[]>();
  const add = (names: string[], role: string) => {
    for (const n of cleanNames(names)) out.set(n, [...(out.get(n) ?? []), role]);
  };
  add(t.composers, "Composer");
  if (!t.instrumental) add(t.lyricists, "Lyricist");
  add(t.remixers, "Remixer");
  add(t.producers, "StudioProducer");
  add(t.arrangers, "Arranger");
  add(t.performers, "Performer");
  add(t.vocalists ?? [], "Vocalist");
  add(t.publishers, "MusicPublisher");
  return [...out].map(([name, roles]) => ({
    name,
    roles: roles.includes("Composer") && roles.includes("Lyricist")
      ? ["ComposerLyricist", ...roles.filter((r) => r !== "Composer" && r !== "Lyricist")] : roles,
  }));
}

// ───────────────────────────── Writer ─────────────────────────────

export function buildErn432({ release: r, files, senderDpid, senderName, messageId, createdAt }: ErnInput): string {
  if (!DPID_RE.test(senderDpid)) throw new AppError("ddex_dpid", "The sender DDEX Party ID (DPID) is missing or invalid.", 422);
  if (!r.label) throw new AppError("label_required", "Label is required.", 422);
  if (!r.digitalReleaseDate) throw new AppError("digital_date_required", "Digital release date is required.", 422);
  const ns = ` Namespace="DPID:${senderDpid}"`;
  const tracks = orderedTracks(r);

  const parties = new Map<string, string>();
  const party = (name: string) => {
    const n = cleanNames([name])[0] ?? "";
    if (!parties.has(n)) parties.set(n, `P${parties.size + 1}`);
    return parties.get(n)!;
  };
  const titles = (title: string, version: string) => {
    const t = title.trim(), s = version.trim();
    return [
      v("DisplayTitleText", s ? `${t} (${s})` : t),
      el("DisplayTitle", "", v("TitleText", t), s && v("SubTitle", s)),
    ];
  };
  const artists = (main: string[], feat: string[]) => {
    const f = cleanNames(feat).filter((n) => !cleanNames(main).includes(n));
    return [
      v("DisplayArtistName", displayArtistName(main, f)),
      ...[...cleanNames(main).map((n) => [n, "MainArtist"] as const), ...f.map((n) => [n, "FeaturedArtist"] as const)].map(([n, role], i) =>
        el("DisplayArtist", ` SequenceNumber="${i + 1}"`, v("ArtistPartyReference", party(n)), v("DisplayArtistRole", role))),
    ];
  };

  const audioRef = (i: number) => `A${i + 1}`;
  const coverRef = `A${tracks.length + 1}`;
  const lyricRefs = new Map<string, string>();
  for (const t of tracks) if (files.lyrics(t.id)) lyricRefs.set(t.id, `A${tracks.length + 2 + lyricRefs.size}`);

  const recordings = tracks.map((t, i) => {
    const people = credits(t);
    const aiRoles = t.containsAi === "PARTLY" ? t.aiRoles ?? [] : [];
    const language = t.instrumental || t.language === "zxx" ? "" : t.language;
    return el("SoundRecording", "",
      v("ResourceReference", audioRef(i)),
      v("Type", "MusicalWorkSoundRecording"),
      el("SoundRecordingEdition", "",
        v("Type", "NonImmersiveEdition"),
        el("ResourceId", "", t.isrc ? v("ISRC", t.isrc) : v("ProprietaryId", t.id, ns)),
        el("TechnicalDetails", "",
          v("TechnicalResourceDetailsReference", `T${i + 1}`),
          el("DeliveryFile", "",
            v("Type", "AudioFile"), v("ContainerFormat", "WAV"), v("AudioCodecType", "PCM"),
            t.audio?.channels && v("NumberOfChannels", t.audio.channels),
            el("File", "", v("URI", files.audio(t.id)))))),
      titles(t.title, t.titleVersion),
      artists(t.primaryArtists, t.featuringArtists),
      people.map((c, k) => el("Contributor", ` SequenceNumber="${k + 1}"`,
        v("ContributorPartyReference", party(c.name)), c.roles.map((x) => el("Role", "", v("Value", x))))),
      aiRoles.length > 0 && el("Contributor", ` SequenceNumber="${people.length + 1}"`,
        v("SpecialContributor", "GenerativeAI"), aiRoles.map((x) => el("Role", "", v("Value", AI_ROLE[x]))), v("AiContribution", "Partly")),
      v("Duration", isoDuration(t.audio?.durationMs ?? 0)),
      v("ParentalWarningType", PARENTAL[t.explicit]),
      containsAi(t.containsAi),
      t.instrumental && v("IsInstrumental", "true"),
      language && v("LanguageOfPerformance", language));
  });

  const cover = el("Image", "",
    v("ResourceReference", coverRef),
    v("Type", "FrontCoverImage"),
    el("ResourceId", "", v("ProprietaryId", `${r.id}-COVER`, ns)),
    containsAi(r.artworkContainsAi),
    el("TechnicalDetails", "",
      v("TechnicalResourceDetailsReference", `T${tracks.length + 1}`),
      v("ImageCodecType", "JPEG"),
      r.artwork?.height && v("ImageHeight", r.artwork.height),
      r.artwork?.width && v("ImageWidth", r.artwork.width),
      el("File", "", v("URI", files.artwork))));

  const texts = tracks.filter((t) => lyricRefs.has(t.id)).map((t) => {
    const ref = lyricRefs.get(t.id)!;
    return el("Text", "",
      v("ResourceReference", ref), v("Type", "LyricText"),
      el("TechnicalDetails", "",
        v("TechnicalResourceDetailsReference", `T${ref.slice(1)}`), v("TextCodecType", "UTF8Text"),
        el("File", "", v("URI", files.lyrics(t.id)!))),
      t.language && t.language !== "zxx" && v("LanguageOfText", t.language));
  });

  const label = party(r.label.name);
  const genre = (g: string) => el("DisplayGenre", "", v("GenreText", g));
  const discs = [...new Set(tracks.map((t) => t.discNumber))];
  const explicit = tracks.some((t) => t.explicit === "EXPLICIT") ? "EXPLICIT" : r.explicit;

  const main = el("Release", "",
    v("ReleaseReference", "R0"),
    v("ReleaseType", RELEASE_TYPE[r.releaseType]),
    el("ReleaseId", "", r.upc && v("ICPN", r.upc), v("ProprietaryId", r.id, ns)),
    titles(r.title, r.titleVersion),
    artists(r.primaryArtists, r.featuringArtists),
    v("ReleaseLabelReference", label),
    el("PLine", "", r.phonographicYear && v("Year", r.phonographicYear), v("PLineText", line("℗", r.phonographicLine, r.phonographicYear))),
    el("CLine", "", r.copyrightYear && v("Year", r.copyrightYear), v("CLineText", line("©", r.copyrightLine, r.copyrightYear))),
    v("Duration", isoDuration(tracks.reduce((s, t) => s + (t.audio?.durationMs ?? 0), 0))),
    genre(releaseGenre(r)),
    v("ReleaseDate", r.digitalReleaseDate),
    r.originalReleaseDate && v("OriginalReleaseDate", r.originalReleaseDate),
    v("ParentalWarningType", PARENTAL[explicit]),
    el("ResourceGroup", "",
      discs.map((d, di) => el("ResourceGroup", ` ResourceGroupType="Component"`,
        v("SequenceNumber", di + 1),
        tracks.filter((t) => t.discNumber === d).map((t, n) => el("ResourceGroupContentItem", "",
          v("SequenceNumber", n + 1),
          v("ReleaseResourceReference", audioRef(tracks.indexOf(t))),
          lyricRefs.has(t.id) && v("LinkedReleaseResourceReference", lyricRefs.get(t.id)!, ` LinkDescription="Lyrics"`))))),
      v("LinkedReleaseResourceReference", coverRef, ` LinkDescription="CoverArt"`)),
    containsAi(r.containsAi));

  const trackReleases = tracks.map((t, i) => el("TrackRelease", "",
    v("ReleaseReference", `R${i + 1}`),
    el("ReleaseId", "", v("ProprietaryId", t.id, ns)),
    v("ReleaseResourceReference", audioRef(i)),
    v("ReleaseLabelReference", label),
    genre(t.genre || r.primaryGenre)));

  const terr = dealTerritories(r.territories);
  const deals = el("DealList", "", el("ReleaseDeal", "",
    v("DealReleaseReference", "R0"), tracks.map((_, i) => v("DealReleaseReference", `R${i + 1}`)),
    el("Deal", "", el("DealTerms", "",
      terr.codes.map((c) => v(terr.tag, c)),
      el("ValidityPeriod", "", v("StartDate", r.digitalReleaseDate)),
      v("CommercialModelType", "SubscriptionModel"),
      v("UseType", "Stream")))));

  const header = el("MessageHeader", "",
    v("MessageThreadId", r.id), v("MessageId", messageId),
    el("MessageSender", "", v("PartyId", senderDpid), el("PartyName", "", v("FullName", senderName))),
    el("MessageRecipient", "", v("PartyId", NCA_DPID), el("PartyName", "", v("FullName", NCA_NAME))),
    v("MessageCreatedDateTime", createdAt.toISOString().replace(/\.\d+Z$/, "Z")),
    v("MessageControlType", "LiveMessage"));
  // Rendered last: every party() call above has registered its name by now.
  const partyList = el("PartyList", "", [...parties].map(([name, ref]) => el("Party", "", v("PartyReference", ref), el("PartyName", "", v("FullName", name)))));

  const lang = [r.titleLanguage, r.releaseLanguage].find((l) => l && l !== "zxx");
  return `<?xml version="1.0" encoding="UTF-8"?>\n${el("ern:NewReleaseMessage",
    ` xmlns:ern="${ERN_NS}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="${ERN_NS} https://ddex.net/xml/ern/432/release-notification.xsd" ReleaseProfileVersionId="Audio" AvsVersionId="12"${lang ? ` LanguageAndScriptCode="${xmlText(lang)}"` : ""}`,
    header, partyList, el("ResourceList", "", recordings, cover, texts), el("ReleaseList", "", main, trackReleases), deals)}\n`;
}

// ───────────────────────────── Verifier ─────────────────────────────

interface Node { name: string; text: string; children: Node[] }

export function parseXml(xml: string): Node {
  const root: Node = { name: "", text: "", children: [] };
  const stack = [root];
  const p = new SaxesParser();
  p.on("error", (e) => { throw new AppError("ddex_xml", `The XML is not well-formed: ${e.message}`, 422); });
  p.on("opentag", (t) => { const n: Node = { name: t.name, text: "", children: [] }; stack.at(-1)!.children.push(n); stack.push(n); });
  p.on("text", (t) => { stack.at(-1)!.text += t; });
  p.on("closetag", () => { stack.pop(); });
  p.write(xml).close();
  return root.children[0]!;
}

const all = (n: Node, name: string): Node[] => n.children.flatMap((c) => [...(c.name === name ? [c] : []), ...all(c, name)]);
const kids = (n: Node | undefined, ...path: string[]): Node[] =>
  path.reduce<Node[]>((ns, name) => ns.flatMap((x) => x.children.filter((c) => c.name === name)), n ? [n] : []);
const val = (n: Node | undefined, ...path: string[]) => kids(n, ...path)[0]?.text ?? "";

/** Re-reads the generated XML and compares it with the release and the package files. */
export function verifyErn432(xml: string, r: ReleaseSnapshot, packageFiles: string[]) {
  const checks: { name: string; ok: boolean; detail?: string }[] = [];
  const check = (name: string, ok: boolean, detail?: string) => { checks.push({ name, ok, ...(ok || !detail ? {} : { detail }) }); };
  const root = parseXml(xml);
  const tracks = orderedTracks(r);
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  const norm = (s: string) => s.trim().replace(/\s*[\r\n]+\s*/g, " ");

  check("ERN 4.3.2 NewReleaseMessage", root.name === "ern:NewReleaseMessage" && xml.includes(`xmlns:ern="${ERN_NS}"`));
  check("Message control type is LiveMessage", val(root, "MessageHeader", "MessageControlType") === "LiveMessage");
  check("Message recipient", val(root, "MessageHeader", "MessageRecipient", "PartyId") === NCA_DPID);

  const uris = all(root, "URI").map((n) => n.text);
  check("Every file reference is in the package", same([...uris].sort(), [...packageFiles].sort()), uris.filter((u) => !packageFiles.includes(u)).join(", "));

  const releases = [...kids(root, "ReleaseList", "Release"), ...kids(root, "ReleaseList", "TrackRelease")];
  const defined = new Set([...all(root, "ResourceReference"), ...all(root, "PartyReference"), ...releases.flatMap((x) => kids(x, "ReleaseReference"))].map((n) => n.text));
  const used = ["ArtistPartyReference", "ContributorPartyReference", "ReleaseLabelReference", "ReleaseResourceReference", "LinkedReleaseResourceReference", "DealReleaseReference"]
    .flatMap((n) => all(root, n).map((x) => x.text));
  check("All internal references resolve", used.every((u) => defined.has(u)), used.filter((u) => !defined.has(u)).join(", "));

  const byRef = new Map(kids(root, "ResourceList", "SoundRecording").map((n) => [val(n, "ResourceReference"), n]));
  const release = kids(root, "ReleaseList", "Release")[0];
  const recs = kids(release, "ResourceGroup", "ResourceGroup", "ResourceGroupContentItem", "ReleaseResourceReference").map((n) => byRef.get(n.text));
  const isrcs = recs.map((n) => val(n, "SoundRecordingEdition", "ResourceId", "ISRC"));
  check("Track order and ISRC", same(isrcs, tracks.map((t) => t.isrc)));
  check("Unicode metadata round-trip", same(
    [val(release, "DisplayTitle", "TitleText"), ...recs.map((n) => val(n, "DisplayTitle", "TitleText"))],
    [r.title, ...tracks.map((t) => t.title)].map(norm)));
  check("UPC", val(release, "ReleaseId", "ICPN") === r.upc);
  const terr = dealTerritories(r.territories);
  check("Territories", same(all(root, terr.tag).map((n) => n.text), terr.codes) && all(root, terr.tag === "TerritoryCode" ? "ExcludedTerritoryCode" : "TerritoryCode").length === 0);
  check("Sales start date", val(root, "DealList", "ReleaseDeal", "Deal", "DealTerms", "ValidityPeriod", "StartDate") === r.digitalReleaseDate);

  const problems = checks.filter((c) => !c.ok).map((c) => (c.detail ? `${c.name}: ${c.detail}` : c.name));
  return {
    ok: problems.length === 0, problems, checks,
    preview: {
      headers: ["#", "ISRC", "Title", "Artist", "File", "Contributors", "Contains AI"],
      rows: recs.map((n, i): (string | number | null)[] => [
        i + 1, isrcs[i]!, val(n, "DisplayTitleText"), val(n, "DisplayArtistName"), val(n, "SoundRecordingEdition", "TechnicalDetails", "DeliveryFile", "File", "URI"),
        joinNames(kids(n, "Contributor", "Role", "Value").map((x) => x.text)), val(n, "ContainsAI") || null,
      ]),
    },
  };
}
