/** Template rendering for folders, file names and Excel media links (ported from naming.rs / excel.rs). */
import { AppError, isSafeSegment, sanitizeSegment } from "@ocean/shared";

export interface NameContext {
  upc: string;
  catalogNumber: string;
  deliveryRef?: string;
}

/** Renders a single safe path segment. Supported variables: {upc}, {catalog}. */
export function renderSegment(template: string, ctx: NameContext): string {
  const t = template.trim();
  if (t.includes("/") || t.includes("\\")) throw new AppError("template", "Template must be a single folder/file name and cannot contain '/'.");
  const upcOk = /^\d+$/.test(ctx.upc);
  if (t.includes("{upc}") && !upcOk) throw new AppError("template", "A valid UPC is required for this folder/file name.");
  const out = t.replaceAll("{delivery}", ctx.deliveryRef ?? "PREVIEW").replaceAll("{upc}", ctx.upc).replaceAll("{catalog}", sanitizeSegment(ctx.catalogNumber));
  if (out.includes("{") || out.includes("}")) throw new AppError("template", `Unknown template variable: '${t}'`);
  if (!isSafeSegment(out)) throw new AppError("template", `Template did not produce a safe name: '${out}'`);
  return out;
}

export class AssetNaming {
  private constructor(private readonly trackPattern: string, readonly artworkName: string) {}

  static parse(rule: string): AssetNaming {
    const idx = rule.indexOf(";");
    if (idx < 0) throw new AppError("asset_naming", "Naming rule must be 'track_pattern;artwork_name'.");
    const t = rule.slice(0, idx).trim();
    const a = rule.slice(idx + 1).trim();
    if (!(t.includes("{nnn}") || t.includes("{n}")) || !t.toLowerCase().endsWith(".wav")) {
      throw new AppError("asset_naming", "Track pattern must contain {nnn} or {n} and end with .wav.");
    }
    if (!isSafeSegment(a) || !a.toLowerCase().endsWith(".jpg")) throw new AppError("asset_naming", "Artwork name must be safe and end with .jpg.");
    const me = new AssetNaming(t, a);
    me.trackName(1);
    return me;
  }

  static defaultSafe(): AssetNaming {
    return new AssetNaming("track_{nnn}.wav", "image.jpg");
  }

  trackName(position: number): string {
    if (position < 1) throw new AppError("asset_naming", "Track numbers start at 1.");
    const n = this.trackPattern.replaceAll("{nnn}", String(position).padStart(3, "0")).replaceAll("{n}", String(position));
    if (!isSafeSegment(n)) throw new AppError("asset_naming", `Unsafe track file name: '${n}'`);
    return n;
  }
}

const LINK_VARS = ["{host}", "{root}", "{folder}", "{file}", "{path}"];

export function validateLinkTemplate(t: string): void {
  let rest = t;
  for (const k of LINK_VARS) rest = rest.replaceAll(k, "");
  if (rest.includes("{") || rest.includes("}")) {
    throw new AppError("link_template", "Unknown variable in link template. Available: {host} {root} {folder} {file} {path}");
  }
  if (!t.includes("{file}") && !t.includes("{path}")) throw new AppError("link_template", "Link template must contain {file} or {path}.");
}

export function renderLink(template: string | null, host: string, root: string, folder: string, file: string): string | null {
  if (!template) return null;
  const r = root.replace(/\/+$/, "");
  const path = folder ? `${r}/${folder}/${file}` : `${r}/${file}`;
  const out = template
    .replaceAll("{host}", host)
    .replaceAll("{root}", r)
    .replaceAll("{folder}", folder)
    .replaceAll("{file}", file)
    .replaceAll("{path}", path);
  if (out.includes("{") || out.includes("}")) return null;
  return out;
}
