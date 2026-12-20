/**
 * Zvonko Digital adapter — Excel + SFTP.
 *
 * Ported from the desktop implementation (validate.rs, package.rs, excel.rs)
 * and extended for the web platform (TEST/PRODUCTION rule modes, store
 * restrictions, versioned template contract).
 */
import { AppError, ensureUnique, isSafeSegment, joinRemote, validateRemoteRoot } from "@ocean/shared";
import {
  errorCount, GENRES, IssueList, isCountry, joinNames, validateMetadata, type Issue, type ReleaseSnapshot,
} from "@ocean/metadata";
import {
  COPYRIGHT_SHARE, rowsComplete, verifyZvonkoXlsx, writeZvonkoXlsx, RU_TEMPLATE_VERSION, ZVONKO_TEMPLATE_VERSION, type ExcelRow,
} from "@ocean/excel";
import type {
  AdapterContext, BuiltItem, DeliveryPackage, DeliveryPlan, DeliveryPreview, DistributionPartnerAdapter, PackageIo,
  PlannedItem, RuleSet, ValidationResult,
} from "@ocean/partner-adapters";
import { AssetNaming, renderLink, renderSegment } from "./naming";
import { buildErn432, DDEX_TEMPLATE_VERSION, DPID_RE, orderedTracks, verifyErn432 } from "./ern432";
import { defaultRules, deliveryGates, excelViaSftp, intRule, R, RULE_DEFINITIONS, usesDdex, usesMarker } from "./rules";

const genreSet = new Set(GENRES);

export function withVersion(title: string, version: string): string {
  const v = version.trim();
  return v ? `${title} (${v})` : title;
}

/** Excel rows for a snapshot. Producers are never written anywhere; instrumental tracks have no lyricist. */
export function buildRows(
  r: ReleaseSnapshot,
  link: (file: string) => string | null,
  trackFile: (trackId: string) => string | null,
  artworkFile: string,
): ExcelRow[] {
  const countries = r.territories.join(";");
  return [...r.tracks]
    .sort((a, b) => a.discNumber - b.discNumber || a.position - b.position)
    .map((t, i) => {
      const file = trackFile(t.id);
      return {
        upc: r.upc,
        isrc: t.isrc,
        releaseArtists: joinNames([...r.primaryArtists, ...r.featuringArtists]),
        releaseName: withVersion(r.title, r.titleVersion),
        trackArtists: joinNames([...t.primaryArtists, ...t.featuringArtists]),
        trackName: withVersion(t.title, t.titleVersion),
        composers: joinNames(t.composers),
        lyricists: t.instrumental ? "" : joinNames(t.lyricists),
        share: COPYRIGHT_SHARE,
        countries,
        position: i + 1,
        date: r.originalReleaseDate ?? "",
        trackLink: file ? link(file) : null,
        artworkLink: link(artworkFile),
        genre: t.genre || r.primaryGenre,
        label: r.label?.name ?? "",
        catalog: r.catalogNumber,
      };
    });
}

function partnerIssues(r: ReleaseSnapshot, rs: RuleSet): Issue[] {
  const a = new IssueList("distribution");
  const ddex = usesDdex(rs);
  const maxCat = intRule(rs, R.CATALOG_MAX_LEN, 10) ?? 10;
  const catLen = [...r.catalogNumber].length;
  // The catalogue number is not part of the DDEX message.
  if (!ddex && catLen === 0) a.error("catalog_required", "catalogNumber", "Catalog number is required.");
  else if (!ddex && catLen > maxCat) a.error("catalog_too_long", "catalogNumber", `Internal catalog number may have at most ${maxCat} characters (${catLen} entered).`);

  const ww = rs.value(R.WORLDWIDE_CODE) ?? "WW";
  for (const t of r.territories) {
    if (t !== ww && !isCountry(t)) a.error("territory_invalid", "territories", `Territory '${t}' is not accepted by the partner.`);
  }

  const size = intRule(rs, R.ARTWORK_SIZE, null);
  const fmt = rs.value(R.ARTWORK_FORMAT);
  if (r.artwork && r.artwork.inspected) {
    const art = r.artwork;
    if (fmt === "jpg" && art.format !== "jpeg") a.error("artwork_format", "artwork", `Artwork must be JPG (detected: ${art.format ?? "unknown"}).`);
    if (ddex) {
      const { width: w, height: h } = art;
      if (!w || !h || w !== h || w < 1400 || w > 6000) a.error("artwork_dimensions", "artwork", `Artwork must be square, from 1400×1400 to 6000×6000 px (current: ${w ?? "?"}×${h ?? "?"}).`);
    } else if (size !== null && (art.width !== size || art.height !== size)) {
      a.error("artwork_dimensions", "artwork", `Artwork must be exactly ${size}×${size} px (current: ${art.width ?? "?"}×${art.height ?? "?"}).`);
    }
    for (const p of art.problems) a.error("artwork_invalid", "artwork", p);
  }
  if (deliveryGates(rs, r.restrictions).some(g => g.rule === R.STORE_RESTRICTIONS && g.blocking)) {
    a.warn("store_restrictions_unconfirmed", "restrictions", "Store restrictions are currently unavailable.");
  }
  if (!r.originalReleaseDate) a.error("original_date_required", "originalReleaseDate", "Original release date is required (Excel column L).");

  for (const t of r.tracks) {
    const tp = { id: t.id, position: t.position };
    const instrumentalRule = rs.value(R.INSTRUMENTAL_NO_LYRICIST) === "true";
    if (!t.instrumental && t.lyricists.length === 0) {
      a.error("lyricist_required", "tracks.lyricists", "Lyricist is required. Mark the track as instrumental if it has no lyrics.", tp);
    }
    if (t.instrumental && t.lyricists.length > 0 && instrumentalRule) {
      a.warn("instrumental_with_lyricist", "tracks.lyricists", "Track is instrumental; the lyricist will not be written to the Excel file.", tp);
    }
    const genre = t.genre || r.primaryGenre;
    if (genre && !genreSet.has(genre)) a.error("genre_invalid", "tracks.genre", `'${genre}' is not in the partner's genre list.`, tp);
    if (!ddex && t.producers.length > 0 && !rs.value(R.PRODUCER_MAPPING)) {
      a.warn("producer_not_delivered", "tracks.producers", "The partner template has no producer column; producer credits are stored in Ocean Delivery only.", tp);
    }
    if (ddex) {
      if (t.audio?.inspected && t.audio.problems.length === 0 && (t.audio.durationMs ?? 0) < 4000) a.error("audio_too_short", "tracks.audio", "Audio must be at least 4 seconds long.", tp);
      if ((t.audio?.channels ?? 0) > 2) a.error("audio_channels", "tracks.audio", "Deliver the mono or stereo file, not the multichannel version.", tp);
      if (!t.containsAi || t.containsAi === "UNSPECIFIED") a.warn("ai_unspecified", "tracks.containsAi", "AI use is not declared for this track.", tp);
      if (t.containsAi === "PARTLY" && !t.aiRoles?.length) a.warn("ai_roles_missing", "tracks.containsAi", "AI was partly used, but its contribution is not selected.", tp);
      if (!t.instrumental && !t.language) a.warn("performance_language_missing", "tracks.language", "The language of performance is not set.", tp);
      if (t.instrumental && t.lyrics?.trim()) a.warn("instrumental_with_lyrics", "tracks.lyrics", "Track is instrumental; the lyrics will not be sent.", tp);
    }
    if (t.audio?.inspected) {
      if (t.audio.container !== "wav") a.error("audio_not_wav", "tracks.audio", `Audio must be WAV (detected: ${t.audio.container ?? "unknown"}).`, tp);
      else if (t.audio.formatTag !== 1 && t.audio.formatTag !== 3) {
        a.warn("audio_codec", "tracks.audio", `WAV encoding is ${t.audio.codec ?? "unknown"}; confirm the partner accepts it.`, tp);
      }
    }
  }
  if (ddex && r.preOrderDate) a.warn("preorder_not_delivered", "preOrderDate", "The pre-order date is not part of the DDEX delivery.");
  return a.items;
}

const hasLyrics = (t: ReleaseSnapshot["tracks"][number]) => !t.instrumental && !!t.lyrics?.trim();

export class ZvonkoDigitalAdapter implements DistributionPartnerAdapter {
  readonly key = "zvonko-digital";
  readonly name = "Zvonko Digital";
  readonly deliveryMethod = "Excel + SFTP";
  readonly ruleDefinitions = RULE_DEFINITIONS;

  defaultRules() {
    return defaultRules();
  }

  deliveryGates(rules: RuleSet, release?: ReleaseSnapshot) {
    return deliveryGates(rules, release?.restrictions);
  }

  async validateRelease(release: ReleaseSnapshot, ctx: AdapterContext): Promise<ValidationResult> {
    const issues = [...validateMetadata(release, { upcRequired: !usesDdex(ctx.rules), isrcRequired: !usesDdex(ctx.rules) }), ...partnerIssues(release, ctx.rules)];
    // Drop exact duplicates (same code+field+track) from generic + partner layers
    const seen = new Set<string>();
    const unique = issues.filter((i) => {
      const k = `${i.code}|${i.field}|${i.trackId ?? ""}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    const ec = errorCount(unique);
    return { issues: unique, errorCount: ec, warningCount: unique.length - ec, gates: this.deliveryGates(ctx.rules, release) };
  }

  /**
   * DDEX layout (partner manual, section 1): one folder per delivery with the XML,
   * a `resources` folder and the empty marker, which is always uploaded last.
   * The folder is unique per delivery because the importer renames processed XML
   * files and leaves the resources in place.
   */
  private planDdex(r: ReleaseSnapshot, ctx: AdapterContext): DeliveryPlan {
    const rs = ctx.rules;
    const root = validateRemoteRoot(ctx.target.remoteRoot);
    const folder = `${/^\d+$/.test(r.upc) ? r.upc : r.id.replace(/[^A-Za-z0-9]/g, "").slice(0, 12)}_${ctx.deliveryRef ?? "PREVIEW"}`;
    const remoteDir = joinRemote(root, [folder]);
    const items: PlannedItem[] = [];
    const add = (i: Pick<PlannedItem, "kind" | "deliveryName"> & Partial<PlannedItem>, ...dir: string[]) => {
      items.push({ seq: items.length + 1, trackId: null, sourceStorageKey: null, upload: true, sizeBytes: 0, remotePath: joinRemote(remoteDir, [...dir, i.deliveryName]), ...i });
    };
    const tracks = orderedTracks(r);
    const nnn = (i: number) => String(i + 1).padStart(3, "0");
    tracks.forEach((t, i) => add({ kind: "AUDIO", deliveryName: `track_${nnn(i)}.wav`, trackId: t.id, sourceStorageKey: t.audio?.storageKey ?? null, sizeBytes: t.audio?.sizeBytes ?? 0 }, "resources"));
    add({ kind: "ARTWORK", deliveryName: "cover.jpg", sourceStorageKey: r.artwork?.storageKey ?? null, sizeBytes: r.artwork?.sizeBytes ?? 0 }, "resources");
    tracks.forEach((t, i) => { if (hasLyrics(t)) add({ kind: "TEXT", deliveryName: `track_${nnn(i)}.txt`, trackId: t.id }, "resources"); });
    add({ kind: "METADATA", deliveryName: "metadata.xml" });
    add({ kind: "MARKER", deliveryName: "delivery.complete" });
    return {
      format: "DDEX", deliveryRef: ctx.deliveryRef, folder, remoteDir, excelFilename: "metadata.xml", excelRemoteDir: remoteDir, excelViaSftp: true, markerName: "delivery.complete",
      items, rows: [], excelFinal: DPID_RE.test(rs.value(R.DDEX_SENDER_DPID) ?? ""), gates: this.deliveryGates(rs, r), namesAreDefaults: false,
      testOnlyRules: [R.DELIVERY_METHOD, R.DDEX_SENDER_DPID, R.DDEX_SENDER_NAME, R.STORE_RESTRICTIONS].filter((k) => rs.usesTestValue(k)), templateVersion: DDEX_TEMPLATE_VERSION,
    };
  }

  private async buildDdexPackage(r: ReleaseSnapshot, ctx: AdapterContext, io: PackageIo): Promise<DeliveryPackage> {
    if (!ctx.deliveryRef) throw new AppError("delivery_ref", "A DDEX package needs a unique delivery reference.", 422);
    const plan = this.planDdex(r, ctx);
    const blocking = plan.gates.filter((g) => g.blocking);
    if (blocking.length) throw new AppError("rules_unconfirmed", blocking.map((g) => g.message).join(" "), 422);
    const uri = (kind: string, trackId: string | null) => {
      const i = plan.items.find((x) => x.kind === kind && x.trackId === trackId);
      return i ? `resources/${i.deliveryName}` : null;
    };
    const xml = buildErn432({
      release: r, senderDpid: ctx.rules.value(R.DDEX_SENDER_DPID) ?? "", senderName: ctx.rules.value(R.DDEX_SENDER_NAME) ?? r.label?.name ?? "",
      messageId: plan.folder, createdAt: new Date(),
      files: { audio: (id) => uri("AUDIO", id)!, lyrics: (id) => uri("TEXT", id), artwork: uri("ARTWORK", null)! },
    });
    const media = plan.items.filter((i) => ["AUDIO", "ARTWORK", "TEXT"].includes(i.kind)).map((i) => `resources/${i.deliveryName}`);
    const verification = verifyErn432(xml, r, media);
    if (!verification.ok) throw new AppError("ddex_verification_failed", `Generated DDEX XML failed verification: ${verification.problems.join("; ")}`, 422);

    const built: BuiltItem[] = [];
    for (const item of plan.items) {
      let res: { sizeBytes: number; sha256: string };
      if (item.kind === "AUDIO" || item.kind === "ARTWORK") {
        if (!item.sourceStorageKey) throw new AppError("asset_missing", `Source file for ${item.deliveryName} is missing.`, 422);
        res = await io.copyAsset(item.sourceStorageKey, item.deliveryName, item.kind);
      } else {
        const lyrics = () => `${r.tracks.find((t) => t.id === item.trackId)!.lyrics!.trim().replace(/\r\n?/g, "\n")}\n`;
        res = await io.writeGenerated(item.deliveryName, Buffer.from(item.kind === "METADATA" ? xml : item.kind === "TEXT" ? lyrics() : "", "utf8"));
      }
      built.push({ ...item, sizeBytes: res.sizeBytes, sha256: res.sha256 });
    }
    return { plan, items: built, excel: { filename: plan.excelFilename, verification } };
  }

  planDelivery(r: ReleaseSnapshot, ctx: AdapterContext): DeliveryPlan {
    if (usesDdex(ctx.rules)) return this.planDdex(r, ctx);
    const rs = ctx.rules;
    const nameCtx = { deliveryRef: ctx.deliveryRef ?? "PREVIEW", upc: r.upc, catalogNumber: r.catalogNumber };
    let namesAreDefaults = false;
    const upcOk = /^\d+$/.test(r.upc);
    const fallbackUpc = upcOk ? r.upc : "UPC_MISSING";
    const testOnlyRules = [R.RELEASE_FOLDER, R.ASSET_NAMING, R.EXCEL_FILENAME, R.EXCEL_SUBMISSION, R.EXCEL_REMOTE_PATH, R.MEDIA_REFERENCE, R.STAGING, R.IMPORT_TRIGGER, R.STORE_RESTRICTIONS]
      .filter((k) => rs.usesTestValue(k));

    const folderRule = rs.value(R.RELEASE_FOLDER);
    let folder: string;
    if (folderRule) folder = renderSegment(folderRule, nameCtx);
    else { namesAreDefaults = true; folder = fallbackUpc; }

    const namingRule = rs.value(R.ASSET_NAMING);
    let naming: AssetNaming;
    if (namingRule) naming = AssetNaming.parse(namingRule);
    else { namesAreDefaults = true; naming = AssetNaming.defaultSafe(); }

    const excelRule = rs.value(R.EXCEL_FILENAME);
    let excelFilename: string;
    if (excelRule) {
      excelFilename = renderSegment(excelRule, nameCtx);
      if (!excelFilename.toLowerCase().endsWith(".xlsx")) throw new AppError("excel_filename", "Excel file name must end with .xlsx.");
    } else { namesAreDefaults = true; excelFilename = `${fallbackUpc}.xlsx`; }

    const root = validateRemoteRoot(ctx.target.remoteRoot);
    const remoteDir = joinRemote(root, [folder]);
    const viaSftp = excelViaSftp(rs);
    let excelRemoteDir: string | null = null;
    if (viaSftp) {
      const p = rs.value(R.EXCEL_REMOTE_PATH);
      if (p === "{release_folder}") excelRemoteDir = remoteDir;
      else if (p === "/" || p === "{root}") excelRemoteDir = root;
      else if (p) excelRemoteDir = joinRemote(root, p.split("/").filter(Boolean));
    }
    let markerName: string | null = null;
    if (usesMarker(rs)) {
      const m = rs.value(R.COMPLETION_MARKER)?.split(/\s+/)[0] ?? null;
      markerName = m && isSafeSegment(m) ? m : null;
    }

    const relative = rs.value(R.MEDIA_REFERENCE) === "resources/{file}";
    const russian = rs.value(R.EXCEL_TEMPLATE) === RU_TEMPLATE_VERSION;
    if (russian && (!relative || !viaSftp || excelRemoteDir !== remoteDir)) {
      throw new AppError("excel_layout", "The Russian workbook requires SFTP, {release_folder} and resources/{file}.", 422);
    }
    const mediaDir = relative ? joinRemote(remoteDir, ["resources"]) : remoteDir;
    const items: PlannedItem[] = [];
    let seq = 1;
    const ordered = [...r.tracks].sort((a, b) => a.discNumber - b.discNumber || a.position - b.position);
    ordered.forEach((t, i) => {
      const name = naming.trackName(i + 1);
      items.push({
        seq: seq++, kind: "AUDIO", trackId: t.id, sourceStorageKey: t.audio?.storageKey ?? null, deliveryName: name,
        remotePath: joinRemote(mediaDir, [name]), upload: true, sizeBytes: t.audio?.sizeBytes ?? 0,
      });
    });
    items.push({
      seq: seq++, kind: "ARTWORK", trackId: null, sourceStorageKey: r.artwork?.storageKey ?? null, deliveryName: naming.artworkName,
      remotePath: joinRemote(mediaDir, [naming.artworkName]), upload: true, sizeBytes: r.artwork?.sizeBytes ?? 0,
    });
    // Excel is always uploaded after media.
    items.push({
      seq: seq++, kind: "EXCEL", trackId: null, sourceStorageKey: null, deliveryName: excelFilename,
      remotePath: excelRemoteDir ? joinRemote(excelRemoteDir, [excelFilename]) : "", upload: viaSftp && excelRemoteDir !== null, sizeBytes: 0,
    });
    if (markerName) {
      items.push({
        seq: seq++, kind: "MARKER", trackId: null, sourceStorageKey: null, deliveryName: markerName,
        remotePath: joinRemote(remoteDir, [markerName]), upload: true, sizeBytes: 0,
      });
    }
    ensureUnique(items.filter((x) => x.upload).map((x) => x.remotePath));
    ensureUnique(items.map((x) => x.deliveryName));

    const fileByTrack = new Map(items.filter((x) => x.trackId).map((x) => [x.trackId!, x.deliveryName]));
    const template = namesAreDefaults ? null : rs.value(R.MEDIA_REFERENCE);
    const rows = buildRows(
      r,
      (file) => renderLink(template, ctx.target.host, root, folder, file),
      (id) => fileByTrack.get(id) ?? null,
      naming.artworkName,
    );
    if (russian) {
      for (const row of rows) {
        if (row.countries && row.countries !== "WW") row.countries += ";";
      }
    }
    return {
      format: "EXCEL", deliveryRef: ctx.deliveryRef, folder, remoteDir, excelFilename, excelRemoteDir, excelViaSftp: viaSftp, markerName, items, rows,
      excelFinal: rowsComplete(rows) && (russian || rs.value(R.EXCEL_TEMPLATE) === ZVONKO_TEMPLATE_VERSION),
      gates: this.deliveryGates(rs, r), namesAreDefaults, testOnlyRules,
      templateVersion: rs.value(R.EXCEL_TEMPLATE),
    };
  }

  async generateMetadata(plan: DeliveryPlan): Promise<{ filename: string; data: Buffer }> {
    if (plan.templateVersion !== ZVONKO_TEMPLATE_VERSION && plan.templateVersion !== RU_TEMPLATE_VERSION) {
      throw new AppError("template_missing", "The confirmed Excel template version is not available; production Excel cannot be generated.");
    }
    return { filename: plan.excelFilename, data: await writeZvonkoXlsx(plan.rows as ExcelRow[], plan.templateVersion) };
  }

  async buildPackage(release: ReleaseSnapshot, ctx: AdapterContext, io: PackageIo): Promise<DeliveryPackage> {
    if (usesDdex(ctx.rules)) return this.buildDdexPackage(release, ctx, io);
    const plan = this.planDelivery(release, ctx);
    const blocking = plan.gates.filter((g) => g.blocking);
    if (blocking.length) throw new AppError("rules_unconfirmed", blocking.map((g) => g.message).join(" "), 422);
    if (plan.namesAreDefaults || !plan.excelFinal) {
      throw new AppError("excel_incomplete", "Naming or media reference rules are not usable; a final Excel cannot be generated.", 422);
    }
    const built: BuiltItem[] = [];
    const excel = await this.generateMetadata(plan);
    const instrumentalPositions = new Set(
      [...release.tracks].sort((a, b) => a.discNumber - b.discNumber || a.position - b.position)
        .map((t, i) => (t.instrumental ? i + 1 : 0)).filter(Boolean),
    );
    const verification = await verifyZvonkoXlsx(excel.data, plan.rows as ExcelRow[], { templateVersion: plan.templateVersion ?? undefined, requireEmptyLyricistFor: instrumentalPositions });
    if (!verification.ok) throw new AppError("excel_verification_failed", `Generated Excel failed verification: ${verification.problems.join("; ")}`, 422);

    for (const item of plan.items) {
      let res: { sizeBytes: number; sha256: string };
      if (item.kind === "AUDIO" || item.kind === "ARTWORK") {
        if (!item.sourceStorageKey) throw new AppError("asset_missing", `Source file for ${item.deliveryName} is missing.`, 422);
        res = await io.copyAsset(item.sourceStorageKey, item.deliveryName, item.kind);
      } else if (item.kind === "EXCEL") {
        res = await io.writeGenerated(item.deliveryName, excel.data);
      } else {
        res = await io.writeGenerated(item.deliveryName, Buffer.alloc(0));
      }
      built.push({ ...item, sizeBytes: res.sizeBytes, sha256: res.sha256 });
    }
    return { plan, items: built, excel: { filename: excel.filename, verification } };
  }

  previewDelivery(plan: DeliveryPlan): DeliveryPreview {
    const up = plan.items.filter((i) => i.upload).sort((a, b) => a.seq - b.seq);
    return {
      remoteDir: plan.remoteDir,
      uploadOrder: up.map((i) => ({ seq: i.seq, kind: i.kind, deliveryName: i.deliveryName, remotePath: i.remotePath, sizeBytes: i.sizeBytes })),
      totalBytes: up.reduce((s, i) => s + i.sizeBytes, 0),
    };
  }

  redeliveryAllowed(rules: RuleSet): { allowed: boolean; overwrite: boolean; reason: string; onlyAfterRejection?: boolean } {
    if (usesDdex(rules)) {
      // Partner manual, section 3: resend only failed messages; never repeat a message whose result is unknown or successful.
      return { allowed: true, overwrite: false, onlyAfterRejection: true, reason: "A DDEX message may be sent again only after the partner import failed." };
    }
    const v = rules.value(R.REDELIVERY);
    if (v === "rejected_only") return { allowed: true, overwrite: false, onlyAfterRejection: true, reason: "Only rejected releases may be corrected." };
    if (!v) return { allowed: false, overwrite: false, reason: "Redelivery policy is not confirmed by the partner." };
    return { allowed: true, overwrite: v.toLowerCase().includes("overwrite"), reason: v };
  }
}

export const zvonkoDigitalAdapter = new ZvonkoDigitalAdapter();
