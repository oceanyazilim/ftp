/**
 * Artist platform profile links: parsing and validation (shared by the
 * artist form and the artist API routes). Links are only ever taken from
 * what the user entered — nothing is generated or guessed. Identifiers are
 * extracted from the URL path where the platform's URL format allows it.
 */

export type LinkSlot = "spotify" | "appleMusic" | "youtube" | "deezer" | "instagram" | "tiktok" | "facebook" | "x" | "soundcloud";

export interface SlotDef {
  slot: LinkSlot;
  /** Brand name (not translated). */
  name: string;
  platform: "SPOTIFY" | "APPLE_MUSIC" | "YOUTUBE" | "DEEZER" | "TIKTOK" | "META" | "SOUNDCLOUD" | "OTHER";
  /** Stored profile label (distinguishes Instagram/Facebook under META and X under OTHER). */
  label: string | null;
  hosts: string[];
  placeholder: string;
  social: boolean;
}

export const LINK_SLOTS: SlotDef[] = [
  { slot: "spotify", name: "Spotify", platform: "SPOTIFY", label: null, hosts: ["open.spotify.com"], placeholder: "https://open.spotify.com/artist/…", social: false },
  { slot: "appleMusic", name: "Apple Music", platform: "APPLE_MUSIC", label: null, hosts: ["music.apple.com", "itunes.apple.com"], placeholder: "https://music.apple.com/…/artist/…/123456789", social: false },
  { slot: "youtube", name: "YouTube", platform: "YOUTUBE", label: null, hosts: ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"], placeholder: "https://www.youtube.com/channel/UC… or /@handle", social: false },
  { slot: "deezer", name: "Deezer", platform: "DEEZER", label: null, hosts: ["deezer.com", "www.deezer.com"], placeholder: "https://www.deezer.com/artist/123456", social: false },
  { slot: "instagram", name: "Instagram", platform: "META", label: "Instagram", hosts: ["instagram.com", "www.instagram.com"], placeholder: "https://www.instagram.com/…", social: true },
  { slot: "tiktok", name: "TikTok", platform: "TIKTOK", label: null, hosts: ["tiktok.com", "www.tiktok.com"], placeholder: "https://www.tiktok.com/@…", social: true },
  { slot: "facebook", name: "Facebook", platform: "META", label: "Facebook", hosts: ["facebook.com", "www.facebook.com", "m.facebook.com"], placeholder: "https://www.facebook.com/…", social: true },
  { slot: "x", name: "X", platform: "OTHER", label: "X", hosts: ["x.com", "www.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com"], placeholder: "https://x.com/…", social: true },
  { slot: "soundcloud", name: "SoundCloud", platform: "SOUNDCLOUD", label: null, hosts: ["soundcloud.com", "www.soundcloud.com", "m.soundcloud.com"], placeholder: "https://soundcloud.com/…", social: true },
];

export const SLOT_BY_KEY = Object.fromEntries(LINK_SLOTS.map((s) => [s.slot, s])) as Record<LinkSlot, SlotDef>;

/** Error keys are English source strings (translated by the caller); {platform} is the brand name. */
export type ParseResult = { ok: true; url: string; identifier: string } | { ok: false; error: string };

const RESERVED_SOCIAL = new Set(["p", "reel", "reels", "explore", "stories", "share", "sharer", "watch", "intent", "home", "search", "hashtag", "i", "login", "pages", "groups", "discover", "tag", "music"]);

function extract(slot: LinkSlot, u: URL): string | null {
  const path = u.pathname.replace(/\/+$/, "");
  let m: RegExpExecArray | null;
  switch (slot) {
    case "spotify":
      m = /^\/(?:intl-[a-z]{2}(?:-[a-z]{2})?\/)?artist\/([A-Za-z0-9]{22})$/.exec(path);
      return m ? m[1]! : null;
    case "appleMusic":
      m = /^\/(?:[a-z]{2}\/)?artist\/(?:[^/]+\/)?(?:id)?(\d{3,})$/.exec(path);
      return m ? m[1]! : null;
    case "youtube":
      if ((m = /^\/channel\/(UC[\w-]{22})$/.exec(path))) return m[1]!;
      if ((m = /^\/(@[\w.-]{3,100})$/.exec(path))) return m[1]!;
      if ((m = /^\/(c|user)\/([\w.-]{1,100})$/.exec(path))) return `${m[1]}/${m[2]}`;
      return null;
    case "deezer":
      m = /^\/(?:[a-z]{2}\/)?artist\/(\d+)$/.exec(path);
      return m ? m[1]! : null;
    case "tiktok":
      m = /^\/(@[\w.]{2,24})$/.exec(path);
      return m ? m[1]! : null;
    case "facebook":
      if (path === "/profile.php") return u.searchParams.get("id") && /^\d+$/.test(u.searchParams.get("id")!) ? u.searchParams.get("id") : null;
      m = /^\/([A-Za-z0-9.-]{2,100})$/.exec(path);
      return m && !RESERVED_SOCIAL.has(m[1]!.toLowerCase()) ? m[1]! : null;
    case "instagram":
      m = /^\/([A-Za-z0-9._]{1,30})$/.exec(path);
      return m && !RESERVED_SOCIAL.has(m[1]!.toLowerCase()) ? m[1]! : null;
    case "x":
      m = /^\/([A-Za-z0-9_]{1,15})$/.exec(path);
      return m && !RESERVED_SOCIAL.has(m[1]!.toLowerCase()) ? m[1]! : null;
    case "soundcloud":
      m = /^\/([A-Za-z0-9_-]{2,100})$/.exec(path);
      return m && !RESERVED_SOCIAL.has(m[1]!.toLowerCase()) ? m[1]! : null;
  }
}

/** Parses a user-entered profile link. Empty input is not an error (the caller skips it). */
export function parseProfileLink(slot: LinkSlot, raw: string): ParseResult {
  let v = raw.trim();
  const def = SLOT_BY_KEY[slot];
  if (slot === "spotify") {
    const uri = /^spotify:artist:([A-Za-z0-9]{22})$/.exec(v);
    if (uri) v = `https://open.spotify.com/artist/${uri[1]}`;
  }
  if (/^http:\/\//i.test(v)) return { ok: false, error: "Use a secure https:// link." };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) v = `https://${v}`;
  let u: URL;
  try { u = new URL(v); } catch { return { ok: false, error: "Enter a valid URL." }; }
  if (u.protocol !== "https:") return { ok: false, error: "Use a secure https:// link." };
  if (!def.hosts.includes(u.hostname.toLowerCase())) return { ok: false, error: "This is not a {platform} link." };
  const identifier = extract(slot, u);
  if (!identifier) return { ok: false, error: def.social ? "Could not find the profile name in this {platform} link." : "This does not look like a {platform} artist profile link." };
  const url = slot === "spotify" ? `https://open.spotify.com/artist/${identifier}` : slot === "facebook" && u.pathname === "/profile.php" ? `https://${u.hostname}/profile.php?id=${identifier}` : `https://${u.hostname.toLowerCase()}${u.pathname.replace(/\/+$/, "")}`;
  return { ok: true, url, identifier };
}

export interface StoredProfile { platform: string; identifier: string; url?: string | null; label?: string | null }

/** Which named slot a stored profile fills (first match wins; the rest are "other profiles"). */
export function slotOf(p: StoredProfile): LinkSlot | null {
  const label = (p.label ?? "").trim().toLowerCase();
  for (const s of LINK_SLOTS) {
    if (s.platform !== p.platform) continue;
    if (s.label === null) return s.slot;
    if (label === s.label.toLowerCase() || (s.slot === "x" && label === "twitter")) return s.slot;
  }
  if (p.platform === "OTHER" && label === "instagram") return "instagram";
  if (p.platform === "OTHER" && label === "facebook") return "facebook";
  return null;
}

/** Splits stored profiles into named slots and the remaining profiles. */
export function splitProfiles(profiles: StoredProfile[]): { slots: Partial<Record<LinkSlot, StoredProfile>>; rest: StoredProfile[] } {
  const slots: Partial<Record<LinkSlot, StoredProfile>> = {};
  const rest: StoredProfile[] = [];
  for (const p of profiles) {
    const s = slotOf(p);
    if (s && !slots[s] && p.url) slots[s] = p;
    else rest.push(p);
  }
  return { slots, rest };
}

/**
 * Server-side normalisation: for profiles that belong to a named slot and
 * carry a URL, re-derive url + identifier from the URL. Returns field errors
 * keyed by profile index.
 */
export function normalizeProfiles<T extends StoredProfile>(profiles: T[]): { profiles: T[]; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const out = profiles.map((p, i) => {
    const s = p.url ? slotOf(p) : null;
    if (!s || !p.url) return p;
    const r = parseProfileLink(s, p.url);
    if (!r.ok) { errors[String(i)] = r.error.replace("{platform}", SLOT_BY_KEY[s].name); return p; }
    return { ...p, url: r.url, identifier: r.identifier };
  });
  return { profiles: out, errors };
}
