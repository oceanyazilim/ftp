import type { Phrases } from "./types";
import common from "./common";
import shell from "./shell";
import catalog from "./catalog";
import smartEntry from "./smartEntry";
import releases from "./releases";
import deliveries from "./deliveries";
import settings from "./settings";
import admin from "./admin";
import analytics from "./analytics";
import finance from "./finance";
import legal from "./legal";
import promotion from "./promotion";
import imports from "./imports";
import auth from "./auth";
import server from "./server";
import overview from "./overview";
import ddex from "./ddex";
import publish from "./publish";

// Later entries win: server messages lowest, the release editor (Believe wording) highest.
const all: Phrases[] = [ddex, publish, server, common, shell, catalog, releases, deliveries, settings, admin, analytics, finance, legal, promotion, imports, auth, overview, smartEntry];
export const PHRASES: Record<"tr" | "ru", Record<string, string>> = {
  tr: Object.assign({}, ...all.map((p) => p.tr)),
  ru: Object.assign({}, ...all.map((p) => p.ru)),
};
