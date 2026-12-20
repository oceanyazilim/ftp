/**
 * Reference lists. The genre list is copied verbatim from the partner manual
 * ("List of genres"), as previously encoded in the desktop app
 * (legacy/desktop/src-tauri/src/reference.rs). Country codes are ISO 3166-1 alpha-2.
 */
import genres from "./data/genres.json";
import genreTree from "./data/genre-tree.json";
import countries from "./data/countries.json";

export const GENRES: readonly string[] = genres as string[];
export const COUNTRIES: readonly string[] = countries as string[];
export const WORLDWIDE = "WW";
export const DEFAULT_GENRE = "Electronic";

const genreSet = new Set(GENRES);
const countrySet = new Set(COUNTRIES);

export function isGenre(g: string): boolean {
  return genreSet.has(g);
}
export function isCountry(c: string): boolean {
  return countrySet.has(c);
}

/**
 * Metadata languages offered in the partner account (captured 2026-12-12), in the partner's order.
 * "zxx" = no linguistic content (instrumental); it is never sent to the partner.
 */
export const LANGUAGES: readonly { code: string; name: string }[] = [
  { code: "ru", name: "Russian" }, { code: "en", name: "English" }, { code: "uk", name: "Ukrainian" },
  { code: "kk", name: "Kazakh" }, { code: "ro", name: "Romanian" }, { code: "be", name: "Belarusian" },
  { code: "et", name: "Estonian" }, { code: "lv", name: "Latvian" }, { code: "lt", name: "Lithuanian" },
  { code: "az", name: "Azerbaijani" }, { code: "hy", name: "Armenian" }, { code: "ka", name: "Georgian" },
  { code: "ky", name: "Kyrgyz" }, { code: "tg", name: "Tajik" }, { code: "tk", name: "Turkmen" },
  { code: "uz", name: "Uzbek" }, { code: "pl", name: "Polish" }, { code: "ar", name: "Arabic" },
  { code: "tr", name: "Turkish" }, { code: "vi", name: "Vietnamese" }, { code: "fr", name: "French" },
  { code: "de", name: "German" }, { code: "es", name: "Spanish" }, { code: "it", name: "Italian" },
  { code: "fi", name: "Finnish" }, { code: "no", name: "Norwegian" }, { code: "ca", name: "Catalan" },
  { code: "pt", name: "Portuguese" }, { code: "af", name: "Afrikaans" }, { code: "bn", name: "Bengali" },
  { code: "bg", name: "Bulgarian" }, { code: "cs", name: "Czech" }, { code: "da", name: "Danish" },
  { code: "nl", name: "Dutch" }, { code: "el", name: "Greek" }, { code: "he", name: "Hebrew" },
  { code: "hi", name: "Hindi" }, { code: "hu", name: "Hungarian" }, { code: "is", name: "Icelandic" },
  { code: "id", name: "Indonesian" }, { code: "ga", name: "Irish" }, { code: "ja", name: "Japanese" },
  { code: "ko", name: "Korean" }, { code: "lo", name: "Lao" }, { code: "la", name: "Latin" },
  { code: "ms", name: "Malay" }, { code: "fa", name: "Persian" }, { code: "pa", name: "Punjabi" },
  { code: "sa", name: "Sanskrit" }, { code: "sk", name: "Slovak" }, { code: "sl", name: "Slovenian" },
  { code: "sv", name: "Swedish" }, { code: "tl", name: "Tagalog" }, { code: "ta", name: "Tamil" },
  { code: "te", name: "Telugu" }, { code: "th", name: "Thai" }, { code: "ur", name: "Urdu" },
  { code: "zu", name: "Zulu" }, { code: "tt", name: "Tatar" }, { code: "zh", name: "Chinese" },
  { code: "hr", name: "Croatian" }, { code: "ht", name: "Haitian" }, { code: "ae", name: "Avestan" },
  { code: "ce", name: "Chechen" }, { code: "cv", name: "Chuvash" },
  { code: "zxx", name: "No linguistic content" },
];

const languageSet = new Set(LANGUAGES.map((l) => l.code));
export function isLanguage(code: string): boolean {
  return languageSet.has(code);
}

/** CIS preset, as in the partner's Excel sample. */
export const CIS_COUNTRIES: readonly string[] = ["AM", "AZ", "BY", "GE", "KG", "KZ", "MD", "RU", "TJ", "TM", "UA", "UZ"];

/**
 * Genre → subgenres. Top-level genres are those of the partner account (captured 2026-12-12);
 * the subgenres come from the partner manual, which lists them after their genre.
 */
export const GENRE_TREE = genreTree as unknown as Readonly<Record<string, readonly string[]>>;
export const TOP_GENRES: readonly string[] = Object.keys(GENRE_TREE);

/** Splits a stored genre name into the genre / subgenre pair shown in the forms. */
export function genrePair(name: string): { genre: string; subgenre: string } {
  if (!name || name in GENRE_TREE) return { genre: name, subgenre: "" };
  const parent = TOP_GENRES.find((g) => GENRE_TREE[g]!.includes(name));
  return parent ? { genre: parent, subgenre: name } : { genre: name, subgenre: "" };
}

let regionNames: Intl.DisplayNames | null = null;
export function countryName(code: string, locale = "en"): string {
  if (code === WORLDWIDE) return "Worldwide";
  try {
    regionNames ??= new Intl.DisplayNames([locale], { type: "region" });
    return regionNames.of(code) ?? code;
  } catch {
    return code;
  }
}
