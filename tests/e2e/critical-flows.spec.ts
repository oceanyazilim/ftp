import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { makeWav } from "../fixtures";

const email = process.env.E2E_ADMIN_EMAIL!;
const password = process.env.E2E_ADMIN_PASSWORD!;

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/overview");
}

test.describe.configure({ mode: "serial" });

test("unauthenticated access is redirected; API answers 401", async ({ page, request }) => {
  await page.goto("/catalog/releases");
  await expect(page).toHaveURL(/\/login\?next=%2Fcatalog%2Freleases/);
  const r = await request.get("/api/releases");
  expect(r.status()).toBe(401);
  const h = await request.get("/login");
  expect(h.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(h.headers()["x-frame-options"]).toBe("DENY");
});

test("wrong password shows a generic error (no account enumeration)", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("Definitely-Wrong-1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText(/^Sign-in failed/)).toBeVisible();
});

test("cross-site mutation without the CSRF header is rejected", async ({ page }) => {
  await login(page);
  const status = await page.evaluate(async () => (await fetch("/api/releases", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ releaseType: "SINGLE" }) })).status);
  expect(status).toBe(403);
});

/** Opens a people dialog, picks the role when there are several, types the name and submits. */
async function addPerson(page: Page, button: string, name: string, role?: string) {
  await page.locator(button).click();
  const dialog = page.getByRole("dialog");
  if (role) await dialog.getByLabel("Role").selectOption({ label: role });
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByRole("button", { name: "Submit" }).click();
  await expect(dialog).toHaveCount(0);
}

test("upload a single through the wizard with server-side validation", async ({ page }) => {
  await login(page);
  await page.goto("/catalog/labels/new");
  await page.getByLabel("Label name").fill("E2E Records");
  await page.getByRole("button", { name: "Create label" }).click();
  await page.waitForURL(/\/catalog\/labels\/[0-9a-f-]{36}/);

  await page.getByRole("link", { name: "Upload", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Choose your release type" })).toBeVisible();
  await page.getByRole("button", { name: /Single song/ }).click();
  await page.waitForURL(/\/edit$/);
  const releaseId = page.url().match(/releases\/([0-9a-f-]{36})\/edit/)![1]!;
  const release = async () => (await (await page.request.get(`/api/releases/${releaseId}`)).json()) as Record<string, unknown>;
  const issues = async () => ((await (await page.request.get(`/api/releases/${releaseId}/validate`)).json()) as { issues: { code: string; field: string; severity: string }[] }).issues;
  const next = page.getByRole("button", { name: "Next", exact: true });

  // Step 1: an empty form cannot continue; the missing fields are highlighted.
  await next.click();
  await expect(page.getByText("Complete the highlighted fields to continue.")).toBeVisible();
  await expect(page.getByText("Track title is required.")).toBeVisible();

  const completed = page.waitForResponse((r) => r.url().includes("/complete") && r.request().method() === "POST", { timeout: 30000 });
  await page.locator('input[type="file"][accept*="audio/wav"]').setInputFiles({ name: "first.wav", mimeType: "audio/wav", buffer: makeWav(44100, 16, 2, 5) });
  expect((await completed).status()).toBe(200);
  await expect(page.getByText(/0:05 · 44.1 kHz/)).toBeVisible({ timeout: 30000 });

  await page.locator("[id^='t-'][id$='-title']").fill("Полночь E2E");
  await page.locator("[id$='-titleLanguage']").selectOption({ label: "Russian" });
  await page.locator("[id$='-genre']").selectOption("Electronic");
  await page.locator("[id$='-subgenre']").selectOption("Dubstep");
  await page.getByRole("radiogroup", { name: "Instrumental" }).getByLabel("No").check();
  await addPerson(page, "[id$='-add-artist']", "E2E Artist Ş");
  await addPerson(page, "[id$='-add-contributor']", "Vokal Kişi", "Vocalist");
  await addPerson(page, "[id$='-add-producer']", "Prodüktör Bir");
  await addPerson(page, "[id$='-add-composer']", "Besteci Bir");
  await addPerson(page, "[id$='-add-lyricist']", "Söz Yazarı");
  await page.locator("#f-label").selectOption({ label: "E2E Records" });

  // Cover: an 800 px PNG is reported; only the confirmed copy is used.
  const png = await sharp({ create: { width: 800, height: 800, channels: 3, background: "#2a4d69" } }).png().toBuffer();
  await page.locator('input[type="file"][accept="image/jpeg,image/png"]').setInputFiles({ name: "cover.png", mimeType: "image/png", buffer: png });
  await page.getByRole("button", { name: "Convert to JPG" }).click({ timeout: 30000 });
  await page.getByRole("button", { name: "Create copy" }).click();
  await expect.poll(async () => (await issues()).some((i) => i.field === "artwork"), { timeout: 30000 }).toBe(false);

  // Excel delivery: UPC and ISRC are mandatory, and a wrong check digit is refused by the server.
  await page.locator("[id$='-isrc']").fill("TRA1B2600001");
  await page.locator("#f-upc").fill("4650062368357");
  await next.click();
  await expect(page.getByText("UPC/EAN check digit is invalid.").first()).toBeVisible({ timeout: 15000 });
  await page.locator("#f-upc").fill("036000291452");
  await page.screenshot({ path: "test-results/wizard-1.png", fullPage: true });
  await next.click();

  // Step 2
  await expect(page.getByRole("heading", { name: "Release settings", level: 1 })).toBeVisible();
  await page.locator("#f-digitalReleaseDate").fill("2027-03-01");
  await page.getByRole("radio", { name: "All except" }).check();
  await page.getByLabel("Filter countries").fill("Turk");
  await page.getByRole("checkbox", { name: "Turkmenistan" }).check();
  await expect(page.getByText("1 selected")).toBeVisible();
  await expect(page.getByText("All 55 available platforms are selected.")).toBeVisible();
  await page.screenshot({ path: "test-results/wizard-2.png", fullPage: true });
  await next.click();

  // Step 3
  await expect(page.getByRole("heading", { name: "More release options", level: 1 })).toBeVisible();
  await page.getByRole("radiogroup", { name: "AI use in the track" }).getByLabel("Partly").check();
  await page.getByLabel("Mixing or processing").check();
  await page.locator("#f-catalogNumber").fill("E2E001");
  await page.screenshot({ path: "test-results/wizard-3.png", fullPage: true });
  await next.click();

  // Step 4: complete, but Excel partner rules are still unconfirmed, so it cannot be submitted.
  await expect(page.getByRole("heading", { name: "Review", level: 1 })).toBeVisible();
  await expect(page.getByText("Some required information is missing")).toHaveCount(0);
  await expect(page.getByText("Partner settings are incomplete").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Submit release" })).toBeDisabled();
  await page.screenshot({ path: "test-results/wizard-4.png", fullPage: true });
  expect((await issues()).filter((i) => i.severity === "error")).toEqual([]);
  const saved = await release();
  expect(saved).toMatchObject({ title: "Полночь E2E", primaryGenre: "Electronic", secondaryGenre: "Dubstep", upc: "036000291452", phonographicLine: "2027 E2E Records", phonographicYear: 2027, containsAi: "PARTLY", catalogNumber: "E2E001" });
  expect((saved.territories as { territoryCode: string }[]).some((x) => x.territoryCode === "TM")).toBe(false);
  expect((saved.territories as unknown[]).length).toBe(248);
  const track = (saved.tracks as { genre: string; containsAi: string; aiRoles: string[]; contributors: { role: string; contributor: { name: string } }[] }[])[0]!;
  expect(track).toMatchObject({ genre: "Dubstep", containsAi: "PARTLY", aiRoles: ["PROCESSING"] });
  expect(track.contributors.map((c) => `${c.role}:${c.contributor.name}`).sort()).toEqual(["COMPOSER:Besteci Bir", "LYRICIST:Söz Yazarı", "PRODUCER:Prodüktör Bir", "VOCALIST:Vokal Kişi"]);

  await page.getByRole("button", { name: "Save to my drafts" }).click();
  await page.waitForURL("**/catalog/releases/drafts");
  await expect(page.getByRole("link", { name: "Полночь E2E" })).toBeVisible();
  await page.screenshot({ path: "test-results/drafts.png" });

  // Reopening shows the stored values, including the derived choices.
  await page.goto(`/catalog/releases/${releaseId}/edit`, { waitUntil: "networkidle" });
  await expect(page.locator("[id$='-subgenre']")).toHaveValue("Dubstep");
  await expect(page.locator("#f-phonographicLine")).toHaveValue("E2E Records");
});

test("EP wizard: album step, adding and reordering tracks", async ({ page }) => {
  await login(page);
  await page.goto("/catalog/releases/new");
  await page.getByRole("button", { name: /EP \/ Album/ }).click();
  await page.waitForURL(/\/edit$/);
  const releaseId = page.url().match(/releases\/([0-9a-f-]{36})\/edit/)![1]!;
  await page.locator("#f-title").fill("Две песни");
  await page.locator("#f-titleLanguage").selectOption({ label: "Russian" });
  await page.locator("#f-primaryGenre").selectOption("Pop");
  await addPerson(page, "#f-add-artist", "E2E Artist Ş");
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: "Track information" }).click();
  await expect(page.getByRole("heading", { name: "Track information", level: 1 })).toBeVisible();
  await page.locator("[id^='t-'][id$='-title']").fill("First");
  await page.getByRole("button", { name: "Add a track" }).click();
  await expect(page.locator("[id^='t-'][id$='-title']")).toHaveValue("");
  await page.locator("[id^='t-'][id$='-title']").fill("Second");
  await page.getByRole("button", { name: "Move up" }).nth(1).click();
  const titles = async () => ((await (await page.request.get(`/api/releases/${releaseId}`)).json()) as { tracks: { title: string }[] }).tracks.map((x) => x.title);
  await expect.poll(titles, { timeout: 15000 }).toEqual(["Second", "First"]);
  await page.screenshot({ path: "test-results/wizard-ep.png", fullPage: true });
  // Saving again after a reorder must not run into a version conflict.
  await page.locator("[id^='t-'][id$='-title']").fill("Second edited");
  await page.getByRole("button", { name: "Save to my drafts" }).click();
  await page.waitForURL("**/catalog/releases/drafts");
  expect(await titles()).toEqual(["Second edited", "First"]);
});

test("catalog list: server-side search, filters and detail page", async ({ page }) => {
  await login(page);
  await page.goto("/catalog/releases");
  await expect(page.getByText("Полночь E2E")).toBeVisible();
  await page.getByLabel("Search in").selectOption("upc");
  await page.getByLabel("Search releases").fill("036000291452");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page).toHaveURL(/field=upc/);
  await expect(page.getByText("1 results")).toBeVisible();
  await page.getByRole("button", { name: /Advanced search/ }).click();
  await page.getByLabel("Missing").selectOption("artwork");
  await expect(page.getByText("0 results")).toBeVisible();
  await page.goto("/catalog/releases?q=Полночь");
  // The title opens the editor directly (Believe); the detail page stays reachable by URL
  await page.getByRole("link", { name: "Полночь E2E" }).click();
  await page.waitForURL(/\/catalog\/releases\/[0-9a-f-]{36}\/edit$/);
  await expect(page.getByRole("heading", { name: "Track information", level: 1 })).toBeVisible();
  await page.goto(page.url().replace(/\/edit$/, ""));
  await expect(page.getByRole("heading", { name: "Полночь E2E" })).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "Distribution", exact: true }).click();
  await expect(page.getByText("No SFTP connection configured")).toBeVisible();
});

test("partner rules and SFTP settings never assume port 22 and show rule status", async ({ page }) => {
  await login(page);
  await page.goto("/settings/partner-rules");
  await expect(page.getByText("Production delivery is blocked")).toBeVisible();
  await expect(page.getByText("PARTNER_RELEASE_FOLDER_RULE")).toBeVisible();
  await page.goto("/settings/sftp");
  await expect(page.getByText(/22 is not assumed/)).toBeVisible();
  await expect(page.locator("#c-host")).toHaveValue("sftp.zvonkodigital.ru");
  await expect(page.locator("#c-port")).toHaveValue("");
});

test("analytics and rights manager show honest empty states", async ({ page }) => {
  await login(page);
  await page.goto("/analytics/streams");
  await expect(page.getByText("No analytics data available")).toBeVisible();
  await page.goto("/legal/rights-manager");
  await expect(page.getByText("No pending rights issues")).toBeVisible();
  await page.goto("/finance/reports");
  await expect(page.getByText("No financial reports")).toBeVisible();
});

test("smoke: every page renders for an administrator without server errors", async ({ page }) => {
  await login(page);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`${page.url()}: ${e.message}`));
  const routes = [
    "/overview", "/overview/calendar", "/overview/activity", "/catalog/tracks", "/catalog/assets",
    "/distribution/status", "/distribution/validation", "/analytics/songs", "/analytics/artists", "/analytics/territories", "/analytics/platforms",
    "/finance/overview", "/finance/balances", "/finance/payments", "/legal/ownership",
    "/catalog/releases", "/catalog/releases/drafts", "/catalog/releases/action-required", "/catalog/releases/new", "/catalog/releases/bulk",
    "/catalog/artists", "/catalog/artists/new", "/catalog/labels", "/catalog/labels/new",
    "/analytics/streams", "/analytics/daily", "/analytics/playlists", "/analytics/videos", "/analytics/short-form", "/analytics/optimization", "/analytics/import",
    "/promotion/campaigns", "/promotion/assets", "/finance/reports", "/finance/statements", "/finance/splits", "/finance/import",
    "/legal/rights-manager", "/legal/rights-manager?tab=analytics", "/legal/rights-manager?tab=assets", "/legal/rights-manager?tab=resolved", "/legal/cases/new", "/legal/documents",
    "/deliveries/queue", "/deliveries/history", "/deliveries/acknowledgements", "/admin/users", "/admin/organizations", "/admin/permissions", "/admin/audit-logs",
    "/settings/profile", "/settings/preferences", "/settings/partners", "/settings/sftp", "/settings/partner-rules", "/settings/storage", "/settings/security", "/settings/system",
  ];
  // Pages laid out like Believe without a page title (dialog / section headings only).
  const noH1 = new Set(["/finance/reports"]);
  for (const r of routes) {
    const res = await page.goto(r);
    expect(res?.status(), r).toBe(200);
    if (noH1.has(r)) await expect(page.locator("body"), r).toBeVisible();
    else await expect(page.locator("h1").first(), r).toBeVisible();
    await expect(page.getByText(/Application error|Internal Server Error/), r).toHaveCount(0);
  }
  // Dynamic detail pages reachable from lists
  await page.goto("/catalog/artists");
  await page.locator("table a").first().click();
  await expect(page.locator("h1").first()).toBeVisible();
  await page.goto("/catalog/labels");
  await page.locator("table a").first().click();
  await expect(page.locator("h1").first()).toBeVisible();
  await page.goto("/settings/partners");
  await page.getByRole("link", { name: "Zvonko Digital" }).click();
  await expect(page.getByText("Stores served by Zvonko Digital (55)")).toBeVisible();
  expect(errors).toEqual([]);
});

test("DDEX ERN 4.3.2: switch the delivery method, declare AI use and add lyrics", async ({ page }) => {
  await login(page);
  const setRule = async (key: string, value: string) => {
    await page.goto("/settings/partner-rules");
    const row = page.getByRole("row").filter({ hasText: key });
    await row.getByRole("button", { name: "Edit rule" }).click();
    await page.locator("#rv").fill(value);
    await page.locator("#rs").selectOption("PARTNER_CONFIRMED");
    await page.locator("#rsrc").selectOption("USER_CONFIRMATION");
    await page.getByRole("button", { name: "Save new version" }).click();
  };
  await setRule("PROFILE_DELIVERY_METHOD", "ddex");
  await expect(page.getByText(/Use excel\+sftp or ddex-ern432\+sftp/)).toBeVisible();
  await setRule("PROFILE_DELIVERY_METHOD", "ddex-ern432+sftp");
  await expect(page.getByRole("row").filter({ hasText: "PROFILE_DELIVERY_METHOD" })).toContainText("ddex-ern432+sftp");
  await expect(page.getByText(/DDEX Party ID \(DPID\) is not configured/)).toBeVisible();
  await setRule("PARTNER_DDEX_SENDER_DPID", "PADPIDA1234567890");
  await expect(page.getByRole("row").filter({ hasText: "PARTNER_DDEX_SENDER_DPID" })).toContainText("PADPIDA1234567890");
  await expect(page.getByText("Production delivery is blocked")).toHaveCount(0);

  // With DDEX the codes are optional and the finished single can be submitted.
  await page.goto("/catalog/releases?q=Полночь");
  await page.getByRole("link", { name: "Полночь E2E" }).click();
  await page.waitForURL(/\/edit$/);
  await expect(page.getByText("If you do not have a UPC, the partner assigns one.")).toBeVisible();
  await page.getByLabel("I want to use my existing UPC").uncheck();
  await page.locator("[id$='-isrc']").fill("");
  await page.locator("[id^='t-'][id$='-lyrics']").fill("Birinci satır\nİkinci satır");
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: "Review" }).click();
  await expect(page.getByText("Assigned by the partner")).toHaveCount(2);
  await expect(page.getByText("Partner settings are incomplete")).toHaveCount(0);
  await expect(page.getByText("Some required information is missing")).toHaveCount(0);
  await page.getByLabel(/I confirm that all information is accurate/).check();
  await expect(page.getByText("SFTP connection is not configured.")).toBeVisible();
  await page.screenshot({ path: "test-results/wizard-ddex.png", fullPage: true });
  await page.goto("/settings/partners");
  await page.getByRole("link", { name: "Zvonko Digital" }).click();
  await expect(page.getByText("DDEX ERN 4.3.2 + SFTP", { exact: true })).toBeVisible();
});
